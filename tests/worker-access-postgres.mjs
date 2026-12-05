import assert from 'node:assert/strict';
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';

const base=process.env.TECH_WORKER_TEST_URL || '';
const database=process.env.TECH_WORKER_TEST_DB || '';
const provisionKey=process.env.TECH_WORKER_TEST_PROVISION_KEY;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base) || !/^postgres:\/\/[^/]+@127\.0\.0\.1:\d+\/tech_(?:offline|worker)_audit$/.test(database) || !provisionKey) throw new Error('Se requiere una instancia aislada de Tech y PostgreSQL.');

const sql=postgres(database);
const id=randomUUID().slice(0,8).toUpperCase();
const [ipA,ipB]=randomBytes(2);
const fixtures={code:`TEAM-${id}`,otherCode:`OTHER-${id}`,password:'Clave-Ficticia-Acceso-2026'};
const owner={agent:'Chrome/131 Windows'}, other={}, receiver={agent:'Chrome/131 Android'}, peer={agent:'Firefox/143 Linux'}, technician={}, delivery={};
const version='permisos-operativos-v3', services='Órdenes de servicio';

async function call(scope,body,status,path='/api/auth') {
  const headers={'Content-Type':'application/json','X-Forwarded-For':`127.12.${ipA}.${ipB}`};
  if (scope.cookie) headers.Cookie=scope.cookie;
  if (scope.agent) headers['User-Agent']=scope.agent;
  if (body?.action==='provision-business') headers.Authorization=`Bearer ${provisionKey}`;
  const response=await fetch(base+path,{headers,method:body?'POST':'GET',...(body?{body:JSON.stringify(body)}:{})});
  const cookie=response.headers.get('set-cookie');
  if (cookie) scope.cookie=cookie.split(';')[0];
  const result=await response.json();
  assert.equal(response.status,status,`${body?.action || path}: ${JSON.stringify(result)}`);
  return result;
}

const read=(scope,resource,status=200)=>call(scope,null,status,`/api/auth?resource=${resource}`);
const provision=businessCode=>call({}, {action:'provision-business',businessCode,businessName:'Taller aislado',ownerName:'Propietaria ficticia',ownerEmail:'taller@example.test',username:'propietaria',password:fixtures.password},201);
const login=(scope,username,businessCode=fixtures.code,status=200)=>call(scope,{action:'login',username,businessCode,password:fixtures.password},status);
const register=(scope,username,permissions=[])=>call(scope,{action:'create-worker',name:username,username,password:fixtures.password,role:'owner',permissions:[version,...permissions]},201);

