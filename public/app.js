import { API, MARKET_PHOTO, SAMPLE_PHOTO } from './config.js';
import { translate } from './i18n.js';

const pages = {
  overview: 'layout-dashboard', receive: 'package-check', inventory: 'boxes', checkout: 'shopping-basket',
  receipts: 'receipt-text', review: 'clipboard-check', claims: 'truck', reports: 'chart-no-axes-combined', feedback: 'message-square-check',
};
const $ = selector => document.querySelector(selector);
const main = $('#main');
const modal = $('#dialog');
const sessionKey = 'freshflow-session';
const setupKey = 'freshflow-password-setup';
const recoveryKey = 'freshflow-password-recovery';
let auth = JSON.parse(sessionStorage.getItem(sessionKey) || 'null');
let setupToken = new URLSearchParams(location.hash.slice(1)).get('setup');
let recoveryCode = new URLSearchParams(location.search).get('code');
let lang = localStorage.getItem('freshflow-lang') === 'ta' ? 'ta' : 'en';
let config, state, assessment, image, imageUrl, sample = false, pendingConfirmation, toastTimer;
let inspectionVersion = 0;
let batchLink = new URL(location.href).searchParams.get('batch');
let receiptLanguage = localStorage.getItem('freshflow-receipt') === 'ta' ? 'ta' : 'en';
const cart = new Map();
const t = (key, language = lang) => translate(key, language);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const icon = name => `<svg aria-hidden="true"><use href="./assets/icons.svg#${name}"></use></svg>`;
const currency = (value, language = lang) => new Intl.NumberFormat(language === 'ta' ? 'ta-IN' : 'en-IN', {
  style: 'currency', currency: 'INR',
}).format(value);
const date = value => new Intl.DateTimeFormat(lang === 'ta' ? 'ta-IN' : 'en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
}).format(new Date(value));
const pct = value => value == null ? '—' : `${Math.round(value * 100)}%`;
const weight = (value, unit, language = lang) => `${Number(value).toLocaleString(language === 'ta' ? 'ta-IN' : 'en-IN')} ${t(unit, language)}`;
const product = (id, language = lang) => t(id, language);
const batchFor = id => state.batches.find(batch => batch.id === id);
const batchName = batch => `${product(batch.product)} · ${batch.id.startsWith('opening-') ? t('opening') : batch.id.slice(0, 8)}`;
const page = () => Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
const status = (key, alert = false) => `<span class="tag${alert ? ' alert' : ''}">${t(key)}</span>`;
const button = (label, action, value = '', style = 'secondary') =>
  `<button type="button" class="${style}" data-action="${action}" data-value="${escape(value)}">${t(label)}</button>`;
const link = (label, route, style = 'secondary') => `<a href="#${route}" class="${style}">${t(label)}</a>`;
const empty = (key = 'empty') => `<p class="empty">${t(key)}</p>`;
const title = (label, description) => `<div class="section-head"><div><h1>${t(label)}</h1>${description ? `<p class="sub">${t(description)}</p>` : ''}</div></div>`;
const panel = (label, content) => `<section class="panel"><h2>${t(label)}</h2>${content}</section>`;
const table = (headers, rows, emptyKey) => rows.length ? `<div class="scroller" tabindex="0"><table><thead><tr>${headers.map(key =>
  `<th scope="col">${t(key)}</th>`).join('')}</tr></thead><tbody>${rows.map(row =>
  `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : empty(emptyKey);
const choices = keys => keys.map(key => [key, t(key)]);
const products = () => state.products.map(item => [item.id, product(item.id)]);
const stock = (filter = () => true) => state.batches.filter(filter).map(batch => [batch.id, batchName(batch)]);
const input = (name, label, attrs = '') => `<label class="field">${t(label)}<input name="${name}" ${attrs}></label>`;
const number = (name, label = name, value = '', required = true, step = '0.001') =>
  input(name, label, `type="number" min="0" max="1000000" step="${step}" value="${escape(value)}" ${required ? 'required' : ''}`);
const select = (name, label, options, selected) => `<label class="field">${t(label)}<select name="${name}" required>
  ${options.map(([key, text]) => `<option value="${escape(key)}" ${key === selected ? 'selected' : ''}>${escape(text)}</option>`).join('')}</select></label>`;
