import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { fixture, png } from './fixture.mjs';

test('retail workflows keep sample calls isolated and transact each staff decision once', async context => {
  const url = await fixture(context);
  const stock = async () => (await fetch(`${url}/api/shop`)).json();
  const get = path => fetch(`${url}${path}`);
  const post = (path, body = png) => fetch(`${url}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'image/png' }, body,
  });
  const transact = async (action, body, status = 200, actor = '') => {
    const response = await fetch(`${url}/api/action/${action}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FreshFlow-Actor': actor },
      body: JSON.stringify({ requestId: randomUUID(), confirmed: true, ...body }) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
  const initial = await stock();
  assert.deepEqual(Object.fromEntries(initial.batches.map(batch => [batch.product, batch.quantity])),
    { apple: 10, tomato: 20, potato: 7, brinjal: 5, orange: 9 });
  assert.equal(initial.products.length, 14);
  assert.equal((await (await post('/api/assess/brinjal')).json()).reason, 'unsupported_produce');
  assert.equal((await (await post('/api/assess/tomato')).json()).reason, 'model_unavailable');
  assert.equal((await post('/api/photo', Buffer.from('definitely not an image'))).status, 400);
  assert.deepEqual(await stock(), initial);

  const { key } = await (await post('/api/photo')).json();
  assert.deepEqual(Buffer.from(await (await get(`/api/photo/${key}`)).arrayBuffer()), png);
  const delivery = { requestId: randomUUID(), product: 'tomato', supplier: 'Garden Cooperative', unit: 'kg',
    received: 12, accepted: 8, held: 3, rejected: 1, cost: 25, price: 50, condition: 'mixed', photo: key, note: 'Soft skins' };
  await transact('receive', { ...delivery, confirmed: false }, 409);
  await transact('receive', { ...delivery, accepted: 7 }, 400);
  const batch = await transact('receive', delivery);
  assert.deepEqual(await transact('receive', delivery), batch);
  assert.equal((await stock()).batches.length, 6);
  assert.match(await (await get(`/api/batch/${batch.id}/qr`)).text(), /<svg/);
  assert.deepEqual((await stock()).reports.review[0].reasons, ['held_stock']);
  await transact('reinspect', { batch: batch.id, release: 1, hold: 0, condition: 'rotten', note: 'Check' }, 400);
  await transact('reinspect', { batch: batch.id, release: 1, hold: 0, condition: 'fresh', note: 'Moved to shelf' });
  const sale = await transact('checkout', { lines: [{ batch: batch.id, quantity: 8 }], language: 'ta' });
  assert.equal(sale.total, 400);
  assert.equal(sale.language, 'ta');
  const races = await Promise.all([200, 409].map(async () => {
    const response = await fetch(`${url}/api/action/checkout`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: randomUUID(), confirmed: true, lines: [{ batch: batch.id, quantity: 1 }] }) });
    return response.status;
  }));
  assert.deepEqual(races.sort(), [200, 409]);
  await transact('return', { sale: sale.id, line: sale.lines[0].id, quantity: 9, disposition: 'hold', note: 'Return' }, 409);
  assert.equal((await transact('return', { sale: sale.id, line: sale.lines[0].id, quantity: 1,
    disposition: 'hold', note: 'Customer return' })).refund, 50);
  await transact('waste', { batch: batch.id, quantity: 1, source: 'held', note: 'Bruised' });
  const claim = await transact('claim', { batch: batch.id, note: 'One kilogram rejected' });
  assert.equal(claim.photo, key);
  await transact('resolve', { claim: claim.id, outcome: 'credited', credit: 25, note: 'Credit received' });
  const feedback = await transact('feedback', { product: 'tomato', condition: 'rotten', photo: key });
  await transact('reviewFeedback', { feedback: feedback.id, outcome: 'approved', note: 'Agree' }, 409);
  await transact('reviewFeedback', { feedback: feedback.id, outcome: 'approved', note: 'Agree' }, 200, 'reviewer');

  const final = await stock();
  assert.equal(final.reports.grossMargin, 200);
  assert.equal(final.reports.revenue, 400);
  assert.equal(final.reports.wasteCost, 25);
  assert.equal(final.reports.supplier[0].credits, 25);
  assert.equal(final.feedback[0].status, 'approved');
  assert.equal(final.inspections.length, 2);
  assert.equal(final.reports.purchase.length, 0);
});
