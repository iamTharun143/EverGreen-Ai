import { randomUUID } from 'node:crypto';
import { shop } from './store.mjs';

export class RetailError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}

const assert = (condition, code, status) => {
  if (!condition) throw new RetailError(code, status);
};
const rounded = number => Math.round(number * 1000) / 1000;
const money = number => Math.round(number * 100) / 100;
const amount = (value, required = true) => {
  if (!required && (value === undefined || value === null || value === '')) return null;
  assert(value !== null && value !== '' && ['number', 'string'].includes(typeof value), 'invalid_amount');
  const n = Number(value);
  assert(Number.isFinite(n) && n >= 0 && n <= 1000000, 'invalid_amount');
  return rounded(n);
};
const words = (value, required = false) => {
  assert(typeof (value ?? '') === 'string' && (value ?? '').length <= 1600, 'invalid_text');
  const text = (value ?? '').trim();
  assert(!required || text.length, 'required_text');
  return text;
};
const find = (items, id) => {
  const item = items.find(entry => entry.id === id);
  assert(item, 'record_missing', 404);
  return item;
};
const condition = value => {
  assert(['fresh', 'rotten', 'mixed', 'uncertain'].includes(value), 'invalid_condition');
  return value;
};
const units = (value, unit) => {
  const result = amount(value);
  assert(unit !== 'piece' || Number.isInteger(result), 'whole_pieces_required');
  return result;
};