const photo = () => input('photo', 'photo', 'type="file" accept="image/jpeg,image/png,image/webp"');
const notes = (required = false) => `<label class="field">${t('note')}<textarea name="note" maxlength="1600" ${required ? 'required' : ''}></textarea></label>
  <div>${button('dictation', 'dictation', '', 'text-button')}</div>`;
const conditions = () => select('condition', 'condition', choices(['uncertain', 'fresh', 'rotten', 'mixed']));
const fields = (...items) => `<div class="fields">${items.join('')}</div>`;
const form = (action, content, label = 'confirm', extra = '') => `<form data-form="${action}" ${extra}>
  ${content}<p class="form-state" role="status"></p><div><button class="primary" type="submit">${t(label)}</button></div></form>`;
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${escape(value)}">`;

function saveSession(value) {
  auth = value;
  if (value) sessionStorage.setItem(sessionKey, JSON.stringify(value));
  else {
    sessionStorage.removeItem(sessionKey);
    sessionStorage.removeItem(setupKey);
  }
}

async function getToken() {
  if (!auth) return null;
  if (auth.expires_at && auth.expires_at <= Date.now() / 1000 + 30) {
    await authenticate('refresh_token', { refresh_token: auth.refresh_token });
  }
  return auth?.access_token;
}

async function request(path, options = {}, binary = false) {
  const token = path === '/api/config' ? null : await getToken();
  const response = await fetch(`${API}${path}`, { ...options, headers: {
    ...options.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}),
  } });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw new Error(failure.error || 'fallback');
  }
  return binary ? response.blob() : response.json();
}

function showToast(key) {
  const target = $('#toast');
  target.textContent = t(key);
  target.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { target.hidden = true; }, 4300);
}

async function authenticate(grantType, credentials) {
  const response = await fetch(`${config.supabase}/auth/v1/token?grant_type=${grantType}`, {
    method: 'POST',
    headers: { apikey: config.publishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  if (!response.ok) {
    if (grantType === 'refresh_token') saveSession(null);
    throw new Error(grantType === 'password' ? 'invalid_login' : 'sign_in_required');
  }
  saveSession(await response.json());
}

async function acceptInvitation(token) {
  const response = await fetch(`${config.supabase}/auth/v1/verify`, {
    method: 'POST',
    headers: { apikey: config.publishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'invite', token_hash: token }),
  });
  if (!response.ok) throw new Error('invite_expired');
  saveSession(await response.json());
  sessionStorage.setItem(setupKey, '1');
}

async function sendPasswordReset(_, control) {
  const email = control.closest('form').elements.email;
  if (!email.reportValidity()) return;
  control.disabled = true;
  try {
    const verifier = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const challenge = btoa(String.fromCharCode(...hash)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    const redirect = new URL(location.pathname, location.origin);
    const endpoint = new URL(`${config.supabase}/auth/v1/recover`);
    endpoint.searchParams.set('redirect_to', redirect.href);
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { apikey: config.publishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.value.trim(), code_challenge: challenge, code_challenge_method: 's256' }),
    });
    if (!response.ok) throw new Error('reset_send_failed');
    localStorage.setItem(recoveryKey, JSON.stringify({ verifier, expires: Date.now() + 3_600_000 }));
    showToast('reset_sent');
  } finally {
    control.disabled = false;
  }
}

async function acceptRecovery(code) {
  try {
    const recovery = JSON.parse(localStorage.getItem(recoveryKey) || 'null');
    if (!recovery?.verifier || recovery.expires <= Date.now()) {
      localStorage.removeItem(recoveryKey);
      throw new Error('reset_link_invalid');
    }
    await authenticate('pkce', { auth_code: code, code_verifier: recovery.verifier });
    localStorage.removeItem(recoveryKey);
    sessionStorage.setItem(setupKey, '1');
    state = null;
  } catch {
    throw new Error('reset_link_invalid');
  }
}

