import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { chromium } from 'playwright';
import { SAMPLE_PHOTO } from '../public/config.js';
import { fixture, png } from './fixture.mjs';

test('staff use the responsive bilingual interface and confirm changes in normal browser flows', async context => {
  const url = await fixture(context, { model: process.env.FRESHFLOW_TEST_FASTAPI });
  const browser = await chromium.launch({
    ...(process.env.FRESHFLOW_BROWSER_CHANNEL ? { channel: process.env.FRESHFLOW_BROWSER_CHANNEL } : {}),
  });
  context.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 880 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.spoken = [];
    window.dictated = '';
    window.SpeechRecognition = class {
      start() {
        this.onstart();
        this.onresult({ results: [[{ transcript: window.dictated }]] });
      }
    };
    window.speechSynthesis.speak = message => window.spoken.push([message.text, message.lang]);
    window.print = () => { window.printed = true; };
  });
  await page.goto(url);
  await page.getByRole('heading', { name: 'Your produce, in view.' }).waitFor();
  assert.ok(await page.getByText('51 kg').isVisible());
  if (process.env.FRESHFLOW_SCREENSHOTS) await page.screenshot({ path: 'data/logs/desktop.png' });
  const nav = key => page.locator(`nav a[href="#${key}"]`).click();
  const form = name => page.locator(`[data-form="${name}"]`);
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
  const fill = (name, control, value) => form(name).locator(`[name="${control}"]`).fill(value);
  const choose = (name, control, value) => form(name).locator(`[name="${control}"]`).selectOption(value);
  const photo = (name, control = 'photo') => form(name).locator(`input[name="${control}"]`)
    .setInputFiles({ name: 'verification.png', mimeType: 'image/png', buffer: png });
  const confirm = async (name, yes = true) => {
    await button('Confirm and save', form(name)).click();
    const prompt = page.getByRole('dialog', { name: 'Confirm this change?' });
    await button(yes ? 'Confirm and save' : 'Cancel', prompt).click();
    if (yes) await page.locator('#toast').getByText('Saved', { exact: true }).waitFor();
  };
  await page.evaluate(() => { window.dictated = 'receiving'; });
  await page.getByRole('button', { name: 'Voice command' }).click();
  await page.getByRole('heading', { name: 'Receiving', exact: true }).waitFor();
  if (await button('Try sample tomato').count() && (await fetch(new URL(SAMPLE_PHOTO, url))).ok) {
    const sampleResponse = page.waitForResponse(response => response.url().endsWith('/api/assess/tomato'));
    await button('Try sample tomato').click();
    const assessment = await (await sampleResponse).json();
    if (process.env.FRESHFLOW_TEST_FASTAPI) {
      assert.ok(assessment.model, 'FastAPI must use a loaded model');
      assert.ok(['assessed', 'retake_or_manual_review'].includes(assessment.status));
      assert.equal(assessment.staff_confirmation_required, true);
      await page.locator('#inspection-preview .assessment').waitFor();
    } else {
      await page.getByText(/model is unavailable/i).waitFor();
    }
    await button('Read result aloud').click();
    assert.equal((await page.evaluate(() => window.spoken))[0][1], 'en-IN');
    await button('Clear').click();
    assert.equal((await (await fetch(`${url}/api/shop`)).json()).activity.length, 0);
  }
  await page.locator('[data-inspection-photo]').setInputFiles({ name: 'test.png', mimeType: 'image/png', buffer: png });
  await choose('receive', 'product', 'brinjal');
  await button('Assess photo').click();
  await page.getByText('This produce type uses manual inspection.').waitFor();
  await choose('receive', 'product', 'tomato');
  for (const [key, value] of Object.entries({ supplier: 'Test supplier', received: '8', accepted: '5',
    held: '2', rejected: '1', cost: '20', price: '45' })) await fill('receive', key, value);
  await choose('receive', 'condition', 'mixed');
  await page.evaluate(() => { window.dictated = 'holding soft produce'; });
  await button('Dictate notes', form('receive')).click();
  assert.equal(await form('receive').locator('[name="note"]').inputValue(), 'holding soft produce');
  await confirm('receive', false);
  assert.equal((await (await fetch(`${url}/api/shop`)).json()).activity.length, 0);
  await confirm('receive');

  await nav('review');
  await page.getByText('Held stock', { exact: true }).waitFor();
  await button('Reinspect').click();
  await choose('reinspect', 'condition', 'fresh');
  await fill('reinspect', 'release', '1');
  await fill('reinspect', 'note', 'Rechecked');
  await confirm('reinspect');
  await nav('inventory');
  await button('Batch details').last().click();
  await page.getByText('Rechecked', { exact: true }).waitFor();
  await button('View evidence').click();
  await page.getByRole('img', { name: 'View evidence' }).waitFor();
  await button('Close').click();
  await button('Batch details').last().click();
  await button('QR label').click();
  await page.getByRole('img', { name: 'QR label' }).waitFor();
  await button('Print').click();
  assert.equal(await page.evaluate(() => window.printed), true);
  await button('Close').click();
  await button('Batch details').last().click();
  await button('Write off').click();
  await choose('waste', 'source', 'held');
  await fill('waste', 'quantity', '1');
  await fill('waste', 'note', 'Damaged in delivery');
  await confirm('waste');

  await nav('checkout');
  const entry = (await (await fetch(`${url}/api/shop`)).json()).batches.at(-1);
  await choose('cart', 'batch', entry.id);
  assert.equal(await form('cart').locator('[name=price]').inputValue(), '45');
  await fill('cart', 'quantity', '2');
  await button('Add to cart', form('cart')).click();
  await button('Remove').click();
  await choose('cart', 'batch', entry.id);
  await fill('cart', 'quantity', '2');
  await button('Add to cart', form('cart')).click();
  await choose('checkout', 'language', 'ta');
  await confirm('checkout');
  await page.getByRole('heading', { name: 'ரசீது', exact: true }).waitFor();
  await button('Print').click();
  await button('Close').click();
  await nav('receipts');
  await button('Receipt').click();
  await button('Record return').last().click();
  await fill('return', 'quantity', '1');
  await fill('return', 'note', 'Customer brought it back');
  await confirm('return');

  await nav('claims');
  await fill('claim', 'note', 'Delivery credit');
  await confirm('claim');
  await button('Resolve claim').click();
  await fill('resolve', 'credit', '10');
  await fill('resolve', 'note', 'Credit posted');
  await confirm('resolve');
  await page.getByRole('heading', { name: 'Supplier scorecards' }).waitFor();
  await nav('reports');
  await page.getByRole('heading', { name: 'Purchase suggestions' }).waitFor();
  await page.getByText('Damaged in delivery').waitFor();
  await nav('feedback');
  await photo('feedback');
  await choose('feedback', 'condition', 'rotten');
  await confirm('feedback');
  await page.getByText('Waiting for another staff member').waitFor();
  const reviewer = await browser.newPage({ extraHTTPHeaders: { 'X-FreshFlow-Actor': 'reviewer' } });
  await reviewer.goto(`${url}/#feedback`);
  await reviewer.getByRole('button', { name: 'Review feedback' }).click();
  await reviewer.locator('[data-form="reviewFeedback"] [name=note]').fill('Reviewed');
  await reviewer.locator('[data-form="reviewFeedback"] button[type=submit]').click();
  await reviewer.getByRole('dialog', { name: 'Confirm this change?' }).getByRole('button', { name: 'Confirm and save' }).click();
  await reviewer.getByText('Visible deterioration · Approved').waitFor();

  await page.setViewportSize({ width: 390, height: 845 });
  await page.getByRole('button', { name: 'Interface language' }).click();
  await page.getByRole('button', { name: 'வழிசெலுத்தலைக் காட்டு' }).click();
  await nav('overview');
  await page.getByRole('heading', { name: 'உங்கள் காய்கனி இருப்பு' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'ta');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  if (process.env.FRESHFLOW_SCREENSHOTS) await page.screenshot({ path: 'data/logs/mobile.png', animations: 'disabled' });
  assert.deepEqual(errors, []);
});

