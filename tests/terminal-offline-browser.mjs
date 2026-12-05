import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import postgres from 'postgres';

const base = process.env.TECH_OFFLINE_TEST_URL || '';
const database = process.env.TECH_OFFLINE_TEST_DB || '';
const provisionKey = process.env.TECH_OFFLINE_TEST_PROVISION_KEY;
const playwright = process.env.TECH_OFFLINE_TEST_PLAYWRIGHT;
const chrome = process.env.TECH_OFFLINE_TEST_CHROME;
const artifacts = process.env.TECH_OFFLINE_ARTIFACT_DIR;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base) || !/^postgres:\/\/[^/]+@127\.0\.0\.1:\d+\/tech_offline_audit$/.test(database) || !provisionKey || !playwright || !chrome) {
  throw new Error('Configura exclusivamente el servidor, PostgreSQL y navegador aislados de Tech.');
}
const { chromium } = createRequire(import.meta.url)(playwright);
const sql = postgres(database);
const owner = {};
const password = 'Fixture-Chrome-SinConexion-2026';
const code = 'CHROME-' + randomUUID().slice(0, 8).toUpperCase();
const otherCode = 'CHROME-OTRO-' + randomUUID().slice(0, 8).toUpperCase();
const fixture = { id: 8472, name: 'Adaptador de laboratorio Chrome', sku: '0008472', barcode: '0008472', price: 4200, cost: 1100, stock: 7, min: 1, category: 'Accesorios' };

async function call(scope, body, expected = 200) {
  const response = await fetch(base + '/api/auth', {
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
  assert.equal(response.status, expected, `${body?.action || 'GET'}: ${data.error || ''}`);
  return data;
}

const provision = businessCode => call({}, {
  action: 'provision-business', businessCode, businessName: 'Taller de laboratorio Chrome', ownerName: 'Propietaria ficticia',
  ownerEmail: 'lab-chrome@example.test', username: 'owner', password,
}, 201);

async function saveProduct(product) {
  const { businessState: previous } = await call(owner);
  return call(owner, { action: 'save-business-state', baseUpdatedAt: previous.updatedAt, products: [product],
    categories: previous.categories, receiptSettings: previous.receiptSettings });
}

const upstream = new URL(base);
let dropNextSale = false;
let blocked = false;
const transit = createServer(async (incoming, outgoing) => {
  if (blocked) { incoming.socket.destroy(); return; }
  const chunks = [];
  for await (const chunk of incoming) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const drop = dropNextSale && incoming.method === 'POST' && incoming.url === '/api/auth' && JSON.parse(body.toString()).action === 'sync-sales';
  if (drop) dropNextSale = false;
  const remote = request({ hostname: upstream.hostname, port: upstream.port, path: incoming.url, method: incoming.method, headers: incoming.headers }, response => {
    if (drop) {
      response.once('end', () => { blocked = true; incoming.socket.destroy(); });
      response.resume();
    } else {
      outgoing.writeHead(response.statusCode, response.headers);
      response.pipe(outgoing);
    }
  });
  remote.on('error', () => incoming.socket.destroy());
  remote.end(body);
});
await new Promise(resolve => transit.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + transit.address().port;
const baseProfile = await mkdtemp(join(tmpdir(), 'tech-offline-browser-'));
let browser;
let peerBrowser;

async function openBrowser() {
  browser = await chromium.launchPersistentContext(baseProfile, {
    executablePath: chrome, headless: true, locale: 'es-CO', timezoneId: 'America/Bogota',
    viewport: { width: 1440, height: 1000 },
  });
  return browser.pages()[0] || await browser.newPage();
}

async function enter(page, username) {
  await page.goto(origin + '/?business=' + code);
  await page.getByPlaceholder('Escribe tu usuario').click();
  await page.getByPlaceholder('Escribe tu usuario').fill(username);
  await page.getByPlaceholder('Escribe tu contraseña').click();
  await page.getByPlaceholder('Escribe tu contraseña').fill(password);
  await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click();
  await page.getByRole('heading', { name: fixture.name, exact: true }).waitFor();
}

async function terminalRows(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('ditapos-tech-offline');
    open.onsuccess = () => {
      const store = open.result;
      const request = store.transaction('terminals').objectStore('terminals').getAll();
      request.onsuccess = () => {
        store.close();
        resolve(request.result.map(({ grant, lastSequence, frozen, sales }) => ({ grant, lastSequence, frozen, sales })));
      };
      request.onerror = () => reject(request.error);
    };
    open.onerror = () => reject(open.error);
  }));
}

const count = async (businessId, clientId) => (await sql`SELECT COUNT(*)::int AS count FROM pos_synced_sales WHERE business_id=${businessId} AND client_id=${clientId}`)[0].count;
async function capture(page, name) {
  if (!artifacts) return;
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({ path: join(artifacts, name + '.png') });
}