function layout() {
  document.documentElement.lang = lang;
  $('#skip').textContent = t('skip');
  $('#nav').setAttribute('aria-label', t('nav'));
  $('#nav').innerHTML = state ? Object.entries(pages).map(([key, glyph]) =>
    `<a href="#${key}" ${page() === key ? 'aria-current="page"' : ''}>${icon(glyph)}${t(key)}</a>`).join('') : '';
  $('#location').textContent = state ? t(page()) : t('workspace');
  $('#rail-label').textContent = t('workspace');
  const languageButton = $('#language');
  languageButton.textContent = lang === 'ta' ? 'English' : 'தமிழ்';
  languageButton.setAttribute('aria-label', `${languageButton.textContent} ${t('language')}`);
  $('#menu').setAttribute('aria-label', t('menu'));
  $('#voice').setAttribute('aria-label', t('voice'));
  $('#voice').title = t('voice');
  $('#voice').hidden = !state;
  $('#signout').hidden = !auth;
  $('#signout').textContent = t('signOut');
  document.querySelectorAll('[data-icon]').forEach(item => { item.innerHTML = icon(item.dataset.icon); });
}

function overview() {
  const active = state.batches.filter(batch => batch.quantity || batch.held);
  const stockTotal = unit => state.batches.filter(batch => batch.unit === unit).reduce((n, batch) => n + batch.quantity, 0);
  return `<section class="hero${MARKET_PHOTO ? '' : ' no-photo'}"><div class="hero-copy"><h1>${t('overviewTitle')}</h1><p>${t('overviewText')}</p>
    ${link('receiveNow', 'receive', 'primary')}</div>${MARKET_PHOTO ? `<img src="${escape(MARKET_PHOTO)}" alt="">` : ''}</section>
    <div class="metrics"><div class="metric"><span>${t('sellable')}</span><strong>${weight(stockTotal('kg'), 'kg')}</strong>
    ${stockTotal('piece') ? `<small>${weight(stockTotal('piece'), 'piece')}</small>` : ''}</div>
    <div class="metric"><span>${t('batches')}</span><strong>${active.length}</strong></div>
    <div class="metric"><span>${t('attention')}</span><strong>${state.reports.review.length}</strong></div></div>
    ${panel('stock', table(['product', 'available', 'held', 'batch'], active.map(batch => [
      product(batch.product), weight(batch.quantity, batch.unit), weight(batch.held, batch.unit),
      button('details', 'batch', batch.id, 'text-button'),
    ])))}<p class="sub"><a href="./assets/demo/credits.txt">${t('demoPhotoCredits')}</a></p>`;
}

function receive() {
  return `${title('receive', 'receivingHint')}<div class="columns">
    ${panel('delivery', form('receive', fields(select('product', 'product', products(), 'tomato'),
      input('supplier', 'supplier', 'required maxlength="160"'), select('unit', 'unit', choices(['kg', 'piece'])),
      number('received'), number('accepted'), number('held', 'held', 0), number('rejected', 'rejected', 0),
      number('cost', 'cost', '', false, '0.01'), number('price', 'price', '', false, '0.01'), conditions()) + notes()))}
    ${panel('inspectTitle', `<div class="stack"><p class="sub">${t('inspectHint')}</p>
      ${input('inspection', 'photo', 'type="file" accept="image/jpeg,image/png,image/webp" data-inspection-photo')}
      <div class="actions">${button('assess', 'assess', '', 'primary')}${SAMPLE_PHOTO ? button('sample', 'sample') : ''}${button('clear', 'clearPhoto')}</div>
      <div id="inspection-preview"></div>${SAMPLE_PHOTO ? `<p class="sub">${t('sampleHint')}</p>` : ''}</div>`)}
  </div>`;
}

function inventory() {
  return title('inventory') + panel('batches', table(['product', 'supplier', 'available', 'held', 'condition', 'batch'],
    state.batches.map(batch => [product(batch.product), escape(batch.supplier || t('opening')), weight(batch.quantity, batch.unit),
      weight(batch.held, batch.unit), status(batch.decision || 'noStatus', batch.held > 0), button('details', 'batch', batch.id)])));
}