test('staff sign-in preserves a QR batch link and sign-out clears the browser session', async context => {
  const url = await fixture(context);
  const browser = await chromium.launch({
    ...(process.env.FRESHFLOW_BROWSER_CHANNEL ? { channel: process.env.FRESHFLOW_BROWSER_CHANNEL } : {}),
  });
  context.after(() => browser.close());
  const page = await browser.newPage();
  const data = await (await fetch(`${url}/api/shop`)).json();
  await page.route('**/api/config', route => route.fulfill({ json: {
    local: false, supabase: url, publishableKey: 'test-publishable-key',
  } }));
  await page.route('**/auth/v1/token?grant_type=password', route => {
    assert.deepEqual(route.request().postDataJSON(), { email: 'staff@example.invalid', password: 'test-password' });
    return route.fulfill({ json: { access_token: 'test-token', expires_at: Date.now() / 1000 + 1800 } });
  });
  await page.route('**/api/shop', route => {
    assert.equal(route.request().headers().authorization, 'Bearer test-token');
    return route.fulfill({ json: data });
  });
  await page.route('**/auth/v1/logout', route => {
    assert.equal(route.request().headers().authorization, 'Bearer test-token');
    return route.fulfill({ status: 204 });
  });
  await page.goto(`${url}/?batch=opening-apple`);
  await page.getByRole('heading', { name: 'Staff sign in' }).waitFor();
  await page.getByLabel('Email').fill('staff@example.invalid');
  await page.getByLabel('Password').fill('test-password');
  await page.getByRole('button', { name: 'Staff sign in' }).click();
  await page.getByRole('dialog', { name: 'Batch details' }).getByText('Apple · Opening stock').waitFor();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Staff sign in' }).waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem('freshflow-session')), null);
});