try {
  await provision(fixtures.code);
  await provision(fixtures.otherCode);
  const {user:ownerUser}=await login(owner,'propietaria');
  await login(other,'propietaria',fixtures.otherCode);
  const {worker:intakeUser}=await register(owner,'recepcion',[services,'Crear órdenes de servicio']);
  assert.equal(intakeUser.role,'worker');
  await register(other,'recepcion');
  await login({},'recepcion','',400);
  await register(owner,'tecnico',[services,'Procesar reparaciones','Gestionar repuestos de inventario']);
  await register(owner,'entrega',[services,'Entregar equipos']);
  await call(owner,{action:'create-worker',name:'Permiso sin dependencia',username:'sin-padre',password:fixtures.password,permissions:[version,services,'Finalizar reparaciones']},400);
  await Promise.all([login(receiver,'recepcion'),login(peer,'recepcion'),login(technician,'tecnico'),login(delivery,'entrega')]);
  assert.notEqual(receiver.cookie,peer.cookie);
  const access=await read(owner,'admin-access');
  assert.ok(access.sessions.some(session=>session.device_label==='Chrome · Android'));
  assert.ok(access.sessions.some(session=>session.device_label==='Firefox · Linux'));
  assert.ok(access.sessions.every(session=>!session.id && /^[a-f0-9]{64}$/.test(session.reference)));
  await read(receiver,'admin-access',403);
  await read(receiver,'backup',403);
  await read(receiver,'technician-ledger',403);
  await read(receiver,'employee-payroll',403);
  await call(receiver,null,403,'/api/auth?view=notifications');
  await call(receiver,{action:'update-worker',workerId:intakeUser.id,name:'Escalada',username:'recepcion',permissions:[version,'Punto de venta']},403);
  await call(receiver,{action:'revoke-worker-sessions',workerId:intakeUser.id},403);
  await call(owner,{action:'update-worker',workerId:ownerUser.id,name:'Propietaria 2',username:'propietaria',permissions:[version]},404);
  await call(owner,{action:'delete-worker',workerId:ownerUser.id},404);
  await call(other,{action:'delete-worker',workerId:intakeUser.id},404);

  const {employee}=await call(owner,{action:'create-employee',name:'Técnico ficticio',isTechnician:true},201);
  const {employee:outside}=await call(other,{action:'create-employee',name:'Técnico de otro negocio',isTechnician:true},201);
  await call(owner,{action:'link-worker',workerId:intakeUser.id,employeeId:outside.id},404);
  await call(owner,{action:'link-worker',workerId:intakeUser.id,employeeId:employee.id},200);
  await call(owner,{action:'open-cash',openingAmount:250000},201);
  const state=(await call(owner,null,200)).businessState;
  await call(owner,{action:'save-business-state',baseUpdatedAt:state.updatedAt,products:[{id:71,name:'Pantalla ficticia',price:55000,cost:20000,stock:4,usage:'both'}],categories:[],receiptSettings:state.receiptSettings},200);
  const intake={action:'create-service-order',customerName:'Cliente de ejemplo',customerPhone:'0000000001',customerDocument:'123',deviceBrand:'Marca',deviceModel:'Modelo',reportedIssue:'Pantalla rota',devicePassword:'CLAVE-FICTICIA-NO-EXPOSICION'};
  await call(receiver,{...intake,estimatedTotal:125000},403);
  await call(receiver,{...intake,initialPayment:10000},403);
  await call(receiver,{...intake,partsCost:500},403);
  const [{order:first},{order:second}]=await Promise.all([
    call(receiver,{...intake,clientId:randomUUID()},201),
    call(peer,{...intake,clientId:randomUUID()},201),
  ]);
  assert.notEqual(first.id,second.id);
  assert.notEqual(first.order_number,second.order_number);
  assert.deepEqual((await read(other,'service-orders')).orders,[]);
  await read(receiver,`service-device-key&orderId=${first.id}`,403);
  await read(other,`service-device-key&orderId=${first.id}`,404);
  const [stored]=await sql`SELECT device_password FROM pos_service_orders WHERE business_id=${ownerUser.businessId} AND id=${first.id}`;
  assert.match(stored.device_password,/^ditapos-device:v1:/);
  const output=JSON.stringify(await read(receiver,'service-orders'));
  assert.doesNotMatch(output,/CLAVE-FICTICIA|device_password|commission_base|commission_amount|parts_cost/);
  const techList=JSON.stringify(await read(receiver,'service-technicians'));
  assert.doesNotMatch(techList,/commission_percent|Técnico de otro negocio/);

  const process={action:'process-service-order',orderId:first.id,technicianUserId:employee.id,diagnosis:'Pantalla defectuosa'};
  await call(technician,{...process,technicianUserId:outside.id},400);
  await call(receiver,process,403);
  await call(technician,{...process,markReady:true},403);
  await call(technician,{...process,finalTotal:1},403);
  await call(technician,{...process,parts:[{amount:30000}]},403);
  await call(technician,process,200);
  const stockPart={action:'service-inventory-part',orderId:first.id,productId:'71',quantity:1,requestId:randomUUID()};
  await call(receiver,stockPart,403);
  await call(technician,stockPart,200);
  await call(technician,stockPart,200);
  const [stock]=await sql`SELECT products FROM pos_business_state WHERE business_id=${ownerUser.businessId}`;
  assert.equal(JSON.parse(stock.products)[0].stock,3);
  await call(owner,{...process,finalTotal:125000,markReady:true},200);
  await call(receiver,{action:'add-service-payment',orderId:first.id,amount:125000,paymentMethod:'Transferencia',requestId:randomUUID()},403);
  const handover={action:'update-service-status',orderId:first.id,status:'Entregado',deliveryRecipient:'Cliente ficticio',paymentMethod:'Transferencia'};
  await call(receiver,handover,403);
  await call(delivery,handover,403);
  await call(delivery,{...handover,status:'En diagnóstico'},403);
  const payment={action:'add-service-payment',orderId:first.id,amount:125000,paymentMethod:'Transferencia',requestId:randomUUID()};
  await call(owner,payment,200);
  await call(owner,payment,200);
  await call(delivery,handover,200);
  await call(delivery,handover,200);
  const [completed]=await sql`SELECT status,commission_status,commission_amount,parts_cost FROM pos_service_orders WHERE id=${first.id} AND business_id=${ownerUser.businessId}`;
  assert.equal(completed.status,'Entregado');
  assert.equal(completed.commission_status,'pending');
  assert.equal(Number(completed.parts_cost),20000);
  assert.equal(Number(completed.commission_amount),31500);
  const [counts]=await sql`SELECT COUNT(*)::int AS count FROM pos_service_payments WHERE business_id=${ownerUser.businessId} AND order_id=${first.id}`;
  assert.equal(counts.count,1);
  await call(receiver,{action:'create-service-refund',orderId:first.id,amount:1000,reason:'Garantía',paymentMethod:'Transferencia',requestId:randomUUID()},403);
  await call(technician,{action:'pay-technician-commission',orderId:first.id},403);
  await call(technician,{action:'create-technician-settlement',technicianId:employee.id,orderIds:[first.id]},403);

  await call(owner,{action:'update-worker',workerId:intakeUser.id,name:'Recepción',username:'recepcion',permissions:[version,services]},200);
  await read(receiver,'service-orders',403);
  await read(peer,'service-orders',403);
  await login(receiver,'recepcion');
  await read(receiver,'service-orders');
  await call(receiver,{...intake,clientId:randomUUID()},403);
  await call(owner,{action:'delete-employee',employeeId:employee.id},200);
  await read(receiver,'service-orders',403);
  await login(receiver,'recepcion',fixtures.code,401);
  await call(owner,{action:'reactivate-worker',workerId:intakeUser.id},404);
  await call(owner,{action:'reactivate-employee',employeeId:employee.id},200);
  await call(owner,{action:'reactivate-worker',workerId:intakeUser.id},200);
  await login(receiver,'recepcion');
  const nowAccess=await read(owner,'admin-access');
  const targetSession=nowAccess.sessions.find(session=>session.username==='recepcion');
  assert.ok(targetSession);
  await call(other,{action:'revoke-session',reference:targetSession.reference},404);
  await call(owner,{action:'revoke-session',reference:targetSession.reference},200);
  await read(receiver,'service-orders',403);
  const audit=await read(owner,'admin-access');
  assert.ok(audit.activity.every(item=>String(item.actor_id)===String(ownerUser.id)));
  for (const event of ['create-worker','link-worker','update-worker-access','disable-worker','reactivate-worker','revoke-session']) assert.ok(audit.activity.some(item=>item.action===event),event);
  const backup=JSON.stringify(await read(owner,'backup'));
  assert.doesNotMatch(backup,/CLAVE-FICTICIA|device_password|password_hash/);
  const ownerPeer={};
  await login(ownerPeer,'propietaria');
  const nextPassword='Cambio-Ficticio-Del-Dueño-2026';
  await call(technician,{action:'change-owner-password',currentPassword:fixtures.password,newPassword:nextPassword,confirmPassword:nextPassword},403);
  await call(owner,{action:'change-owner-password',currentPassword:fixtures.password,newPassword:nextPassword,confirmPassword:nextPassword},200);
  await read(owner,'admin-access');
  await read(ownerPeer,'admin-access',403);
  await login(ownerPeer,'propietaria',fixtures.code,401);
  const recoveryCode='482651', salt=randomUUID();
  const codeHash=`${salt}:${pbkdf2Sync(recoveryCode,salt,100000,32,'sha256').toString('hex')}`;
  const stamp=new Date();
  await sql`INSERT INTO pos_password_reset_tokens (business_id,user_id,code_hash,expires_at,created_at)
    VALUES (${ownerUser.businessId},${ownerUser.id},${codeHash},${new Date(+stamp+60000).toISOString()},${stamp.toISOString()})`;
  const recover={action:'confirm-recovery',businessCode:fixtures.code,code:recoveryCode,password:'Recuperacion-Ficticia-Dueno-2026'};
  const concurrent=await Promise.all([1,2].map(()=>fetch(base+'/api/auth',{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':`127.12.${ipA}.${ipB}`},body:JSON.stringify(recover)})));
  assert.deepEqual(concurrent.map(result=>result.status).sort(),[200,400]);
  await read(owner,'admin-access',403);
  await call(owner,{action:'login',username:'propietaria',businessCode:fixtures.code,password:recover.password},200);
  assert.ok((await read(owner,'admin-access')).activity.some(item=>item.action==='account-password-recovery'));
  console.log('Tech: sesiones simultáneas, revocación, permisos de órdenes, repuestos, pagos, comisiones y garantías, aislamiento de negocios, auditoría y ausencia de credenciales comprobados en PostgreSQL.');
} finally {
  await sql.end();
}