function checkout() {
  const saleable = stock(batch => batch.quantity > 0);
  const items = [...cart.values()];
  return title('checkout') + `<div class="columns">
    ${panel('add', saleable.length ? form('cart', select('batch', 'batch', saleable) +
      fields(number('quantity'), number('price', 'price', '', true, '0.01')), 'add') : empty())}
    ${panel('cart', table(['product', 'quantity', 'price', 'total', 'remove'], items.map(line =>
      [product(batchFor(line.batch).product), weight(line.quantity, batchFor(line.batch).unit),
        currency(line.price), currency(line.price * line.quantity), button('remove', 'remove', line.batch, 'text-button')])) +
      (items.length ? form('checkout', `<strong>${t('total')} · ${currency(items.reduce((n, line) => n + line.quantity * line.price, 0))}</strong>` +
        select('language', 'receiptLang', [['en', 'English'], ['ta', 'தமிழ்']], receiptLanguage)) : ''))}</div>`;
}

function receipts() {
  return title('receipts') + panel('receipts', table(['receipt', 'created', 'total', 'return'], state.sales.map(sale =>
    [button('receipt', 'receipt', sale.id), date(sale.created), currency(sale.total), button('return', 'saleReturn', sale.id)])));
}

function review() {
  return title('review') + panel('attention', state.reports.review.length ? state.reports.review.map(item => {
    const batch = batchFor(item.id);
    return `<div class="row-entry"><div><strong>${escape(batchName(batch))}</strong><p>${item.reasons.map(reason => t(reason)).join(' · ')}</p></div>
      ${button('reinspect', 'reinspect', batch.id)}</div>`;
  }).join('') : empty('noReview'));
}

function claims() {
  const linked = stock(batch => batch.supplier);
  return title('claims') + `<div class="columns">
    ${panel('newClaim', linked.length ? form('claim', select('batch', 'batch', linked) + photo() + notes(true), 'confirm') : empty())}
    ${panel('claims', state.claims.length ? state.claims.map(item => `<div class="row-entry"><div>
      <strong>${escape(item.supplier)}</strong><p>${escape(item.note)}</p>
      ${status(item.status, item.status === 'open')}${item.credit ? ` · ${currency(item.credit)}` : ''}
      ${item.replacement ? ` · ${weight(item.replacement, batchFor(item.batch).unit)}` : ''}</div>
      <div class="actions">${item.photo ? button('evidence', 'evidence', item.photo) : ''}
      ${item.status === 'open' ? button('resolve', 'resolve', item.id) : ''}</div></div>`).join('') : empty())}</div>
    ${panel('scorecards', table(['supplier', 'deliveries', 'acceptance', 'openClaims', 'credits'],
      state.reports.supplier.map(item => [escape(item.name), item.deliveries, pct(item.meanAcceptance), item.openClaims, currency(item.credits)])))}`;
}

function reports() {
  const result = state.reports;
  const metric = (label, amount, missing = 0) => `<div class="metric"><span>${t(label)}</span><strong>${currency(amount)}</strong>
    ${missing ? `<small>${t('missingCost')} · ${missing}</small>` : ''}</div>`;
  return title('reports') + `<div class="metrics">${metric('revenue', result.revenue)}${metric('margin', result.grossMargin, result.missingCosts)}
    ${metric('wasteCost', result.wasteCost, result.wasteMissingCosts)}</div>` +
    panel('waste', table(['product', 'quantity', 'cost', 'note'], result.waste.map(item => [
      product(item.product), weight(item.quantity, item.unit), item.cost === null ? '—' : currency(item.quantity * item.cost), escape(item.note),
    ]))) + panel('purchase', `<p class="sub">${t('purchaseHint')}</p>` +
    table(['product', 'demand', 'available', 'suggested'], result.purchase.map(item => [
      product(item.product), weight(item.demand, item.unit), weight(item.onHand, item.unit), weight(item.suggested, item.unit),
    ])));
}

function feedback() {
  return title('feedback', 'feedbackHint') + `<div class="columns">
    ${panel('sendFeedback', form('feedback', fields(select('product', 'product', products()), conditions()) + photo() + notes()))}
    ${panel('feedback', (state.feedback ?? []).length ? state.feedback.map(item => `<div class="row-entry"><div>
      <strong>${product(item.product)}</strong><p>${t(item.condition)} · ${t(item.status)}</p><p>${escape(item.note)}</p>
      ${item.status === 'pending' && item.by === state.actor ? `<p>${t('yours')}</p>` : ''}</div>
      <div class="actions">${button('evidence', 'evidence', item.photo)}
      ${item.status === 'pending' && item.by !== state.actor ? button('reviewFeedback', 'reviewFeedback', item.id) : ''}</div></div>`).join('') : empty())}</div>`;
}

