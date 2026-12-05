import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';

const base = process.env.TECH_OFFLINE_TEST_URL || '';
const database = process.env.TECH_OFFLINE_TEST_DB || '';
const provisionKey = process.env.TECH_OFFLINE_TEST_PROVISION_KEY;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base) || !/^postgres:\/\/[^/]+@127\.0\.0\.1:\d+\/tech_offline_audit$/.test(database) || !provisionKey) {
  throw new Error('Configura exclusivamente el servidor y PostgreSQL aislados de Tech.');
}

const sql = postgres(database);
const owner = {}, cashier = {}, peer = {}, foreign = {};
const password = 'Fixture-SinConexion-2026';
const businessCode = 'TECH-QA-' + randomUUID().slice(0, 8);
const foreignCode = 'TECH-QA-EXTERNO-' + randomUUID().slice(0, 8);
const product = { id: 8791, name: 'Cable de laboratorio', sku: '0008791', barcode: '0008791', price: 2600, cost: 700, stock: 14, min: 1, category: 'Accesorios' };

async function call(scope, body, expected, resource = '') {
  const response = await fetch(base + '/api/auth' + resource, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(scope.cookie ? { Cookie: scope.cookie } : {}),
      ...(body?.action === 'provision-business' ? { Authorization: 'Bearer ' + provisionKey } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (response.headers.has('set-cookie')) scope.cookie = response.headers.get('set-cookie').split(';')[0];
  const data = await response.json();
  const allowed = Array.isArray(expected) ? expected : [expected];
  assert(allowed.includes(response.status), `${body?.action || resource || 'auth'}: HTTP ${response.status}, ${data.error || data.code || ''}`);
  return { status: response.status, data };
}

const auth = (scope, action, body, expected = 200) => call(scope, { action, ...body }, expected).then(result => result.data);
const read = scope => call(scope, null, 200).then(result => result.data);
const provision = businessCode => auth({}, 'provision-business', {
  businessCode, businessName: 'Taller ficticio', ownerName: 'Propietaria de prueba',
  ownerEmail: 'taller-qa@example.test', username: 'owner', password,
}, 201);
const login = (scope, username, businessCode) => auth(scope, 'login', { businessCode, username, password });
const close = (scope, shiftId, countedAmount, expected = 200) => auth(scope, 'close-cash', {
  shiftId, countedAmount, observation: 'Prueba aislada de conciliación de terminales',
}, expected);
const saveProduct = async changes => {
  const current = (await read(owner)).businessState;
  const previous = current.products.find(item => item.id === product.id) || product;
  return auth(owner, 'save-business-state', {
    baseUpdatedAt: current.updatedAt,
    products: [{ ...previous, ...changes }],
    categories: current.categories,
    receiptSettings: current.receiptSettings,
  });
};
const stock = async () => (await read(owner)).businessState.products.find(item => item.id === product.id).stock;
const shiftRecord = async (businessId, shiftId) => (await sql`SELECT * FROM pos_cash_shifts WHERE business_id=${businessId} AND id=${shiftId}`)[0];
const saleRecord = async (businessId, clientId) => (await sql`SELECT payload FROM pos_synced_sales WHERE business_id=${businessId} AND client_id=${clientId}`).map(row => JSON.parse(row.payload));
const submit = (scope, entry, expected = 200) => auth(scope, 'sync-sales', { sales: [entry] }, expected);
const terminal = label => ({ terminalId: randomUUID(), terminalSecret: randomBytes(32).toString('hex'), label });
const authorize = async (scope, credential, shiftId) => {
  const result = await auth(scope, 'offline-terminal-authorize', { ...credential, shiftId, lastSequence: 0 });
  assert.equal(result.terminalId, credential.terminalId);
  assert(!JSON.stringify(result).includes(credential.terminalSecret), 'no devolver el secreto de la terminal');
  assert(result.catalogVersion);
  const grantedProduct = result.products.find(item => item.id === product.id);
  assert.equal(grantedProduct.cost, undefined, 'el catálogo offline de cajero no debe exponer costos');
  return result;
};
const drain = (scope, credential, shiftId, lastSequence, expected = 200) => auth(scope, 'offline-terminal-drain', {
  terminalId: credential.terminalId, terminalSecret: credential.terminalSecret, shiftId, lastSequence,
}, expected);

function makeSale(user, credential, grant, sequence, options = {}) {
  const sold = grant.products.find(item => item.id === product.id);
  const id = randomUUID();
  const at = new Date().toISOString();
  const qty = options.qty || 1;
  const charged = options.price ?? sold.price;
  const method = options.method || 'Efectivo';
  const total = charged * qty;
  return {
    clientId: id, shiftId: Number(grant.shiftId), offline: true, catalogVersion: grant.catalogVersion,
    terminalId: credential.terminalId, terminalSecret: credential.terminalSecret, sequence, occurredAt: at,
    sale: {
      clientId: id, actorUserId: Number(user.id), actorName: user.name, createdAt: at, date: at.slice(0, 10),
      payment: method, paymentBreakdown: { [method]: total }, total,
      ...(method === 'Efectivo' ? {} : { paymentVerification: options.verification || 'manual' }),
      items: [{ id: sold.id, name: sold.name, qty, price: charged, originalPrice: sold.price, discount: sold.price - charged, valuationRef: sold.valuationRef }],
    },
  };
}

try {
  await provision(businessCode);
  const { user: ownerUser } = await login(owner, 'owner', businessCode);
  const businessId = ownerUser.businessId;
  const { worker } = await auth(owner, 'create-worker', {
    name: 'Cajera de laboratorio', username: 'cajera', password, permissions: ['Punto de venta'],
  }, 201);
  await auth(owner, 'create-worker', {
    name: 'Cajero suplente', username: 'suplente', password, permissions: ['Punto de venta'],
  }, 201);
  const { user: cashierUser } = await login(cashier, 'cajera', businessCode);
  const { user: peerUser } = await login(peer, 'suplente', businessCode);
  await provision(foreignCode);
  const { user: foreignOwner } = await login(foreign, 'owner', foreignCode);

  await saveProduct({});
  const { shift: firstShift } = await auth(owner, 'open-cash', { openingAmount: 6000 }, 201);
  await close(owner, firstShift.id, 6000);
  const historical = await shiftRecord(businessId, firstShift.id);
  const { shift } = await auth(owner, 'open-cash', { openingAmount: 10000 }, 201);
  assert.equal((await read(cashier)).cashShift.opening_amount, undefined);
  assert.equal((await read(cashier)).businessState.products[0].cost, undefined);

  const first = terminal('Mostrador A');
  const second = terminal('Mostrador B');
  const grant = await authorize(cashier, first, shift.id);
  const latest = await authorize(peer, second, shift.id);
  const sequence = grant.firstSequence;
  const otherSequence = latest.firstSequence;
  assert.equal(Number(grant.shiftId), Number(shift.id));
  assert.equal(Number(latest.shiftId), Number(shift.id));
  const cash = makeSale(cashierUser, first, grant, sequence, { qty: 2, price: 2400 });
  const card = makeSale(peerUser, second, latest, otherSequence, { method: 'Tarjeta' });
  const transfer = makeSale(peerUser, second, latest, otherSequence + 1, { method: 'Transferencia' });

  await saveProduct({ price: 8200, cost: 2300 });
  const initialStock = await stock();
  assert.equal(initialStock, 14);
  await submit(foreign, { ...cash, sale: { ...cash.sale, actorUserId: Number(foreignOwner.id) } }, [403, 409]);
  assert.equal((await saleRecord(foreignOwner.businessId, cash.clientId)).length, 0);
  await submit(peer, { ...cash, sale: { ...cash.sale, actorUserId: Number(peerUser.id) } }, [403, 409]);
  await submit(cashier, { ...cash, terminalSecret: randomBytes(32).toString('hex') }, [403, 409]);
  assert.equal(await stock(), 14);
  assert.equal((await saleRecord(businessId, cash.clientId)).length, 0);

  const waiting = await close(owner, shift.id, 14800, 409);
  assert.equal(waiting.code, 'TERMINALS_PENDING');
  assert.equal(waiting.reconciliation.terminals.length, 2, 'ambas terminales necesitan confirmación explícita, incluso sin operaciones');
  assert(waiting.reconciliation.terminals.every(item => !item.reconciled && item.lastSeen));
  assert(!JSON.stringify(waiting.reconciliation).includes(first.terminalSecret));
  assert.equal((await shiftRecord(businessId, shift.id)).status, 'open');
  const online = { clientId: randomUUID(), shiftId: shift.id, offline: false, sale: { ...cash.sale } };
  await submit(cashier, online, 409);
  assert.equal((await saleRecord(businessId, online.clientId)).length, 0, 'una caja en conciliación bloquea nuevas ventas online');
  await drain(cashier, first, shift.id, sequence, [400, 409]);
  const browserReconnected = await Promise.all([submit(cashier, cash), submit(cashier, cash)]);
  assert.equal(browserReconnected.length, 2);
  await submit(peer, card);
  await submit(peer, transfer);
  assert.equal(await stock(), 10);
  const recorded = (await saleRecord(businessId, cash.clientId));
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].total, 4800);
  assert.equal(recorded[0].items[0].price, 2400);
  assert.equal(recorded[0].items[0].originalPrice, 2600);
  assert.equal(recorded[0].items[0].discount, 200);
  assert.equal(recorded[0].items[0].qty, 2);
  assert.equal(recorded[0].items[0].cost, 700);
  assert.equal(recorded[0].createdAt, cash.occurredAt);
  assert.equal((await saleRecord(businessId, card.clientId))[0].paymentVerification, 'manual');
  assert.equal((await saleRecord(businessId, transfer.clientId))[0].paymentVerification, 'manual');

  await drain(cashier, first, shift.id, sequence);
  const afterFirst = await close(owner, shift.id, 14800, 409);
  assert.equal(afterFirst.code, 'TERMINALS_PENDING');
  const late = makeSale(cashierUser, first, grant, sequence + 1);
  await submit(cashier, late, [403, 409]);
  assert.equal((await saleRecord(businessId, late.clientId)).length, 0);
  await drain(peer, second, shift.id, otherSequence + 1);
  await close(owner, shift.id, 14800);

  const closed = await shiftRecord(businessId, shift.id);
  assert.equal(closed.status, 'closed');
  assert.equal(closed.cash_sales, 4800);
  assert.equal(closed.card_sales, 2600);
  assert.equal(closed.transfer_sales, 2600);
  assert.equal(closed.counted_amount, 14800);
  assert.equal(closed.expected_amount, 14800);
  assert.equal(closed.sales_count, 3);
  assert.equal(closed.units_sold, 4);
  await submit(cashier, cash);
  await submit(cashier, late, [403, 409]);
  assert.deepEqual(await shiftRecord(businessId, shift.id), closed);
  assert.deepEqual(await shiftRecord(businessId, firstShift.id), historical);
  console.log('Terminales, conciliación y versiones originales comprobadas en PostgreSQL.');

  const { shift: postClose } = await auth(owner, 'open-cash', { openingAmount: 10000 }, 201);
  const nextGrant = await authorize(cashier, first, postClose.id);
  const revoked = makeSale(cashierUser, first, nextGrant, nextGrant.firstSequence);
  await auth(cashier, 'update-worker', { workerId: worker.id, name: worker.name, username: worker.username, permissions: ['Punto de venta'] }, 403);
  await auth(foreign, 'update-worker', { workerId: worker.id, name: worker.name, username: worker.username, permissions: ['Punto de venta'] }, 404);
  await auth(owner, 'update-worker', { workerId: worker.id, name: worker.name, username: worker.username, permissions: ['Inventario'] });
  await submit(cashier, revoked, [401, 403]);
  await auth(cashier, 'offline-terminal-review', { entry: revoked }, 403);
  await login(cashier, 'cajera', businessCode);
  await submit(cashier, revoked, 403);
  await auth(peer, 'offline-terminal-review', { entry: { ...revoked, sale: { ...revoked.sale, actorUserId: Number(peerUser.id) } } }, 403);
  await auth(foreign, 'offline-terminal-review', { entry: { ...revoked, sale: { ...revoked.sale, actorUserId: Number(foreignOwner.id) } } }, 404);
  const retainedReview = await Promise.all([auth(cashier, 'offline-terminal-review', { entry: revoked }), auth(cashier, 'offline-terminal-review', { entry: revoked })]);
  assert.deepEqual(retainedReview, [{ outcome: 'review', clientId: revoked.clientId }, { outcome: 'review', clientId: revoked.clientId }]);
  await auth(owner, 'cash-offline-conflict-reject', { shiftId: postClose.id, clientId: revoked.clientId,
    reason: 'La sesión de prueba había perdido el permiso de venta.', confirm: true });
  assert.deepEqual(await auth(cashier, 'offline-terminal-review', { entry: revoked }), { outcome: 'rejected', clientId: revoked.clientId });
  assert.equal(await stock(), 10);
  assert.equal((await saleRecord(businessId, revoked.clientId)).length, 0);
  assert.equal((await shiftRecord(businessId, postClose.id)).cash_sales, 0);
  const audit = await sql`SELECT actor_id::int AS "actorId", target_id::int AS "targetId" FROM pos_admin_activity WHERE business_id=${businessId} AND target_id=${worker.id} AND action='update-worker-access'`;
  assert.deepEqual(Array.from(audit), [{ actorId: Number(ownerUser.id), targetId: Number(worker.id) }]);
  assert.deepEqual(await shiftRecord(businessId, shift.id), closed);
  console.log('Revocación de permisos, auditoría y separación entre negocios comprobadas en PostgreSQL.');

  const nextPeer = await authorize(peer, second, postClose.id);
  const invalidSale = makeSale(peerUser, second, nextPeer, nextPeer.firstSequence, { method: 'Transferencia', verification: 'external' });
  await submit(peer, invalidSale, 400);
  const repeating = await submit(peer, invalidSale, 400);
  assert.equal(repeating.reviewPending, true);
  const rejection = {
    shiftId: postClose.id, clientId: invalidSale.clientId,
    reason: 'El abono de prueba no fue confirmado por el medio externo.', confirm: true,
  };
  await auth(peer, 'cash-offline-conflict-reject', rejection, 403);
  await auth(owner, 'cash-offline-conflict-reject', { ...rejection, reason: 'corto' }, 400);
  await Promise.all([auth(owner, 'cash-offline-conflict-reject', rejection), auth(owner, 'cash-offline-conflict-reject', rejection)]);
  assert.equal((await submit(peer, invalidSale)).rejected.clientId, invalidSale.clientId);
  assert.equal((await saleRecord(businessId, invalidSale.clientId)).length, 0);
  assert.equal(await stock(), 10);
  const eventCount = await sql`SELECT COUNT(*)::int AS count FROM pos_admin_activity WHERE business_id=${businessId} AND target_id=${postClose.id} AND action='reject-offline-sale'`;
  assert.equal(eventCount[0].count, 2);

  const altered = makeSale(peerUser, second, nextPeer, nextPeer.firstSequence + 1);
  const alteredPrice = { ...altered, sale: { ...altered.sale, total: 200, paymentBreakdown: { Efectivo: 200 },
    items: altered.sale.items.map(line => ({ ...line, price: 200, originalPrice: 200, discount: 0 })) } };
  await submit(peer, alteredPrice, 409);
  assert.equal((await saleRecord(businessId, altered.clientId)).length, 0);
  const otherVersion = { ...altered, sequence: nextPeer.firstSequence + 1, catalogVersion: randomUUID() };
  await submit(peer, otherVersion, 409);
  const parkedReason = 'La terminal de laboratorio está desconectada y debe resguardarse.';
  const park = { shiftId: postClose.id, reason: parkedReason, confirm: true };
  await close(owner, postClose.id, 10000, 409);
  await auth(peer, 'cash-reconciliation-park', park, 403);
  await auth(owner, 'cash-reconciliation-park', park);
  const parked = await shiftRecord(businessId, postClose.id);
  assert.equal(parked.status, 'parked');
  assert(parked.parked_at);
  assert.equal(parked.closed_at, null);
  assert.equal(parked.cash_sales + parked.card_sales + parked.transfer_sales, 0);
  const { shift: newShift } = await auth(owner, 'open-cash', { openingAmount: 5000 }, 201);
  await auth(owner, 'cash-offline-conflict-reject', { shiftId: postClose.id, clientId: altered.clientId,
    reason: 'El importe original del artículo estaba alterado.', confirm: true });
  await drain(cashier, first, postClose.id, nextGrant.firstSequence);
  await drain(peer, second, postClose.id, nextPeer.firstSequence + 1);
  await close(owner, postClose.id, 10000);
  assert.equal((await shiftRecord(businessId, postClose.id)).status, 'closed');
  assert.equal((await shiftRecord(businessId, newShift.id)).status, 'open');
  assert.deepEqual(await shiftRecord(businessId, shift.id), closed);
  assert.deepEqual(await shiftRecord(businessId, firstShift.id), historical);
  console.log('Conflictos, rechazo idempotente, medios externos y resguardo comprobados en PostgreSQL.');

  const peerAfterPark = await authorize(peer, second, newShift.id);
  const ownerTerminal = terminal('Mostrador propietario');
  const ownerGrant = await authorize(owner, ownerTerminal, newShift.id);
  const mixed = makeSale(peerUser, second, peerAfterPark, peerAfterPark.firstSequence, { method: 'Tarjeta' });
  mixed.sale.payment = 'Pago dividido';
  mixed.sale.paymentBreakdown = { Efectivo: 1200, Tarjeta: 7000 };
  await submit(peer, mixed);
  const afterMixed = await shiftRecord(businessId, newShift.id);
  assert.equal(afterMixed.cash_sales, 1200);
  assert.equal(afterMixed.card_sales, 7000);
  assert.equal(afterMixed.sales_count, 1);
  await auth(owner, 'adjust-inventory', { productId: product.id, quantity: -8, reason: 'Solo una existencia en pruebas de concurrencia', requestId: randomUUID() });
  const nextSale = makeSale(peerUser, second, peerAfterPark, peerAfterPark.firstSequence + 1);
  const competing = makeSale(ownerUser, ownerTerminal, ownerGrant, ownerGrant.firstSequence);
  const competingResults = await Promise.all([call(peer, { action: 'sync-sales', sales: [nextSale] }, [200, 409]),
    call(owner, { action: 'sync-sales', sales: [competing] }, [200, 409])]);
  assert.deepEqual(competingResults.map(item => item.status).sort(), [200, 409]);
  assert.equal(await stock(), 0);
  const ending = await shiftRecord(businessId, newShift.id);
  assert.equal(ending.sales_count, 2);
  assert.equal(ending.cash_sales, 9400);
  assert.equal(ending.card_sales, 7000);
  assert.equal((await saleRecord(businessId, nextSale.clientId)).length + (await saleRecord(businessId, competing.clientId)).length, 1);
  console.log('Inventario concurrente y conciliación de un medio mixto sin duplicar existencias ni ingresos.');
} finally {
  await sql.end();
}
