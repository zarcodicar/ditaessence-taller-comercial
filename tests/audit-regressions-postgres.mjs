import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';

const origin = process.env.TECH_OFFLINE_TEST_URL || '';
const connection = process.env.TECH_OFFLINE_TEST_DB || '';
const provisionKey = process.env.TECH_OFFLINE_TEST_PROVISION_KEY;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) ||
    !/^postgres:\/\/[^/]+@127\.0\.0\.1:\d+\/tech_offline_audit$/.test(connection) || !provisionKey) {
  throw Error('Se requiere el laboratorio PostgreSQL aislado de Tech.');
}
const sql = postgres(connection);
const id = randomUUID().slice(0,8).toUpperCase();
const code = 'AUDITORIA-' + id;
const password = 'Clave-Auditoria-Ficticia-2026';
const owner = {}, other = {}, observer = {};
const headerIp = '127.33.' + parseInt(id.slice(0,2),16) + '.' + parseInt(id.slice(2,4),16);

async function call(scope, {action,query = '',body = {},status = 200,raw} = {}) {
  const response = await fetch(origin + '/api/auth' + query, {
    method: action || raw ? 'POST' : 'GET',
    headers: {
      'Content-Type':'application/json', 'X-Forwarded-For':headerIp, Cookie:scope.cookie || '',
      ...(action === 'provision-business' ? { Authorization:'Bearer '+provisionKey } : {}),
    },
    ...(raw ? {body:raw} : action ? {body:JSON.stringify({action,...body})} : {}),
  });
  if(response.headers.has('set-cookie')) scope.cookie=response.headers.get('set-cookie').split(';')[0];
  const data = await response.json();
  assert.equal(response.status, status, action || query);
  return data;
}
const provision = async (scope, businessCode) => {
  await call(scope, {action:'provision-business',status:201,body:{businessCode,businessName:'Taller ficticio',ownerName:'Propietaria de prueba',username:'owner',ownerEmail:'audit@example.test',password}});
  return (await call(scope,{action:'login',body:{businessCode,username:'owner',password}})).user;
};

try {
  await call({}, {raw:'[',status:400});
  const user = await provision(owner,code);
  await provision(other,code+'-B');
  for(let n=0;n<16;n++) await call(owner,{action:'login',body:{businessCode:code,username:'owner',password}});
  const attemptScope = {};
  for (let n=0;n<15;n++) await call(attemptScope, {action:'login',status:401,body:{businessCode:code,username:'owner',password:'ficticia'}});
  await call(attemptScope,{action:'login',status:429,body:{businessCode:code,username:'owner',password}});

  const reference = 'V-00150';
  const businessId = user.businessId;
  const sale = { number:reference,clientId:'audit-original',items:[{id:505,name:'Repuesto ficticio',qty:2,price:4000}] };
  const obsolete = new Date(Date.now()-10*86400000).toISOString();
  const current = new Date().toISOString();
  await sql`UPDATE pos_business_state SET sales=${JSON.stringify([sale])},updated_at=${current} WHERE business_id=${businessId}`;
  await sql`INSERT INTO pos_returns(business_id,return_type,source_type,source_id,source_number,amount,payment_method,reason,items,actor_name,created_at)
    VALUES (${businessId},'sale_return','sale',${sale.clientId},${reference},4000,'Tarjeta','Retorno físico auditado',${JSON.stringify([{id:505,qty:1,unitIds:[12]}])},'Persona ficticia',${obsolete})`;
  await sql`INSERT INTO pos_returns(business_id,return_type,source_type,source_id,source_number,amount,payment_method,reason,items,actor_name,created_at)
    SELECT ${businessId},'sale_return','sale','irrelevante-'||n,'V-no-es-esta-venta',1,'Tarjeta','Retorno de otro comprobante','[]','Persona ficticia',${current}
    FROM generate_series(1,302) n`;
  const context = '?resource=sale-return-context&number='+reference;
  const dashboard = await call(owner,{query:'?resource=returns-dashboard'});
  assert.equal(dashboard.returns.length,300);
  assert(!dashboard.returns.some(row=>row.source_number===reference));
  const selected = await call(owner,{query:context});
  assert.deepEqual(selected,{refunded:4000,quantities:{505:1},unitIds:['12']});
  await call(other,{query:context,status:404});
  await call(observer,{query:context,status:403});

  const workspace = await call(owner);
  assert.match(workspace.workspaceVersion,/^[0-9a-f]{64}$/);
  assert.equal(workspace.businessState.sales.length,1);
  const known = '?knownState='+workspace.workspaceVersion;
  assert.equal((await call(owner,{query:known})).businessState,null);
  const foreign = await call(other,{query:known});
  assert.notEqual(foreign.workspaceVersion,workspace.workspaceVersion);
  assert.equal(foreign.businessState.sales.length,0);
  await sql`UPDATE pos_business_state SET updated_at=${new Date(Date.now()+1000).toISOString()} WHERE business_id=${businessId}`;
  assert.equal((await call(owner,{query:known})).businessState.sales.length,1);
  console.log('Auditoría PostgreSQL: acceso compartido, límite de intentos fallidos, devolución anterior al límite, aislamiento y sincronización ligera.');
} finally { await sql.end(); }