function render() {
  layout();
  if (config && auth && sessionStorage.getItem(setupKey)) {
    main.innerHTML = `<section class="panel sign-in"><h1>${t('setPassword')}</h1>${form('setPassword',
      input('password', 'password', 'type="password" autocomplete="new-password" minlength="12" required'), 'setPassword')}</section>`;
    return;
  }
  if (!config || !state) {
    main.innerHTML = config && !config.local && !auth ? `<section class="panel sign-in"><h1>${t('signIn')}</h1>${form('signIn',
      input('email', 'email', 'type="email" autocomplete="username" required') +
      input('password', 'password', 'type="password" autocomplete="current-password" required') +
      button('forgotPassword', 'sendPasswordReset', '', 'text-button'), 'signIn')}</section>` :
      `<section class="panel"><p>${t(API || !location.hostname.endsWith('github.io') ? 'noShop' : 'config')}</p>${button('retry', 'retry')}</section>`;
    return;
  }
  main.innerHTML = ({ overview, receive, inventory, checkout, receipts, review, claims, reports, feedback })[page()]();
  if (page() === 'receive') renderAssessment();
  if (page() === 'checkout') fillPrice();
}

function renderAssessment() {
  const target = $('#inspection-preview');
  if (!target) return;
  target.innerHTML = imageUrl ? `<img class="${sample ? 'sample-preview' : 'preview'}" src="${escape(imageUrl)}" alt="${t('photo')}">` : '';
  if (assessment) target.innerHTML += `<div class="assessment" role="status"><strong>${t('inspectTitle')}</strong>
    <p>${escape(assessmentText())}</p>${button('speak', 'speak', '', 'text-button')}</div>`;
}

function assessmentText() {
  if (!assessment) return '';
  if (assessment.status === 'assessed') return `${product(assessment.produce)} · ${t(assessment.condition)} · ${t('confidence')} ${pct(assessment.confidence)}`;
  return t(assessment.reason || 'manual');
}

function resetPhoto() {
  inspectionVersion++;
  if (imageUrl?.startsWith('blob:')) URL.revokeObjectURL(imageUrl);
  image = imageUrl = assessment = undefined;
  sample = false;
}

