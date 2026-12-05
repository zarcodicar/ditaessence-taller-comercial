import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import postgres from 'postgres';

const base=process.env.TECH_OFFLINE_TEST_URL || '';
const database=process.env.TECH_OFFLINE_TEST_DB || '';
const provisionKey=process.env.TECH_OFFLINE_TEST_PROVISION_KEY;
const playwright=process.env.TECH_OFFLINE_TEST_PLAYWRIGHT;
const chrome=process.env.TECH_OFFLINE_TEST_CHROME;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base) || !/^postgres:\/\/[^/]+@127\.0\.0\.1:\d+\/tech_offline_audit$/.test(database) || !provisionKey || !playwright || !chrome) {
  throw Error('Configura exclusivamente el servidor, PostgreSQL y navegador aislados de Tech.');
}
const {chromium}=createRequire(import.meta.url)(playwright);
const sql=postgres(database);
const owner={cookie:''}, worker={cookie:''}, other={cookie:''}, peer={cookie:''};
const password='Fixture-SinConexion-2026';
const businessCode='OFFLINE-'+randomUUID().slice(0,8).toUpperCase();
const secondCode='OFFLINE-OTRO-'+randomUUID().slice(0,8).toUpperCase();
const cookies=scope=>scope.cookie ? {'Cookie':scope.cookie} : {};
async function call(scope,body,status,path='/api/auth') {
  const response=await fetch(base+path,{
    method:body?'POST':'GET',
    headers:{...cookies(scope),'Content-Type':'application/json',...(body?.action==='provision-business'?{Authorization:'Bearer '+provisionKey}:{})},
    ...(body?{body:JSON.stringify(body)}:{})
  });
  if(response.headers.has('set-cookie'))scope.cookie=response.headers.get('set-cookie').split(';')[0];
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data));
  return data;
}
const provision=code=>call({}, {action:'provision-business',businessCode:code,businessName:'Taller de pruebas',ownerName:'Propietaria ficticia',ownerEmail:'tech@example.test',username:'owner',password},201);
const login=(scope,username,businessCode)=>call(scope,{action:'login',businessCode,username,password},200);
const read=scope=>call(scope,null,200);
const save=(snapshot,products,settings=snapshot.businessState.receiptSettings)=>call(owner,{action:'save-business-state',baseUpdatedAt:snapshot.businessState.updatedAt,products,categories:[],receiptSettings:settings},200);
const queueKey=user=>`cellhouse-offline-sales-v2:${businessCode}:${user.businessId}:${user.id}`;
const operationPrefix=user=>`cellhouse-offline-sales-v3:${user.businessId}:${user.id}:entry:`;
const getShift=async (businessId,id)=>(await sql`SELECT * FROM pos_cash_shifts WHERE business_id=${businessId} AND id=${id}`)[0];
function entry(user,shift,product,{id=randomUUID(),qty=1,price=product.price,offline=true}={}) {
  const total=Number(price)*qty;
  const createdAt=new Date().toISOString();
  return {clientId:id,shiftId:Number(shift.id),offline,sale:{clientId:id,actorUserId:Number(user.id),actorName:user.name,createdAt,date:createdAt.slice(0,10),payment:'Efectivo',paymentBreakdown:{Efectivo:total},total,items:[{id:product.id,name:product.name,qty,price,originalPrice:product.price,valuationRef:product.valuationRef}]}};
}
function submit(scope,sale,status=200) { return call(scope,{action:'sync-sales',sales:[sale]},status); }

// Network fault injection only. All successful traffic uses the real app and database.
let disconnect=false;
let dropNextSale=false;
const api=new URL(base);
const proxy=createServer((incoming,outgoing)=>{
  if(disconnect){incoming.socket.destroy();return;}
  const send=request({hostname:api.hostname,port:api.port,path:incoming.url,method:incoming.method,headers:incoming.headers},upstream=>{
    if (dropNextSale && incoming.method==='POST' && incoming.url==='/api/auth') {
      dropNextSale=false;
      upstream.resume();
      upstream.once('end',()=>{disconnect=true;incoming.socket.destroy();});
      return;
    }
    outgoing.writeHead(upstream.statusCode,upstream.headers);
    upstream.pipe(outgoing);
  });
  send.on('error',()=>incoming.socket.destroy());
  incoming.pipe(send);
});
await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
const front=`http://127.0.0.1:${proxy.address().port}`;
const profile=await mkdtemp(join(tmpdir(),'dita-tech-offline-chrome-'));
let context;
async function openBrowser() {
  context=await chromium.launchPersistentContext(profile,{executablePath:chrome,headless:true,locale:'es-CO',timezoneId:'America/Bogota'});
  return context.pages()[0] || await context.newPage();
}
async function enter(page,username,code=businessCode) {
  await page.goto(`${front}/?business=${code}`);
  await page.getByPlaceholder('Escribe tu usuario').click();
  await page.getByPlaceholder('Escribe tu usuario').fill(username);
  await page.getByPlaceholder('Escribe tu contraseña').click();
  await page.getByPlaceholder('Escribe tu contraseña').fill(password);
  await page.getByRole('button',{name:'Iniciar sesión',exact:true}).click();
  await page.locator('.app-header h1').waitFor();
}
const saleCount=async (businessId,clientId)=>(await sql`SELECT COUNT(*)::int AS count FROM pos_synced_sales WHERE business_id=${businessId} AND client_id=${clientId}`)[0].count;