const actions = {
  receive(state, input, entry) {
    const product = find(state.products, input.product);
    const unit = input.unit;
    assert(['kg', 'piece'].includes(unit), 'invalid_unit');
    const received = units(input.received, unit);
    const quantity = units(input.accepted, unit);
    const held = units(input.held, unit);
    const rejected = units(input.rejected, unit);
    assert(received > 0 && rounded(quantity + held + rejected) === received, 'unbalanced_delivery');
    const supplier = words(input.supplier, true);
    const supplierKey = supplier.toLowerCase();
    if (!state.suppliers.some(record => record.id === supplierKey)) state.suppliers.push({ id: supplierKey, name: supplier });
    const batch = { ...entry, product: product.id, unit, received, quantity, accepted: quantity, held,
      rejected, supplier, cost: amount(input.cost, false), price: amount(input.price, false),
      source: 'receiving', decision: condition(input.condition), note: words(input.note),
      photo: input.photo || null };
    state.batches.push(batch);
    state.inspections.push({ ...entry, batch: batch.id, condition: batch.decision, note: batch.note,
      photo: batch.photo });
    return batch;
  },
  checkout(state, input, entry) {
    assert(Array.isArray(input.lines) && input.lines.length > 0 && input.lines.length <= 50, 'invalid_cart');
    const used = new Set();
    const lines = input.lines.map(line => {
      const batch = find(state.batches, line.batch);
      assert(!used.has(batch.id), 'duplicate_cart_batch');
      used.add(batch.id);
      const quantity = units(line.quantity, batch.unit);
      const price = amount(line.price ?? batch.price);
      assert(quantity > 0 && quantity <= batch.quantity, 'insufficient_stock', 409);
      batch.quantity = rounded(batch.quantity - quantity);
      return { id: randomUUID(), batch: batch.id, product: batch.product, unit: batch.unit, quantity, price,
        cost: batch.cost, total: money(price * quantity), returns: [] };
    });
    const sale = { ...entry, lines, language: input.language === 'ta' ? 'ta' : 'en',
      total: money(lines.reduce((sum, line) => sum + line.total, 0)) };
    state.sales.unshift(sale);
    return sale;
  },
  return(state, input, entry) {
    const sale = find(state.sales, input.sale);
    const line = find(sale.lines, input.line);
    const batch = find(state.batches, line.batch);
    const quantity = units(input.quantity, batch.unit);
    const returned = line.returns.reduce((sum, item) => sum + item.quantity, 0);
    assert(quantity > 0 && rounded(returned + quantity) <= line.quantity, 'return_exceeds_sale', 409);
    assert(['hold', 'waste'].includes(input.disposition), 'invalid_disposition');
    if (input.disposition === 'hold') batch.held = rounded(batch.held + quantity);
    const result = { ...entry, batch: batch.id, quantity, disposition: input.disposition,
      note: words(input.note, true), refund: money(quantity * line.price) };
    line.returns.push(result);
    return result;
  },
  reinspect(state, input, entry) {
    const batch = find(state.batches, input.batch);
    const release = units(input.release ?? 0, batch.unit);
    const hold = units(input.hold ?? 0, batch.unit);
    const decision = condition(input.condition);
    assert(release <= batch.held && hold <= batch.quantity, 'insufficient_stock', 409);
    assert(!release || decision === 'fresh', 'release_requires_fresh');
    batch.held = rounded(batch.held + hold - release);
    batch.quantity = rounded(batch.quantity + release - hold);
    batch.decision = decision;
    const inspection = { ...entry, batch: batch.id, condition: decision, release, hold,
      photo: input.photo || null, note: words(input.note, true) };
    state.inspections.unshift(inspection);
    return inspection;
  },
  waste(state, input, entry) {
    const batch = find(state.batches, input.batch);
    const quantity = units(input.quantity, batch.unit);
    const source = input.source;
    assert(['quantity', 'held'].includes(source), 'invalid_disposition');
    assert(quantity > 0 && quantity <= batch[source], 'insufficient_stock', 409);
    batch[source] = rounded(batch[source] - quantity);
    state.waste ??= [];
    const waste = { ...entry, batch: batch.id, product: batch.product, quantity, source, unit: batch.unit,
      cost: batch.cost, note: words(input.note, true) };
    state.waste.unshift(waste);
    return waste;
  },
  claim(state, input, entry) {
    const batch = find(state.batches, input.batch);
    assert(batch.supplier, 'supplier_required');
    const claim = { ...entry, batch: batch.id, supplier: batch.supplier, status: 'open',
      note: words(input.note, true), photo: input.photo || batch.photo, credit: null, replacement: null };
    state.claims.unshift(claim);
    return claim;
  },
  resolve(state, input, entry) {
    const claim = find(state.claims, input.claim);
    const batch = find(state.batches, claim.batch);
    assert(claim.status === 'open', 'claim_already_resolved', 409);
    assert(['credited', 'replaced', 'declined'].includes(input.outcome), 'invalid_disposition');
    const credit = input.outcome === 'credited' ? amount(input.credit) : null;
    const replacement = input.outcome === 'replaced' ? units(input.replacement, batch.unit) : null;
    assert(input.outcome === 'declined' || credit > 0 || replacement > 0, 'invalid_amount');
    Object.assign(claim, { status: input.outcome, credit, replacement, resolved: entry.created,
      resolutionNote: words(input.note, true) });
    return claim;
  },
  feedback(state, input, entry) {
    const reviewed = condition(input.condition);
    assert(input.photo, 'photo_required');
    state.feedback ??= [];
    const feedback = { ...entry, product: find(state.products, input.product).id, condition: reviewed,
      photo: input.photo, note: words(input.note), status: 'pending' };
    state.feedback.unshift(feedback);
    return feedback;
  },
  reviewFeedback(state, input, entry) {
    const feedback = find(state.feedback ?? [], input.feedback);
    assert(feedback.by !== entry.by, 'independent_review_required', 409);
    assert(feedback.status === 'pending' && ['approved', 'declined'].includes(input.outcome), 'invalid_disposition');
    Object.assign(feedback, { status: input.outcome, reviewedBy: entry.by, reviewedAt: entry.created,
      reviewNote: words(input.note, true) });
    return feedback;
  },
};

export async function perform(action, input, actor) {
  assert(Object.hasOwn(actions, action), 'action_missing', 404);
  assert(input && input.confirmed === true, 'confirmation_required', 409);
  assert(typeof input.requestId === 'string' && /^[a-f0-9-]{36}$/i.test(input.requestId), 'invalid_request_id');
  return shop(state => {
    const existing = state.activity.find(event => event.requestId === input.requestId && event.by === actor);
    if (existing) {
      assert(existing.action === action, 'request_conflict', 409);
      return existing.result;
    }
    const entry = { id: randomUUID(), by: actor, created: new Date().toISOString() };
    const result = actions[action](state, input, entry);
    // Snapshot the response so subsequent changes cannot affect retry results.
    state.activity.unshift({ ...entry, action, requestId: input.requestId, result: structuredClone(result) });
    return result;
  });
}

