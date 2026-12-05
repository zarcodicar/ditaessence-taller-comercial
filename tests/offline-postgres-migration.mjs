import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import postgres from 'postgres';

const base = process.env.TECH_OFFLINE_TEST_URL || '';
const database = process.env.TECH_OFFLINE_TEST_DB || '';
const provisionKey = process.env.TECH_OFFLINE_TEST_PROVISION_KEY;
const fixturePath = process.env.TECH_OFFLINE_MIGRATION_FIXTURE;
const [stage] = process.argv.slice(2);
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base) || !/^postgres:\/\/[^/]+@127\.0\.0\.1:\d+\/tech_offline_migration_qa$/.test(database) ||
    !provisionKey || !fixturePath || !['baseline', 'migration'].includes(stage)) {
  throw new Error('Usa una base migratoria aislada, URL local y archivo de datos ficticios. Ejecuta con baseline o migration.');
}

const sql = postgres(database);
const owner = {}, worker = {};
const password = 'Fixture-Migration-Tech-2026';

async function auth(scope, body, expected = 200) {
  const response = await fetch(base + '/api/auth', {
    method: body ? 'POST' : 'GET',
    headers: { ...(scope.cookie ? { Cookie: scope.cookie } : {}), 'Content-Type': 'application/json',
      ...(body?.action === 'provision-business' ? { Authorization: 'Bearer ' + provisionKey } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (response.headers.has('set-cookie')) scope.cookie = response.headers.get('set-cookie').split(';')[0];
  const result = await response.json();
  assert.equal(response.status, expected, `${body?.action || 'GET'}: ${result.error || ''}`);
  return result;
}

const login = (scope, username, businessCode) => auth(scope, { action: 'login', businessCode, username, password });
const open = amount => auth(owner, { action: 'open-cash', openingAmount: amount }, 201).then(result => result.shift);
const close = (shift, countedAmount) => auth(owner, { action: 'close-cash', shiftId: shift.id, countedAmount, observation: 'Comprobación aislada de migración.' });
const rows = (table, business) => sql`SELECT * FROM ${sql(table)} WHERE business_id=${business}`;
const terminalTableExists = async () => (await sql`SELECT to_regclass('pos_offline_terminals') IS NOT NULL AS present`)[0].present;

function previousSale(actor, shift, product, offline, price) {
  const clientId = randomUUID();
  const createdAt = new Date().toISOString();
  return { clientId, shiftId: Number(shift.id), offline, sale: {
    clientId, createdAt, date: createdAt.slice(0, 10), actorUserId: Number(actor.id),
    payment: 'Efectivo', paymentBreakdown: { Efectivo: price }, total: price,
    items: [{ id: product.id, name: product.name, qty: 1, price, originalPrice: product.price, valuationRef: product.valuationRef }],
  } };
}

async function saveProduct(product) {
  const { businessState } = await auth(owner);
  await auth(owner, { action: 'save-business-state', baseUpdatedAt: businessState.updatedAt, categories: businessState.categories,
    products: [product], receiptSettings: businessState.receiptSettings });
}

try {
  if (stage === 'baseline') {
    const code = 'MIGRATION-' + randomUUID().slice(0, 8);
    await auth({}, { action: 'provision-business', businessCode: code, businessName: 'Laboratorio migratorio',
      ownerName: 'Propietaria ficticia', ownerEmail: 'migracion@example.test', username: 'owner', password }, 201);
    const { user } = await login(owner, 'owner', code);
    await auth(owner, { action: 'create-worker', name: 'Trabajadora ficticia', username: 'trabajadora', password, permissions: ['Punto de venta'] }, 201);
    const { user: cashier } = await login(worker, 'trabajadora', code);
    assert.equal(await terminalTableExists(), false, 'la preparación requiere ejecutar la versión anterior');
    const product = { id: 5332, name: 'Artículo histórico de prueba', sku: '0005332', barcode: '0005332', cost: 1300, price: 5000, stock: 7, min: 1, category: 'Laboratorio' };
    await saveProduct(product);
    const first = await open(20000);
    const regular = previousSale(cashier, first, product, false, 5000);
    await auth(worker, { action: 'sync-sales', sales: [regular] });
    await close(first, 25000);
    const historicalShift = (await rows('pos_cash_shifts', user.businessId)).find(row => String(row.id) === String(first.id));
    const historicalSale = (await rows('pos_synced_sales', user.businessId)).find(row => row.client_id === regular.clientId);
    const live = await open(15000);
    const { businessState } = await auth(worker);
    const original = businessState.products[0];
    assert.match(original.valuationRef, /^ditapos-device:v1:/);
    const verified = previousSale(cashier, live, original, true, 4600);
    const needsReview = previousSale(cashier, live, { ...original, valuationRef: undefined }, true, 4500);
    const current = (await auth(owner)).businessState.products[0];
    await saveProduct({ ...current, cost: 2900 });
    await writeFile(fixturePath, JSON.stringify({ code, live, historicalShift, historicalSale, verified, needsReview }), { encoding: 'utf8', flag: 'wx' });
    console.log('Preparados cierre, venta histórica, turnos y dos operaciones de cola anteriores a la migración.');
  } else {
    const { code, live, historicalShift, historicalSale, verified, needsReview } = JSON.parse(await readFile(fixturePath, 'utf8'));
    const { user } = await login(owner, 'owner', code);
    await login(worker, 'trabajadora', code);
    assert.equal(await terminalTableExists(), true, 'el candidato debe ejecutar el esquema nuevo sobre PostgreSQL anterior');
    await auth(worker, { action: 'sync-sales', sales: [needsReview] }, 409);
    await Promise.all([auth(worker, { action: 'sync-sales', sales: [verified] }), auth(worker, { action: 'sync-sales', sales: [verified] })]);
    const saved = await rows('pos_synced_sales', user.businessId);
    assert.equal(saved.filter(row => row.client_id === needsReview.clientId).length, 0);
    assert.equal(saved.filter(row => row.client_id === verified.clientId).length, 1);
    const applied = JSON.parse(saved.find(row => row.client_id === verified.clientId).payload);
    assert.equal(applied.total, 4600);
    assert.equal(applied.items[0].originalPrice, 5000);
    assert.equal(applied.items[0].discount, 400);
    assert.equal(applied.items[0].cost, 1300);
    assert.equal(applied.createdAt, verified.sale.createdAt);
    assert.equal((await auth(owner)).businessState.products[0].stock, 5);
    await close(live, 19600);
    const complete = await rows('pos_cash_shifts', user.businessId);
    const originalClosure = complete.find(row => String(row.id) === String(historicalShift.id));
    assert.deepEqual(Object.fromEntries(Object.keys(historicalShift).map(key => [key, originalClosure[key]])), historicalShift);
    assert.deepEqual(saved.find(row => row.client_id === historicalSale.client_id), historicalSale);
    const secondClosure = complete.find(row => String(row.id) === String(live.id));
    assert.equal(secondClosure.expected_amount, 19600);
    assert.equal(secondClosure.sales_count, 1);
    console.log('Migración PostgreSQL desde 84eff88 comprobada: venta histórica y cierre intactos, legado verificable aplicado una sola vez, legado sin prueba bloqueado.');
  }
} finally {
  await sql.end();
}