try {
  await provision(businessCode);
  const {user:ownerUser}=await login(owner,'owner',businessCode);
  const {worker:workerRecord}=await call(owner,{action:'create-worker',name:'Vendedora de prueba',username:'vendedora',password,permissions:['Punto de venta']},201);
  await call(owner,{action:'create-worker',name:'Vendedor de prueba',username:'vendedor',password,permissions:['Punto de venta']},201);
  const {user:workerUser}=await login(worker,'vendedora',businessCode);
  const {user:peerUser}=await login(peer,'vendedor',businessCode);
  await provision(secondCode);
  const {user:otherUser}=await login(other,'owner',secondCode);
  const initial={id:7891,name:'Repuesto de demostración offline',sku:'0007941',barcode:'0007941',price:2600,cost:700,stock:12,min:1,category:'Sin categoría'};
  await save(await read(owner),[initial]);
  const {shift}=await call(owner,{action:'open-cash',openingAmount:10000},201);
  const workerState=await read(worker);
  const product=workerState.businessState.products[0];
  assert.equal(product.cost,undefined);
  assert.match(product.valuationRef,/^ditapos-device:v1:/);
  assert.equal(workerState.cashShift.opening_amount,undefined);
  const legacy=entry(workerUser,shift,product,{price:2400});

  let page=await openBrowser();
  await enter(page,'vendedora');
  await page.waitForFunction(code=>{
    const snapshot=JSON.parse(localStorage.getItem('cellhouse-offline-snapshot-v2:'+code) || 'null');
    return navigator.serviceWorker.controller && snapshot?.products?.length===1;
  },businessCode);
  const initialCache=await page.evaluate(async code=>({
    snapshot:JSON.parse(localStorage.getItem('cellhouse-offline-snapshot-v2:'+code)),
    cached:(await Promise.all((await caches.keys()).map(async key=>(await (await caches.open(key)).keys()).map(entry=>entry.url)))).flat()
  }),businessCode);
  assert.equal(initialCache.snapshot.products[0].cost,undefined);
  assert.equal(initialCache.snapshot.cashShift.opening_amount,undefined);
  assert.deepEqual(initialCache.snapshot.account.permissions,['Punto de venta']);
  assert(initialCache.cached.some(url=>url.includes('/_next/static/')));
  assert(!initialCache.cached.some(url=>url.includes('/api/')));
  await page.evaluate(({key,operation})=>localStorage.setItem(key,JSON.stringify([operation])),{key:queueKey(workerUser),operation:legacy});
  await save(await read(owner),[{...initial,cost:900}]);
  await context.setOffline(true);
  await page.getByText('Sin conexión',{exact:true}).first().waitFor();
  await context.close();

  page=await openBrowser();
  await context.setOffline(true);
  await page.goto(`${front}/?business=${businessCode}`);
  await page.getByRole('heading',{name:initial.name,exact:true}).waitFor();
  await page.getByRole('textbox',{name:'Buscar producto por nombre o código'}).fill(initial.barcode);
  await page.getByRole('textbox',{name:'Buscar producto por nombre o código'}).press('Enter');
  await page.getByRole('button',{name:/Cobrar/}).first().waitFor();
  assert.equal(await page.getByRole('button',{name:/Cobrar/}).first().isDisabled(),true);
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).length,queueKey(workerUser)),1);
  assert.equal(await saleCount(ownerUser.businessId,legacy.clientId),0);
  await page.goto(`${front}/?business=${secondCode}`);
  await page.getByText('Conéctate con el servidor para iniciar sesión.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:initial.name,exact:true}).count(),0);
  await page.goto(`${front}/?business=${businessCode}`);
  await page.getByRole('heading',{name:initial.name,exact:true}).waitFor();
  await context.setOffline(false);
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key) || '[]').length===0,queueKey(workerUser));
  await page.getByText('En línea',{exact:true}).first().waitFor();
  assert.equal(await saleCount(ownerUser.businessId,legacy.clientId),1);
  const recorded=(await read(owner)).businessState.sales.find(sale=>sale.clientId===legacy.clientId);
  assert.equal(recorded.createdAt,legacy.sale.createdAt);
  assert.equal(recorded.total,2400);
  assert.equal(recorded.items[0].discount,200);
  assert.equal(recorded.items[0].cost,700);
  assert.equal((await read(owner)).businessState.products[0].stock,11);
  assert.equal(Number((await getShift(ownerUser.businessId,shift.id)).cash_sales),2400);
  await Promise.all([submit(worker,legacy),submit(worker,legacy)]);
  assert.equal(await saleCount(ownerUser.businessId,legacy.clientId),1);
  await submit(peer,{...legacy,sale:{...legacy.sale,actorUserId:Number(peerUser.id)}},409);

  // Persist an online operation whose response was lost after committing in PostgreSQL.
  await page.getByRole('textbox',{name:'Buscar producto por nombre o código'}).fill(initial.barcode);
  const button=page.locator('.pos-charge');
  if(await button.isDisabled()) await page.getByRole('textbox',{name:'Buscar producto por nombre o código'}).press('Enter');
  dropNextSale=true;
  const requested=page.waitForRequest(req=>req.method()==='POST' && req.postDataJSON()?.action==='sync-sales');
  await button.click();
  const sent=(await requested).postDataJSON().sales[0];
  await page.getByText(/No llegó la confirmación del cobro/).waitFor();
  assert.equal(await saleCount(ownerUser.businessId,sent.clientId),1);
  assert.equal(await page.evaluate(()=>navigator.onLine),true);
  await page.reload();
  await page.getByRole('heading',{name:initial.name,exact:true}).waitFor();
  assert.equal(await page.evaluate(prefix=>Object.keys(localStorage).filter(item=>item.startsWith(prefix)).length,operationPrefix(workerUser)),1);
  disconnect=false;
  await page.waitForFunction(prefix=>!Object.keys(localStorage).some(item=>item.startsWith(prefix)),operationPrefix(workerUser));
  assert.equal(await saleCount(ownerUser.businessId,sent.clientId),1);

  await submit(other,{...legacy,sale:{...legacy.sale,actorUserId:Number(otherUser.id)}},409);
  assert.equal(await saleCount(otherUser.businessId,legacy.clientId),0);
  const current=(await read(worker)).businessState.products[0];
  await submit(worker,entry(workerUser,shift,current,{qty:current.stock+1}),409);
  await save(await read(owner),[{...current,cost:900,price:2900}]);
  await call(owner,{action:'adjust-inventory',productId:current.id,quantity:1-current.stock,reason:'Conteo en pruebas de concurrencia',requestId:randomUUID()},200);
  await submit(worker,entry(workerUser,shift,current),409);
  const recent=(await read(worker)).businessState.products[0];
  const bids=[entry(workerUser,shift,recent,{offline:false}),entry(peerUser,shift,recent,{offline:false})];
  const outcomes=await Promise.all([worker,peer].map(async (scope,index)=>(await fetch(base+'/api/auth',{method:'POST',headers:{...cookies(scope),'Content-Type':'application/json'},body:JSON.stringify({action:'sync-sales',sales:[bids[index]]})})).status));
  assert.deepEqual(outcomes.sort((a,b)=>a-b),[200,409]);
  assert.equal((await read(owner)).businessState.products[0].stock,0);
  await call(owner,{action:'close-cash',shiftId:shift.id,countedAmount:17900,observation:'Cierre aislado para validar persistencia.'},200);
  const closed=await getShift(ownerUser.businessId,shift.id);
  await submit(worker,legacy);
  const rejected=entry(workerUser,shift,recent);
  await submit(worker,rejected,409);
  assert.deepEqual(await getShift(ownerUser.businessId,shift.id),closed);

  await page.evaluate(({key,operation})=>localStorage.setItem(key,JSON.stringify([operation])),{key:queueKey(workerUser),operation:rejected});
  await page.reload();
  await page.getByText('Error de sincronización',{exact:true}).first().waitFor();
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).length,queueKey(workerUser)),1);
  await call(owner,{action:'delete-worker',workerId:workerRecord.id},200);
  await submit(worker,rejected,403);
  await page.reload();
  await page.getByRole('button',{name:'Iniciar sesión',exact:true}).waitFor();
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).length,queueKey(workerUser)),1);
  assert.equal(await page.evaluate(code=>JSON.parse(localStorage.getItem('cellhouse-offline-snapshot-v2:'+code) || 'null'),businessCode),null);
  assert.deepEqual(await getShift(ownerUser.businessId,shift.id),closed);
  console.log('TECH_OFFLINE_POSTGRES_CHROME_OK');
} finally {
  await context?.close();
  proxy.closeAllConnections();
  await new Promise(resolve=>proxy.close(resolve));
  await sql.end();
}