export function reports(state, now = new Date()) {
  const time = now.valueOf();
  const review = state.batches.flatMap(batch => {
    const inspection = state.inspections.filter(item => item.batch === batch.id)
      .reduce((last, item) => item.created > last ? item.created : last, batch.created);
    const age = Math.floor((time - Date.parse(batch.created)) / 86400000);
    const daysSinceInspection = Math.floor((time - Date.parse(inspection)) / 86400000);
    const soldRecently = state.sales.some(sale => time - Date.parse(sale.created) < 3 * 86400000 &&
      sale.lines.some(line => line.batch === batch.id));
    const reasons = [
      ...(batch.held > 0 ? ['held_stock'] : []),
      ...(batch.quantity > 0 && daysSinceInspection >= 3 ? ['age_review'] : []),
      ...(batch.quantity > 0 && age >= 3 && !soldRecently ? ['slow_moving'] : []),
    ];
    return reasons.length ? [{ id: batch.id, age, reasons }] : [];
  });
  const supplier = state.suppliers.map(item => {
    const batches = state.batches.filter(batch => batch.supplier.toLowerCase() === item.id);
    const claims = state.claims.filter(claim => claim.supplier.toLowerCase() === item.id);
    const deliveries = batches.map(batch => batch.received ? (batch.accepted ?? batch.quantity) / batch.received : 0);
    return { ...item, deliveries: batches.length,
      meanAcceptance: deliveries.length ? deliveries.reduce((total, value) => total + value, 0) / deliveries.length : null,
      openClaims: claims.filter(claim => claim.status === 'open').length,
      credits: money(claims.reduce((total, claim) => total + (claim.credit ?? 0), 0)) };
  });
  const lines = state.sales.flatMap(sale => sale.lines);
  let revenue = 0, knownCosts = 0, knownRevenue = 0, missingCosts = 0;
  for (const line of lines) {
    const net = line.total - line.returns.reduce((total, item) => total + item.refund, 0);
    const returned = line.returns.reduce((total, item) => total + item.quantity, 0);
    revenue += net;
    if (line.cost === null) {
      if (line.quantity > returned) missingCosts++;
    } else {
      knownCosts += (line.quantity - returned) * line.cost;
      knownRevenue += net;
    }
  }
  const returnsWaste = lines.flatMap(line => line.returns.filter(item => item.disposition === 'waste')
    .map(item => ({ ...item, product: line.product, unit: line.unit, cost: line.cost })));
  const waste = [...(state.waste ?? []), ...returnsWaste];
  const purchase = state.products.flatMap(product => ['kg', 'piece'].flatMap(unit => {
    const recent = state.sales.filter(sale => time - Date.parse(sale.created) < 7 * 86400000)
      .flatMap(sale => sale.lines.filter(line => line.product === product.id && line.unit === unit));
    if (!recent.length) return [];
    const demand = recent.reduce((total, line) => total + line.quantity -
      line.returns.reduce((returned, item) => returned + item.quantity, 0), 0);
    const onHand = state.batches.filter(batch => batch.product === product.id && batch.unit === unit)
      .reduce((total, batch) => total + batch.quantity, 0);
    const target = Math.max(0, demand / 7 * 3 - onHand);
    return target > 0 ? [{ product: product.id, unit, demand: rounded(demand), onHand: rounded(onHand),
      suggested: unit === 'piece' ? Math.ceil(target) : rounded(target) }] : [];
  }));
  return { review, supplier, revenue: money(revenue), knownCosts: money(knownCosts), grossMargin: money(knownRevenue - knownCosts),
    missingCosts, waste, wasteCost: money(waste.reduce((sum, item) => sum + (item.cost ?? 0) * item.quantity, 0)),
    wasteMissingCosts: waste.filter(item => item.cost === null).length, purchase };
}