async function scan(page) {
  const search = page.getByRole('textbox', { name: 'Buscar producto por nombre o código' });
  await search.fill(fixture.barcode);
  await search.press('Enter');
}

try {
  await provision(code);
  await provision(otherCode);
  const { user: ownerUser } = await call(owner, { action: 'login', businessCode: code, username: 'owner', password });
  const { worker } = await call(owner, { action: 'create-worker', name: 'Cajera de Chrome', username: 'cajera', password, permissions: ['Punto de venta'] }, 201);
  await call(owner, { action: 'create-worker', name: 'Auxiliar de Chrome', username: 'auxiliar', password, permissions: ['Punto de venta'] }, 201);
  await saveProduct(fixture);
  const { shift } = await call(owner, { action: 'open-cash', openingAmount: 10000 }, 201);

  let page = await openBrowser();
  await enter(page, 'cajera');
  await page.waitForFunction(code => {
    const snapshot = JSON.parse(localStorage.getItem('cellhouse-offline-snapshot-v2:' + code) || 'null');
    return navigator.serviceWorker.controller && snapshot?.products?.length === 1;
  }, code);
  const cache = await page.evaluate(async code => ({
    snapshot: JSON.parse(localStorage.getItem('cellhouse-offline-snapshot-v2:' + code)),
    urls: (await Promise.all((await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(entry => entry.url)))).flat(),
  }), code);
  assert.equal(cache.snapshot.products[0].cost, undefined);
  assert.equal(cache.snapshot.cashShift.opening_amount, undefined);
  assert(cache.urls.some(url => url.includes('/_next/static/')));
  assert(!cache.urls.some(url => url.includes('/api/')));

  await scan(page);
  dropNextSale = true;
  const syncRequest = page.waitForRequest(req => req.method() === 'POST' && req.postDataJSON()?.action === 'sync-sales');
  await page.locator('.pos-charge').click();
  const onlineSale = (await syncRequest).postDataJSON().sales[0];
  await page.getByText(/No llegó la confirmación del cobro/).waitFor();
  assert.equal(await count(ownerUser.businessId, onlineSale.clientId), 1);
  await page.reload();
  await page.getByRole('heading', { name: fixture.name, exact: true }).waitFor();
  const operationKey = 'cellhouse-offline-sales-v3:' + ownerUser.businessId + ':' + worker.id + ':entry:' + onlineSale.clientId;
  assert.equal(await page.evaluate(key => Boolean(localStorage.getItem(key)), operationKey), true);
  blocked = false;
  await page.waitForFunction(key => !localStorage.getItem(key), operationKey);
  assert.equal(await count(ownerUser.businessId, onlineSale.clientId), 1);

  const authRequest = page.waitForResponse(res => res.request().method() === 'POST' && res.request().postDataJSON()?.action === 'offline-terminal-authorize' && res.ok());
  await page.getByRole('button', { name: /Preparar ventas sin conexión/i }).click();
  await authRequest;
  await page.getByText('Terminal autorizada para registrar ventas de mercancía sin conexión en este turno.').waitFor();
  const [authorized] = await terminalRows(page);
  assert.equal(Number(authorized.grant.shiftId), Number(shift.id));
  assert.equal(authorized.grant.products[0].cost, undefined);

  peerBrowser = await chromium.launchPersistentContext(join(baseProfile, 'peer'), {
    executablePath: chrome, headless: true, locale: 'es-CO', timezoneId: 'America/Bogota',
    viewport: { width: 800, height: 1024 },
  });
  const peerPage = peerBrowser.pages()[0] || await peerBrowser.newPage();
  await enter(peerPage, 'auxiliar');
  await peerPage.getByText('Stock: 6', { exact: true }).waitFor();
  assert.equal(await peerPage.getByRole('button', { name: 'Órdenes de servicio', exact: true }).count(), 0);

  await browser.setOffline(true);
  await page.locator('.sync-status').getByText('Sin conexión', { exact: true }).waitFor();
  await scan(page);
  await page.locator('.pos-charge').click();
  await page.waitForFunction(() => document.querySelector('.sync-status small')?.textContent?.trim() === '1');
  const [disconnected] = await terminalRows(page);
  const [pending] = disconnected.sales;
  assert(pending);
  assert.equal(pending.sale.total, 4200);
  assert.equal(pending.sale.items[0].cost, undefined);
  assert.equal(pending.sale.actorUserId, Number(worker.id));
  assert.equal(await count(ownerUser.businessId, pending.clientId), 0);
  if (artifacts) {
    await capture(page, 'tech-pos-offline-desktop');
    await page.setViewportSize({ width: 800, height: 1024 });
    await capture(page, 'tech-pos-offline-tablet');
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, 'tech-pos-offline-mobile');
  }
  await browser.close();

  await saveProduct({ ...fixture, price: 7900, cost: 2700, stock: 6 });
  page = await openBrowser();
  await browser.setOffline(true);
  await page.goto(origin + '/?business=' + code);
  await page.getByRole('heading', { name: fixture.name, exact: true }).waitFor();
  assert.deepEqual((await terminalRows(page))[0].sales, [pending]);
  await page.goto(origin + '/?business=' + otherCode);
  await page.getByText('Conéctate con el servidor para iniciar sesión.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('heading', { name: fixture.name, exact: true }).count(), 0);
  await page.goto(origin + '/?business=' + code);
  await page.getByRole('heading', { name: fixture.name, exact: true }).waitFor();

  await browser.setOffline(false);
  await page.waitForFunction(() => !document.querySelector('.sync-status small'));
  assert.equal((await terminalRows(page))[0].sales.length, 0);
  assert.equal(await count(ownerUser.businessId, pending.clientId), 1);
  const [{ payload }] = await sql`SELECT payload FROM pos_synced_sales WHERE business_id=${ownerUser.businessId} AND client_id=${pending.clientId}`;
  const saved = JSON.parse(payload);
  assert.equal(saved.total, 4200);
  assert.equal(saved.items[0].cost, 1100);
  assert.equal(saved.createdAt, pending.sale.createdAt);
  assert.equal(saved.terminalId, authorized.grant.terminalId);
  assert.equal((await call(owner)).businessState.products[0].stock, 5);
  await peerPage.reload();
  await peerPage.getByText('Stock: 5', { exact: true }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: fixture.name, exact: true }).waitFor();
  assert.equal(await count(ownerUser.businessId, pending.clientId), 1);

  await call(owner, { action: 'close-cash', shiftId: shift.id, countedAmount: 18400, observation: 'Conciliación verificada en Chrome.' }, 409);
  await page.waitForFunction(() => document.querySelector('.cash-status')?.textContent?.includes('En conciliación'));
  await page.waitForFunction(async () => {
    const pending = document.querySelector('.tech-offline-status')?.textContent || '';
    return /Terminal en conciliación/i.test(pending);
  });
  for (let attempt = 0; attempt < 20; attempt++) {
    const [terminal] = await sql`SELECT drained_at FROM pos_offline_terminals WHERE business_id=${ownerUser.businessId} AND shift_id=${shift.id}`;
    if (terminal.drained_at) break;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  await call(owner, { action: 'close-cash', shiftId: shift.id, countedAmount: 18400, observation: 'Conciliación verificada en Chrome.' });
  const [closedShift] = await sql`SELECT * FROM pos_cash_shifts WHERE business_id=${ownerUser.businessId} AND id=${shift.id}`;
  assert.equal(closedShift.counted_amount, 18400);
  assert.equal(closedShift.expected_amount, 18400);

  const preexisting = { ...pending, clientId: randomUUID(), terminalId: undefined, terminalSecret: undefined, catalogVersion: undefined, sequence: undefined, occurredAt: undefined };
  preexisting.sale = { ...pending.sale, clientId: preexisting.clientId };
  const v2Key = 'cellhouse-offline-sales-v2:' + code + ':' + ownerUser.businessId + ':' + worker.id;
  await page.evaluate(({ key, sale }) => localStorage.setItem(key, JSON.stringify([sale])), { key: v2Key, sale: preexisting });
  await page.reload();
  await page.getByText('Error de sincronización', { exact: true }).first().waitFor();
  assert.equal(await count(ownerUser.businessId, preexisting.clientId), 0);
  const [afterLegacy] = await sql`SELECT * FROM pos_cash_shifts WHERE business_id=${ownerUser.businessId} AND id=${shift.id}`;
  assert.deepEqual(afterLegacy, closedShift);
  await call(owner, { action: 'revoke-worker-sessions', workerId: worker.id });
  await page.reload();
  await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).waitFor();
  const [retained] = await page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]'), v2Key);
  assert.equal(retained.clientId, preexisting.clientId);
  assert.equal(await page.evaluate(code => JSON.parse(localStorage.getItem('cellhouse-offline-snapshot-v2:' + code) || 'null'), code), null);
  console.log('Chrome e IndexedDB comprobaron venta offline, reinicio, conciliación, aislamiento, revocación y recuperación sin duplicados.');
} finally {
  await browser?.close();
  await peerBrowser?.close();
  transit.closeAllConnections();
  await new Promise(resolve => transit.close(resolve));
  await sql.end();
}