function showDialog(label, content) {
  if (dialogImage) { URL.revokeObjectURL(dialogImage); dialogImage = undefined; }
  modal.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${t(label)}</h2>${button('close', 'close', '', 'text-button')}</div>${content}`;
  modal.setAttribute('aria-labelledby', 'dialog-title');
  if (!modal.open) modal.showModal();
}

function confirmAction() {
  const prompt = document.createElement('dialog');
  prompt.setAttribute('aria-labelledby', 'confirmation-title');
  prompt.innerHTML = `<form method="dialog"><h2 id="confirmation-title">${t('confirmTitle')}</h2><p>${t('confirmText')}</p>
    <div class="actions"><button class="secondary" value="cancel" autofocus>${t('cancel')}</button>
    <button class="primary" value="confirm">${t('confirm')}</button></div></form>`;
  document.body.append(prompt);
  prompt.showModal();
  return new Promise(resolve => prompt.addEventListener('close', () => {
    const confirmed = prompt.returnValue === 'confirm';
    prompt.remove();
    resolve(confirmed);
  }, { once: true }));
}

function batchDialog(id) {
  const batch = batchFor(id);
  if (!batch) throw new Error('record_missing');
  const rows = state.inspections.filter(record => record.batch === id);
  showDialog('details', `<p><strong>${escape(batchName(batch))}</strong></p><p>${escape(batch.supplier || t('opening'))} · ${date(batch.created)}</p>
    <p>${t('available')} · ${weight(batch.quantity, batch.unit)} &nbsp; ${t('held')} · ${weight(batch.held, batch.unit)}</p>
    <div class="actions">${button('code', 'qr', id)}${button('reinspect', 'reinspect', id)}${button('writeOff', 'waste', id)}</div>
    <h3>${t('history')}</h3>${rows.length ? rows.map(row => `<div class="row-entry"><div>
    <strong>${t(row.condition)} · ${date(row.created)}</strong><p>${escape(row.note)}</p></div>${row.photo ? button('evidence', 'evidence', row.photo) : ''}</div>`).join('') : empty()}`);
}

function receipt(id) {
  const sale = state.sales.find(item => item.id === id);
  const language = sale.language;
  const local = key => t(key, language);
  showDialog('receipt', `<div lang="${language}"><strong>FreshFlow AI</strong><p>${escape(sale.id)}</p>
    <p>${new Intl.DateTimeFormat(language === 'ta' ? 'ta-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(sale.created))}</p>
    ${sale.lines.map(line => `<div class="row-entry"><span>${product(line.product, language)} · ${weight(line.quantity, line.unit, language)}</span>
      <strong>${currency(line.total, language)}</strong></div>`).join('')}
    <p><strong>${local('total')} · ${currency(sale.total, language)}</strong></p>
    ${sale.lines.flatMap(line => line.returns.map(item => `<p>${local('refund')} · ${currency(item.refund, language)}</p>`)).join('')}</div>
    <div class="actions no-print">${button('print', 'print')}${button('return', 'saleReturn', id)}</div>`);
  $('#dialog-title').textContent = local('receipt');
  $('#dialog-title').lang = language;
}

function saleReturn(id) {
  const sale = state.sales.find(item => item.id === id);
  const choices = sale.lines.flatMap(line => {
    const remaining = line.quantity - line.returns.reduce((n, item) => n + item.quantity, 0);
    return remaining > 0.00001 ? [[line.id, `${product(line.product)} · ${weight(remaining, line.unit)}`]] : [];
  });
  showDialog('return', choices.length ? form('return', hidden('sale', id) + select('line', 'product', choices) +
    fields(number('quantity', 'inlineReturn'), select('disposition', 'disposition', [['hold', t('hold')], ['waste', t('waste')]])) + notes(true)) : empty());
}

function speech(field) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) return showToast('speech_unavailable');
  const recognition = new Recognition();
  recognition.lang = lang === 'ta' ? 'ta-IN' : 'en-IN';
  recognition.onstart = () => showToast('listening');
  recognition.onerror = () => showToast('speech_failed');
  recognition.onresult = event => {
    const spoken = event.results[0][0].transcript.trim();
    if (field) { field.value = [field.value, spoken].filter(Boolean).join(' '); return; }
    const commands = {
      receive: ['receiving', 'receive', 'வரவு'], inventory: ['inventory', 'stock', 'இருப்பு'],
      checkout: ['checkout', 'விற்பனை'], review: ['review', 'மறுஆய்வு'], speak: ['read result', 'முடிவை வாசி'],
    };
    const found = Object.entries(commands).find(([, words]) => words.some(word => spoken.toLowerCase().includes(word)));
    if (!found) return showToast('speech_unknown');
    if (found[0] === 'speak') return playResult();
    location.hash = found[0];
  };
  try { recognition.start(); } catch { showToast('speech_failed'); }
}

function playResult() {
  if (!assessment) return showToast('photo_required');
  if (!window.speechSynthesis) return showToast('speechSynthesis');
  const utterance = new SpeechSynthesisUtterance(assessmentText());
  utterance.lang = lang === 'ta' ? 'ta-IN' : 'en-IN';
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
}

async function assess(file, produce, isSample) {
  if (!file) throw new Error('photo_required');
  const version = ++inspectionVersion;
  const result = await request(`/api/assess/${encodeURIComponent(produce)}`, {
    method: 'POST', headers: { 'Content-Type': file.type }, body: file,
  });
  if (version !== inspectionVersion) return;
  assessment = result;
  sample = isSample;
  renderAssessment();
}

let dialogImage;
modal.addEventListener('close', () => {
  if (!modal.open && dialogImage) { URL.revokeObjectURL(dialogImage); dialogImage = undefined; }
});

const controls = {
  batch: batchDialog, receipt, saleReturn, retry: load,
  sendPasswordReset,
  close: () => modal.close(), print: () => window.print(), speak: playResult,
  dictation: (id, control) => speech(control.form?.elements.note || control.closest('form')?.elements.note),
  remove: id => { cart.delete(id); render(); },
  clearPhoto: () => { resetPhoto(); const field = $('[data-inspection-photo]'); if (field) field.value = ''; renderAssessment(); },
  assess: () => assess(sample ? null : image, $('[data-form="receive"]').elements.product.value, false),
  sample: async () => {
    const response = await fetch(SAMPLE_PHOTO);
    if (!response.ok) throw new Error('invalid_photo');
    resetPhoto();
    imageUrl = new URL(SAMPLE_PHOTO, location.href).href;
    await assess(await response.blob(), 'tomato', true);
  },
  qr: async id => {
    const blob = await request(`/api/batch/${encodeURIComponent(id)}/qr`, {}, true);
    showDialog('code', `<p>${escape(batchName(batchFor(id)))}</p><img class="qr" alt="${t('code')}"><div class="no-print">${button('print', 'print')}</div>`);
    dialogImage = URL.createObjectURL(blob);
    modal.querySelector('img').src = dialogImage;
  },
  evidence: async key => {
    const blob = await request(`/api/photo/${encodeURIComponent(key)}`, {}, true);
    showDialog('evidence', `<img class="preview" alt="${t('evidence')}">`);
    dialogImage = URL.createObjectURL(blob);
    modal.querySelector('img').src = dialogImage;
  },
  reinspect: id => showDialog('reinspect', form('reinspect', hidden('batch', id) +
    fields(conditions(), number('release', 'release', 0), number('hold', 'hold', 0)) + photo() + notes(true))),
  waste: id => showDialog('writeOff', form('waste', hidden('batch', id) + fields(number('quantity'),
    select('source', 'source', [['quantity', t('available')], ['held', t('held')]])) + notes(true))),
  resolve: id => showDialog('resolve', form('resolve', hidden('claim', id) +
    fields(select('outcome', 'outcome', choices(['credited', 'replaced', 'declined'])),
      number('credit', 'credit', '', false, '0.01'), number('replacement', 'replacement', '', false)) + notes(true))),
  reviewFeedback: id => showDialog('reviewFeedback', form('reviewFeedback', hidden('feedback', id) +
    select('outcome', 'outcome', choices(['approved', 'declined'])) + notes(true))),
};

function fillPrice() {
  const cartForm = $('[data-form="cart"]');
  if (cartForm) cartForm.elements.price.value = batchFor(cartForm.elements.batch.value)?.price ?? '';
}

document.addEventListener('click', async event => {
  const control = event.target.closest('[data-action]');
  if (!control || control.disabled) return;
  control.disabled = true;
  try {
    await controls[control.dataset.action](control.dataset.value, control);
  } catch (error) {
    showToast(error.message);
  } finally {
    control.disabled = false;
  }
});

document.addEventListener('change', event => {
  if (event.target.matches('[data-inspection-photo]')) {
    resetPhoto();
    image = event.target.files[0];
    if (image) imageUrl = URL.createObjectURL(image);
    renderAssessment();
  }
  if (event.target.matches('[data-form="receive"] [name="product"]')) {
    inspectionVersion++;
    assessment = undefined;
    renderAssessment();
  }
  if (event.target.matches('[data-form="cart"] [name="batch"]')) fillPrice();
  if (event.target.matches('[data-form="checkout"] [name="language"]')) {
    receiptLanguage = event.target.value;
    localStorage.setItem('freshflow-receipt', receiptLanguage);
  }
});

const retryKeys = new WeakMap();
document.addEventListener('submit', async event => {
  const element = event.target;
  if (!element.dataset.form) return;
  event.preventDefault();
  if (element.dataset.working) return;
  element.dataset.working = '1';
  const trigger = element.querySelector('[type="submit"]');
  trigger.disabled = true;
  const message = element.querySelector('.form-state');
  const action = element.dataset.form;
  const data = Object.fromEntries(new FormData(element));
  message.textContent = '';
  try {
    if (action === 'signIn') {
      await authenticate('password', data);
      await load(true);
      return;
    }
    if (action === 'setPassword') {
      const token = await getToken();
      if (!token) throw new Error('sign_in_required');
      const response = await fetch(`${config.supabase}/auth/v1/user`, {
        method: 'PUT',
        headers: { apikey: config.publishableKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: data.password }),
      });
      if (!response.ok) throw new Error('password_setup_failed');
      sessionStorage.removeItem(setupKey);
      await load(true);
      return;
    }
    if (action === 'cart') {
      const batch = batchFor(data.batch);
      const quantity = Number(data.quantity);
      if (quantity <= 0 || quantity > batch.quantity) throw new Error('insufficient_stock');
      if (batch.unit === 'piece' && !Number.isInteger(quantity)) throw new Error('whole_pieces_required');
      cart.set(data.batch, { batch: data.batch, quantity, price: Number(data.price) });
      render();
      return;
    }
    if (pendingConfirmation) return;
    pendingConfirmation = confirmAction();
    const confirmed = await pendingConfirmation;
    pendingConfirmation = null;
    if (!confirmed) return;
    if (action === 'checkout') data.lines = [...cart.values()];
    const file = data.photo?.size ? data.photo : (action === 'receive' && !sample ? image : null);
    delete data.photo;
    message.textContent = t('working');
    const signature = JSON.stringify(data) + (file ? `${file.name}|${file.size}|${file.lastModified}` : '');
    let retry = retryKeys.get(element);
    if (retry?.signature !== signature) {
      retry = { signature, id: crypto.randomUUID() };
      retryKeys.set(element, retry);
    }
    if (file && !retry.photo) {
      const stored = await request('/api/photo', { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
      retry.photo = stored.key;
    }
    if (retry.photo) data.photo = retry.photo;
    const result = await request(`/api/action/${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, confirmed, requestId: retry.id }),
    });
    if (action === 'checkout') cart.clear();
    if (action === 'receive') resetPhoto();
    if (modal.open) modal.close();
    await load();
    showToast('done');
    if (action === 'checkout') receipt(result.id);
  } catch (error) {
    message.textContent = t(error.message);
  } finally {
    trigger.disabled = false;
    delete element.dataset.working;
  }
});