test('a staff invite opens password setup before loading the shop', async context => {
  const url = await fixture(context);
  const browser = await chromium.launch({
    ...(process.env.FRESHFLOW_BROWSER_CHANNEL ? { channel: process.env.FRESHFLOW_BROWSER_CHANNEL } : {}),
  });
  context.after(() => browser.close());
  const page = await browser.newPage();
  const shop = await (await fetch(`${url}/api/shop`)).json();
  let shopRequests = 0;
  await page.route('**/api/config', route => route.fulfill({ json: {
    local: false, supabase: url, publishableKey: 'test-publishable-key',
  } }));
  await page.route('**/auth/v1/verify', route => {
    assert.deepEqual(route.request().postDataJSON(), { type: 'invite', token_hash: 'test-invite' });
    return route.fulfill({ json: { access_token: 'invited-staff', expires_at: Date.now() / 1000 + 1800 } });
  });
  await page.route('**/auth/v1/user', route => {
    assert.equal(route.request().method(), 'PUT');
    assert.equal(route.request().headers().authorization, 'Bearer invited-staff');
    assert.deepEqual(route.request().postDataJSON(), { password: 'long-test-password' });
    return route.fulfill({ json: {} });
  });
  await page.route('**/api/shop', route => {
    shopRequests++;
    assert.equal(route.request().headers().authorization, 'Bearer invited-staff');
    return route.fulfill({ json: shop });
  });

  await page.goto(`${url}/#setup=test-invite`);
  await page.getByRole('heading', { name: 'Set your staff password' }).waitFor();
  assert.equal(new URL(page.url()).hash, '');
  assert.equal(shopRequests, 0);
  await page.getByLabel('Password').fill('long-test-password');
  await page.getByRole('button', { name: 'Set your staff password' }).click();
  await page.getByRole('heading', { name: 'Your produce, in view.' }).waitFor();
  assert.equal(shopRequests, 1);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('freshflow-password-setup')), null);
});

test('staff password reset binds the email link to the browser that requested it', async context => {
  const url = await fixture(context);
  const browser = await chromium.launch({
    ...(process.env.FRESHFLOW_BROWSER_CHANNEL ? { channel: process.env.FRESHFLOW_BROWSER_CHANNEL } : {}),
  });
  context.after(() => browser.close());
  const session = await browser.newContext();
  const page = await session.newPage();
  const shop = await (await fetch(`${url}/api/shop`)).json();
  let requestedChallenge, passwordUpdated = false;
  await session.route('**/api/config', route => route.fulfill({ json: {
    local: false, supabase: url, publishableKey: 'test-publishable-key',
  } }));
  await session.route('**/auth/v1/recover?*', route => {
    const redirect = new URL(route.request().url()).searchParams.get('redirect_to');
    assert.equal(redirect, `${url}/`);
    const body = route.request().postDataJSON();
    assert.equal(body.email, 'staff@example.invalid');
    assert.equal(body.code_challenge_method, 's256');
    requestedChallenge = body.code_challenge;
    return route.fulfill({ json: {} });
  });
  await session.route('**/auth/v1/token?grant_type=pkce', route => {
    const { auth_code, code_verifier } = route.request().postDataJSON();
    assert.equal(auth_code, 'test-recovery-code');
    assert.equal(createHash('sha256').update(code_verifier).digest('base64url'), requestedChallenge);
    return route.fulfill({ json: { access_token: 'recovering-staff', expires_at: Date.now() / 1000 + 1800 } });
  });
  await session.route('**/auth/v1/user', route => {
    assert.equal(route.request().method(), 'PUT');
    assert.equal(route.request().headers().authorization, 'Bearer recovering-staff');
    assert.deepEqual(route.request().postDataJSON(), { password: 'replacement-test-password' });
    passwordUpdated = true;
    return route.fulfill({ json: {} });
  });
  await session.route('**/api/shop', route => {
    assert.equal(passwordUpdated, true);
    return route.fulfill({ json: shop });
  });

  await page.goto(`${url}/?code=without-browser-verifier`);
  await page.getByText('Request a new reset link and open it in the same browser.').waitFor();
  assert.equal(new URL(page.url()).search, '');
  await page.getByLabel('Email').fill('staff@example.invalid');
  await page.getByRole('button', { name: 'Reset password' }).click();
  await page.getByText(/check your inbox/i).waitFor();

  const callback = await session.newPage();
  await callback.goto(`${url}/?code=test-recovery-code`);
  await callback.getByRole('heading', { name: 'Set your staff password' }).waitFor();
  assert.equal(new URL(callback.url()).search, '');
  assert.equal(await callback.evaluate(() => localStorage.getItem('freshflow-password-recovery')), null);
  await callback.getByLabel('Password').fill('replacement-test-password');
  await callback.getByRole('button', { name: 'Set your staff password' }).click();
  await callback.getByRole('heading', { name: 'Your produce, in view.' }).waitFor();
});
