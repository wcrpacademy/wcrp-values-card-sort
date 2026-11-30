// Live view (projector), admin view and the newsletter form.
import { test, expect } from '@playwright/test';
import { sheet, resetSheet, watchExternal, jumpTo } from './helpers.mjs';

test.beforeEach(async ({ request }) => {
  await resetSheet(request);
});

test.describe('live view', () => {
  test.use({ viewport: { width: 1920, height: 1080 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

  test('joined counter rises; chart hidden until 5 finish, then shows the top 10', async ({ page, request }) => {
    const external = watchExternal(page);
    for (let i = 0; i < 4; i++) await request.post('/exec', { data: JSON.stringify({ type: 'join', device_id: `d${i}`, mode: 'online' }) });
    await page.goto('/live.html');
    await expect(page.locator('#joined')).toHaveText('4');
    await expect(page.getByText('Results appear after 5 people finish')).toBeVisible();
    await expect(page.locator('#bars')).toBeHidden();

    await request.post('/__test/seed?n=3');
    await expect(page.locator('#finished')).toHaveText('3', { timeout: 8000 });
    await expect(page.locator('#waiting-left')).toHaveText('2 more to go');

    await request.post('/__test/seed?n=6');
    await expect(page.locator('#bars li')).toHaveCount(10, { timeout: 8000 });
    await expect(page.locator('#joined')).toHaveText('13');
    await expect(page.locator('#status')).toHaveText(/^Updated \d+ s ago$/);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
    expect(external).toEqual([]);
  });

  test('keeps the last numbers and says "Reconnecting…" when the receiver is down', async ({ page, request }) => {
    await request.post('/__test/seed?n=6');
    await page.goto('/live.html');
    await expect(page.locator('#bars li')).toHaveCount(10);
    await request.post('/__test/outage?on=1');
    await expect(page.locator('#status')).toHaveText(/^Reconnecting…/, { timeout: 8000 });
    await expect(page.locator('#bars li')).toHaveCount(10);
    await request.post('/__test/outage?on=0');
    await expect(page.locator('#status')).toHaveText(/^Updated/, { timeout: 8000 });
  });

  test('the QR opens full screen; Esc or a click closes it; the address stays clear of the chart', async ({ page }) => {
    await page.goto('/live.html');
    const url = await page.locator('#join-url').boundingBox();
    const chart = await page.locator('.live__chart').boundingBox();
    expect(url.x + url.width).toBeLessThanOrEqual(chart.x);

    const btn = page.getByRole('button', { name: /QR code/ });
    const full = page.getByRole('dialog', { name: 'Scan to join' });
    await btn.click();
    await expect(full).toBeVisible();
    const img = await page.locator('#qr-full-img').boundingBox();
    expect(img.height).toBeGreaterThan(600); // fills most of a 1080 px screen
    await page.keyboard.press('Escape');
    await expect(full).toBeHidden();
    await expect(btn).toBeFocused();

    await btn.click();
    await full.click();
    await expect(full).toBeHidden();
  });
});

test.describe('admin view', () => {
  test('the header logo links home: from the organiser page to the card sort, in English and French', async ({ page }) => {
    await page.goto('/admin.html');
    await page.getByRole('link', { name: 'WCRP Academy values card sort: home' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'What matters most to you?' })).toBeVisible();
    await page.getByRole('button', { name: /^Language/ }).click();
    await page.getByRole('link', { name: /Français/ }).or(page.getByRole('button', { name: /Français/ })).first().click();
    await expect(page.getByRole('link', { name: /WCRP Academy : accueil$/ })).toHaveAttribute('href', './');
  });

  test('"Reset this phone" lets a finished phone take part again', async ({ page }) => {
    await jumpTo(page, 'rank');
    await page.getByRole('button', { name: 'See my results' }).click();
    await expect(page.locator('#save-status-text')).toHaveText('Saved');
    await expect(page.getByRole('button', { name: 'Start again' })).toBeHidden();

    await page.goto('/admin.html');
    await page.getByLabel('PIN', { exact: true }).fill('1234');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await page.getByRole('button', { name: 'Reset this phone' }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Reset this phone' }).click();
    await page.getByRole('button', { name: 'Yes, reset this phone' }).click();
    await expect(page.locator('#reset-done')).toHaveText('This phone was reset. Open the card sort to take part again.');
    expect(await page.evaluate(() => localStorage.getItem('wcrp-cardsort-v1'))).toBeNull();

    await page.getByRole('link', { name: 'Open the card sort' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'What matters most to you?' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start sorting' })).toBeVisible();
  });

  test('wrong PIN is refused; right PIN shows counts; Log out hides them again', async ({ page, request }) => {
    await request.post('/__test/seed?n=7');
    await page.goto('/admin.html');
    await expect(page.locator('#dash')).toBeHidden();
    await page.getByLabel('PIN', { exact: true }).fill('0000');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByText("That PIN isn't right.")).toBeVisible();
    await expect(page.locator('#dash')).toBeHidden();

    await page.getByLabel('PIN', { exact: true }).fill('1234'); // test server PIN
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Group results' })).toBeVisible();
    await expect(page.locator('#t-finished')).toHaveText('7');
    await expect(page.locator('#t-joined')).toHaveText('7');
    const rows = page.locator('#counts-body tr');
    expect(await rows.count()).toBeGreaterThan(5);
    const total = await page.locator('#counts-body td:nth-child(3)').allTextContents();
    expect(total.map(Number).reduce((a, b) => a + b, 0)).toBe(35); // 7 people × 5 values

    await page.reload(); // still unlocked in this tab
    await expect(page.locator('#dash')).toBeVisible();
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page.locator('#lock')).toBeVisible();
    await expect(page.locator('#idle-note')).toBeHidden(); // only after an automatic logout
  });

  test('clear all data: needs the typed phrase and the clear password; empties Results and Joins, keeps a backup', async ({ page, request }) => {
    await request.post('/__test/seed?n=6');
    await page.goto('/admin.html');
    await page.getByLabel('PIN', { exact: true }).fill('1234');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.locator('#t-finished')).toHaveText('6');

    await page.getByRole('button', { name: 'Clear all data…' }).click();
    await expect(page.locator('#clear-q')).toContainText('This removes 6 results');
    const go = page.getByRole('button', { name: 'I understand, clear all data' });
    await expect(go).toHaveAttribute('aria-disabled', 'true');

    // Cancel forgets what was typed
    await page.getByLabel('Clear password').fill('test-clear');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Clear all data…' }).click();
    await expect(page.getByLabel('Clear password')).toHaveValue('');

    // Phrase not typed exactly: the button stays off and nothing is sent
    await page.getByLabel('Clear password').fill('test-clear');
    await page.getByLabel('To confirm, type clear all data').fill('Clear all data');
    await expect(go).toHaveAttribute('aria-disabled', 'true');
    await page.getByLabel('To confirm, type clear all data').press('Enter'); // Playwright won't click an aria-disabled button
    await expect(page.locator('#clear-error-text')).toHaveText('Type "clear all data" exactly to confirm.');
    expect((await sheet(request)).results).toHaveLength(6);

    // Wrong password: refused by the Apps Script
    await page.getByLabel('Clear password').fill('wrong');
    await page.getByLabel('To confirm, type clear all data').fill('clear all data');
    await expect(go).toHaveAttribute('aria-disabled', 'false');
    await go.click();
    await expect(page.locator('#clear-error-text')).toHaveText("That clear password isn't right. Nothing was cleared.");
    expect((await sheet(request)).results).toHaveLength(6);

    // Right password and phrase: cleared, backed up, counts back to zero
    await page.getByLabel('Clear password').fill('test-clear');
    await go.click();
    await expect(page.locator('#clear-done')).toHaveText(/^Cleared 6 results and 6 joins\. A copy is in the Sheet tabs "Results backup .+" and "Joins backup .+"\.$/);
    await expect(page.locator('#clear-form')).toBeHidden();
    await expect(page.locator('#t-finished')).toHaveText('0');
    await expect(page.locator('#t-joined')).toHaveText('0');
    const s = await sheet(request);
    expect(s.results).toHaveLength(0);
    expect(s.joins).toHaveLength(0);
    expect(Object.values(s.backups).map((rows) => rows.length)).toEqual([6, 6]);

    // New answers still land after a clear
    await jumpTo(page, 'rank');
    await page.getByRole('button', { name: 'See my results' }).click();
    await expect(page.locator('#save-status-text')).toHaveText('Saved');
    expect((await sheet(request)).results).toHaveLength(1);
  });

  test('clear all data locks after 5 wrong clear passwords', async ({ page, request }) => {
    await request.post('/__test/seed?n=1');
    await page.goto('/admin.html');
    await page.getByLabel('PIN', { exact: true }).fill('1234');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await page.getByRole('button', { name: 'Clear all data…' }).click();
    await page.getByLabel('To confirm, type clear all data').fill('clear all data');
    const go = page.getByRole('button', { name: 'I understand, clear all data' });
    for (let i = 1; i <= 5; i++) {
      await page.getByLabel('Clear password').fill(`wrong-${i}`);
      await go.click();
      await expect(page.locator('#clear-error-text')).toHaveText(i < 5 ? "That clear password isn't right. Nothing was cleared." : /locked for 15 minutes/);
      await expect(go).toHaveText('I understand, clear all data');
    }
    await page.getByLabel('Clear password').fill('test-clear'); // even the right one, while locked
    await go.click();
    await expect(page.locator('#clear-error-text')).toHaveText(/locked for 15 minutes/);
    expect((await sheet(request)).results).toHaveLength(1);
  });

  test('logs out after 60 s without activity, with a 20 s warning and "Stay logged in"', async ({ page }) => {
    await page.clock.install();
    await page.goto('/admin.html');
    await page.getByLabel('PIN', { exact: true }).fill('1234');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Group results' })).toBeVisible();
    const warning = page.locator('#idle-warning');

    await page.clock.runFor(39_000);
    await expect(warning).toBeHidden();
    await page.clock.runFor(2_000); // 41 s idle: the warning, with the time left
    await expect(warning).toBeVisible();
    await expect(page.getByRole('alert')).toHaveText('Nothing has happened on this page for a while. You will be logged out soon.');
    await expect(page.locator('#idle-secs')).toHaveText('19');

    await page.getByRole('button', { name: 'Stay logged in' }).click(); // starts the minute again
    await expect(warning).toBeHidden();
    await page.clock.runFor(30_000);
    await expect(warning).toBeHidden();
    await expect(page.locator('#dash')).toBeVisible();

    await page.clock.runFor(31_000); // 61 s since the click: logged out
    await expect(page.locator('#lock')).toBeVisible();
    await expect(page.locator('#dash')).toBeHidden();
    await expect(page.locator('#idle-note')).toHaveText('You were logged out because nothing happened on the page for 1 minute.');
    expect(await page.evaluate(() => sessionStorage.getItem('wcrp-cardsort-admin'))).toBeNull();

    await page.reload(); // the note is shown once
    await expect(page.locator('#idle-note')).toBeHidden();
  });

  test('counts stay hidden under 5 results', async ({ page, request }) => {
    await request.post('/__test/seed?n=2');
    await page.goto('/admin.html');
    await page.getByLabel('PIN', { exact: true }).fill('1234');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.locator('#counts-note')).toHaveText(/Counts appear once 5 people have finished \(3 to go\)/);
    await expect(page.locator('#table-wrap')).toBeHidden();
  });
});

test.describe('newsletter', () => {
  test('sign-up goes to MailerLite only, never to the Sheet, and carries no card-sort data', async ({ page, request }) => {
    await page.goto('/');
    await expect.poll(async () => (await sheet(request)).joins.length).toBe(1);
    await page.getByRole('button', { name: 'Join the newsletter' }).click();
    const form = page.getByRole('dialog', { name: 'Join the WCRP Academy newsletter' });
    await expect(form).toBeVisible();

    await form.getByRole('button', { name: 'Subscribe' }).click();
    await expect(form.getByText('Enter your first name.')).toBeVisible();

    await form.getByLabel('First name').fill('Thandi');
    await form.getByLabel('Last name').fill('Nkosi');
    await form.getByLabel('Email address').fill('thandi@example.org');
    await form.getByLabel('Country').selectOption('South Africa');
    await form.getByLabel('Researcher').check();
    await form.getByRole('checkbox', { name: /I agree to receive communications/ }).check();
    await form.getByRole('button', { name: 'Subscribe' }).click();
    await expect(form.getByText('Thank you for signing up!')).toBeVisible();

    const s = await sheet(request);
    expect(s.mailerlite).toHaveLength(1);
    const sent = s.mailerlite[0].body;
    expect(sent.email).toBe('thandi@example.org');
    expect(sent.groups).toEqual(['test-group']);
    expect(sent.fields).toMatchObject({ name: 'Thandi', last_name: 'Nkosi', country: 'South Africa', are_you_aan: 'Researcher' });
    expect(sent.fields.i_agree_to_receive_communications_from_the_wcrp_academy_and_accept_the_data_privacy_statement).toBe('on');
    expect(JSON.stringify(sent)).not.toMatch(/device|submission|P-[A-Z0-9]{4}/);
    expect(s.results).toHaveLength(0);
    expect(JSON.stringify(s.joins)).not.toContain('thandi');
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/thandi|nkosi/i);
  });
});