function toggleMenu(show) {
  $('.rail').classList.toggle('open', show);
  $('#menu').setAttribute('aria-expanded', String(show));
}

$('#language').addEventListener('click', () => {
  const previous = page() === 'receive' ? $('[data-form="receive"]') : null;
  const values = previous ? new FormData(previous) : null;
  lang = lang === 'ta' ? 'en' : 'ta';
  localStorage.setItem('freshflow-lang', lang);
  render();
  if (values) for (const [name, value] of values) $('[data-form="receive"]').elements[name].value = value;
});
$('#menu').addEventListener('click', () => toggleMenu(!$('.rail').classList.contains('open')));
$('#nav').addEventListener('click', event => { if (event.target.closest('a')) toggleMenu(false); });
$('#voice').addEventListener('click', () => { showToast('voiceHint'); speech(); });
$('#signout').addEventListener('click', async () => {
  try {
    if (auth) await fetch(`${config.supabase}/auth/v1/logout`, { method: 'POST',
      headers: { apikey: config.publishableKey, Authorization: `Bearer ${auth.access_token}` } });
  } catch {
    showToast('noShop');
  } finally {
    saveSession(null); state = null; cart.clear(); resetPhoto(); render();
  }
});
window.addEventListener('hashchange', () => { toggleMenu(false); render(); main.focus({ preventScroll: true }); });

async function load(propagate = false) {
  try {
    config = await request('/api/config');
    if (!config.local && setupToken) {
      const token = setupToken;
      setupToken = null;
      history.replaceState(history.state, '', location.pathname + location.search);
      await acceptInvitation(token);
      state = null;
    }
    if (!config.local && recoveryCode) {
      const code = recoveryCode;
      recoveryCode = null;
      const clean = new URL(location.href);
      clean.searchParams.delete('code');
      history.replaceState(history.state, '', clean);
      await acceptRecovery(code);
    }
    if (config.local || (auth && !sessionStorage.getItem(setupKey))) state = await request('/api/shop');
  } catch (error) {
    if (error.message === 'sign_in_required' || error.message === 'staff_required') saveSession(null);
    if (propagate) throw error;
    showToast(error.message);
  }
  render();
  if (batchLink && state) {
    const id = batchLink;
    batchLink = null;
    location.hash = 'inventory';
    if (batchFor(id)) batchDialog(id);
    else showToast('record_missing');
  }
}

await load();
