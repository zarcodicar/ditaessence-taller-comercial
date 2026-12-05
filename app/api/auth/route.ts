import { categoryDirectory, mutateCategory, key as categoryKey } from '../../category-preferences';
import { TECH_DEMO_CODE, TECH_DEMO_EMAIL, techDemoProducts, techDemoCategories, demoPhone } from '../../demo-catalog';
import { accessVersion, allowsOperation, editablePermissions, missingPermissionParent } from '../../operation-permissions';
import { createHash, randomInt } from 'node:crypto';
import { maySeeCost, publicFinancialFields } from '../../financial-visibility';
import { serviceDay, serviceDayOffset } from '../../service-time';
import {
  OfflineTerminalError, lockOfflineSale, recordOfflineSale, registerOfflineConflict, initializeOfflineTerminals,
  authorizeOfflineTerminal, offlineTerminalStatus, lockOfflineTurn, cashReconciliationStatus, startCashReconciliation,
  parkOfflineShift, rejectOfflineConflict, reviewOfflineTerminalSale,
} from '@/db/offline-terminals';
import { reportPeriods, readBusinessReport } from '@/db/business-report';
import { recordedRefund, refundBreakdown, refundMethods, remainingRefundMethods } from '../../refund-payments';
import { encryptDeviceKey, readDeviceKey } from '../../service-device-key';
import { prepareInventoryImport } from '../../inventory-import';
import { normalizeUnitIdentifiers, validUnitIdentifiers } from '../../inventory-units';
import { hasDescriptiveVoidReason } from '../../sale-void-reason';
import { cashCategories } from '../../cash-settings';
import { ensureLedger, readLedger, createSettlement, paySettlements, compensateSettlement } from '@/db/technician-ledger';
import { env } from '@/db/railway';
import { notificationEvent, notificationSettings, scanNotificationIncidents } from '@/db/notifications';
import { notificationPreferences } from '../../notification-preferences';
import { DEFAULT_RECEIPT_SETTINGS, receiptSettings } from '../../receipt-settings';

const SESSION = 'cellhouse_session';
const SETUP_TOKEN = process.env.SETUP_TOKEN?.trim() || '';
const PROVISIONING_KEY = process.env.PROVISIONING_KEY?.trim() || process.env.TALLER_PROVISION_KEY?.trim() || '';
const PLATFORM_URL = (process.env.PLATFORM_URL?.trim() || 'https://ditapos.com').replace(/\/$/, '');
// Solo se habilita en la instalación aislada que usamos como demostración.
// Las instalaciones de clientes no definen esta variable y conservan su acceso
// normal con usuario y contraseña.
const DEMO_MODE = process.env.DEMO_MODE === 'true';
// La demo publicada conserva un código anterior. Solo se admite ese registro reservado si su plan y propietario siguen siendo de demostración.
const demoBusinessIdentity = "b.status='active' AND b.plan='demo' AND (b.code=? OR (b.id=1 AND EXISTS (SELECT 1 FROM pos_users u WHERE u.business_id=b.id AND u.username='demostracion' AND u.role='owner')))";
const RESEND_API_KEY = process.env.RESEND_API_KEY?.trim() || '';
const EMAIL_FROM = process.env.EMAIL_FROM?.trim() || '';
const EMAIL_REPLY_TO = process.env.EMAIL_REPLY_TO?.trim() || '';
const servicePermission = 'Órdenes de servicio';
const returnsPermission = 'Devoluciones y ajustes';
const serviceStatuses = ['Recibido', 'En diagnóstico', 'Esperando respuesta del cliente', 'Esperando autorización del cliente', 'En reparación', 'Esperando repuesto', 'Reparado / listo para entregar', 'Entregado', 'Sin reparación', 'Cancelado'];
const responseSecurityHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' };
const json = (body: unknown, status = 200, headers: HeadersInit = {}) => { const combined = new Headers(responseSecurityHeaders); new Headers(headers).forEach((value, key) => combined.set(key, value)); return Response.json(body, { status, headers: combined }); };
const cop = (value: number) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(value);
const now = () => new Date().toISOString();
const requestBuckets = new Map<string, { count: number; resetAt: number }>();
const recoveryActions = new Map<string, [string, number, number]>([
  ['request-recovery', ['recovery-request', 8, 60 * 60 * 1000]],
  ['confirm-recovery', ['recovery-confirm', 12, 60 * 60 * 1000]],
  ['account-recovery-request', ['recovery-request', 8, 60 * 60 * 1000]],
  ['account-recovery-confirm', ['recovery-confirm', 12, 60 * 60 * 1000]],
  ['login', ['login', 15, 15 * 60 * 1000]],
]);
function publicActionKey(request: Request, name: string) {
  const ip = String(request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  return name + ':' + ip;
}
function limitPublicAction(request: Request, action: string) {
  const config = recoveryActions.get(action); if (!config) return null;
  const nowMs = Date.now();
  if (requestBuckets.size > 5_000) for (const [key, value] of requestBuckets) if (value.resetAt <= nowMs) requestBuckets.delete(key);
  const [name, max, windowMs] = config; const key = publicActionKey(request, name); const bucket = requestBuckets.get(key);
  if (!bucket || nowMs >= bucket.resetAt) { requestBuckets.set(key, { count: 1, resetAt: nowMs + windowMs }); return null; }
  bucket.count += 1; if (bucket.count <= max) return null;
  return json({ error: 'Demasiados intentos. Espera unos minutos e intenta nuevamente.' }, 429, { 'Retry-After': String(Math.max(1, Math.ceil((bucket.resetAt - nowMs) / 1000))) });
}
const productCode = (product: any) => {
  const code = String(product?.barcode || product?.sku || '').trim().toLocaleUpperCase('es');
  return code && code !== 'SIN-CÓDIGO' ? code : '';
};
const codeMembers = (products: any[]) => {
  const groups = new Map<string, Set<string>>();
  products.forEach(product => {
    const code = productCode(product);
    if (!code) return;
    const members = groups.get(code) || new Set<string>();
    members.add(String(product?.id));
    groups.set(code, members);
  });
  return groups;
};
const newlyIntroducedDuplicate = (savedProducts: any[], incomingProducts: any[]) => {
  const before = codeMembers(savedProducts);
  for (const [code, incomingMembers] of codeMembers(incomingProducts)) {
    if (incomingMembers.size < 2) continue;
    const previousMembers = before.get(code);
    const sameExistingGroup = previousMembers && incomingMembers.size === previousMembers.size && [...incomingMembers].every(id => previousMembers.has(id));
    if (!sameExistingGroup) return code;
  }
  return '';
};
const bytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));
const token = (length = 32) => Array.from(bytes(length), byte => byte.toString(16).padStart(2, '0')).join('');
const recoveryCode = () => String(100000 + Math.floor(Math.random() * 900000));
const provisionAuthorized = (request: Request) => {
  const supplied = String(request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!PROVISIONING_KEY || supplied.length !== PROVISIONING_KEY.length) return false;
  const expected = new TextEncoder().encode(PROVISIONING_KEY);
  const received = new TextEncoder().encode(supplied);
  if (expected.length !== received.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) difference |= expected[index] ^ received[index];
  return difference === 0;
};

async function hashPassword(password: string, salt = token(16)) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, key, 256);
  return `${salt}:${Array.from(new Uint8Array(bits), byte => byte.toString(16).padStart(2, '0')).join('')}`;
}
async function validPassword(password: string, saved: string) {
  const [salt] = saved.split(':');
  return (await hashPassword(password, salt)) === saved;
}
async function confirmPasswordRecovery(target: {id:number;business_id:number;user_id:number;code_hash:string}, password:string) {
  const passwordHash=await hashPassword(password);
  return env.DB.transaction(async db=>{
    const user=await db.prepare('SELECT id FROM pos_users WHERE id=? AND business_id=? AND disabled_at IS NULL FOR UPDATE').bind(target.user_id,target.business_id).first();
    if (!user) return false;
    const stamp=now();
    const accepted=await db.prepare('UPDATE pos_password_reset_tokens SET used_at=? WHERE id=? AND business_id=? AND user_id=? AND code_hash=? AND expires_at>? AND used_at IS NULL RETURNING id').bind(stamp,target.id,target.business_id,target.user_id,target.code_hash,stamp).first();
    if (!accepted) return false;
    await db.batch([
      db.prepare('UPDATE pos_users SET password_hash=? WHERE id=? AND business_id=?').bind(passwordHash,target.user_id,target.business_id),
      db.prepare('UPDATE pos_password_reset_tokens SET used_at=? WHERE business_id=? AND user_id=? AND used_at IS NULL').bind(stamp,target.business_id,target.user_id),
      db.prepare('DELETE FROM pos_sessions WHERE business_id=? AND user_id=?').bind(target.business_id,target.user_id),
      db.prepare('INSERT INTO pos_admin_activity (business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,?,?)').bind(target.business_id,target.user_id,target.user_id,'account-password-recovery',stamp),
    ]);
    return true;
  });
}
async function sendRecoveryEmail(to:string, username:string, businessCode:string, code:string) {
  if (!RESEND_API_KEY || !EMAIL_FROM) throw new Error('La recuperación por correo aún no está configurada.');
  const response = await fetch('https://api.resend.com/emails', { method:'POST', headers:{ Authorization:`Bearer ${RESEND_API_KEY}`, 'Content-Type':'application/json' }, body:JSON.stringify({ from:EMAIL_FROM, to:[to], ...(EMAIL_REPLY_TO ? { reply_to:EMAIL_REPLY_TO } : {}), subject:'Recupera tu acceso a DitaPOS Tech', text:`Tu usuario es: ${username}\nCódigo del negocio: ${businessCode}\nCódigo de recuperación: ${code}\nVence en 15 minutos.` }) });
  if (!response.ok) throw new Error('No fue posible enviar el correo de recuperación.');
}
let schemaReady:Promise<void>|null=null;
async function tables(){if(!schemaReady)schemaReady=initializeTables().catch(e=>{schemaReady=null;throw e});await schemaReady;}
const demoSales = [
  { clientId: 'demo-sale-001', number: 'V-00001', actorName: 'Sofía de Ejemplo', cashTendered: 70000, change: 3000, createdAt: '2026-11-26T09:14:00.000Z', date: '2026-11-26', payment: 'Efectivo', paymentBreakdown: { Efectivo: 67000 }, total: 67000, items: [{ id: 101, name: 'Cable USB-C reforzado 1 m', qty: 1, price: 18000, originalPrice: 18000, cost: 8500 }, { id: 102, name: 'Cargador rápido 25 W USB-C', qty: 1, price: 49000, originalPrice: 49000, cost: 28000 }] },
  { clientId: 'demo-sale-003', number: 'V-00003', actorName: 'Mateo de Ejemplo', createdAt: '2026-11-26T11:20:00.000Z', date: '2026-11-26', payment: 'Transferencia', paymentBreakdown: { Transferencia: 47000 }, total: 47000, items: [{ id: 103, name: 'Vidrio templado Samsung A54', qty: 1, price: 15000, originalPrice: 15000, cost: 4200 }, { id: 105, name: 'Funda antigolpes iPhone 13', qty: 1, price: 32000, originalPrice: 32000, cost: 14500 }] },
  { clientId: 'demo-sale-004', number: 'V-00004', actorName: 'Sofía de Ejemplo', createdAt: '2026-11-26T12:05:00.000Z', date: '2026-11-26', payment: 'Pago dividido', paymentBreakdown: { Efectivo: 20000, Tarjeta: 19000 }, total: 39000, items: [{ id: 106, name: 'Mouse inalámbrico compacto', qty: 1, price: 39000, originalPrice: 39000, cost: 21000 }] },
  { clientId: 'demo-sale-005', number: 'V-00005', actorName: 'Mateo de Ejemplo', createdAt: '2026-11-26T12:30:00.000Z', date: '2026-11-26', payment: 'Tarjeta', paymentBreakdown: { Tarjeta: 16000 }, total: 16000,
    items: [{ id: 101, name: 'Cable USB-C reforzado 1 m', qty: 1, price: 16000, originalPrice: 18000, discount: 2000, cost: 8500 }],
    status: 'voided', voidedAt: '2026-11-26T12:36:00.000Z', voidedBy: 'Sofía de Ejemplo', voidReason: 'Se corrigió una compra duplicada en el mostrador.',
    voidAdjustment: { amountsByMethod: { Tarjeta: 16000 }, previouslyReturned: 0, cashShiftId: null, cashStatus: 'not_applicable', missingItems: [] } },
];
async function seedDemoData(businessId: number, ownerId: number) {
  const salesDay = serviceDayOffset(-2);
  const salesFixtures = demoSales.map(sale => {
    const date = salesDay;
    return { ...sale,date,createdAt:date+sale.createdAt.slice(10),items:sale.items.map(item=>({...item,name:techDemoProducts.find(product=>product.id===item.id)?.name || item.name})),
      ...(sale.voidedAt ? { voidedAt:date+sale.voidedAt.slice(10) } : {}) };
  });
  await env.DB.transaction(async db => {
    await db.prepare('SELECT pg_advisory_xact_lock(781236)').first();
    if (!await db.prepare(`SELECT b.id FROM pos_businesses b WHERE b.id=? AND ${demoBusinessIdentity} FOR UPDATE`).bind(businessId,TECH_DEMO_CODE).first()) throw new Error('Negocio de demostración no disponible.');
    // Cada apertura arranca desde la misma demostración. Durante la visita se
    // puede operar normalmente; el siguiente ingreso recupera este estado.
    for (const table of ['pos_inventory_category_archive','pos_inventory_suppliers','pos_inventory_imports','pos_inventory_units','pos_inventory_adjustments','pos_service_stock_movements','pos_inventory_receipts','pos_technician_settlement_compensations','pos_commission_config_events','pos_returns','pos_service_photos','pos_technician_settlement_items','pos_technician_settlements','pos_service_parts','pos_service_payments','pos_service_order_events','pos_service_orders','pos_service_technician_commissions','pos_service_settings','pos_employees','pos_employee_payroll','pos_cash_movements','pos_cash_shifts','pos_notifications','pos_synced_sales','pos_business_state','pos_sessions']) {
      await db.prepare(`DELETE FROM ${table} WHERE business_id=?`).bind(businessId).run();
    }
    await db.prepare('DELETE FROM pos_password_reset_tokens WHERE business_id=?').bind(businessId).run();
    await db.prepare('DELETE FROM pos_users WHERE business_id=? AND id<>?').bind(businessId,ownerId).run();
    await db.prepare("UPDATE pos_users SET name='Demostración',email=? WHERE business_id=? AND id=?").bind(TECH_DEMO_EMAIL,businessId,ownerId).run();
    const catalog=techDemoProducts.map(product=>({ ...product }));
    const consumption=[
      { order:'OS-001', image:'t4-1', day:-3 },
      { order:'OS-006', image:'t4-3', day:-1 },
      { order:'OS-008', image:'t4-9', day:-1 },
    ];
    for (const fixture of consumption) {
      const product=catalog.find(item=>item.image.endsWith('/'+fixture.image+'.jpg'))!;
      product.stock--;
    }
    const demoReceipt={ ...DEFAULT_RECEIPT_SETTINGS, businessName:'Taller de Demostración', phone:demoPhone(100),
      address:'Local de demostración · Ciudad de Ejemplo', email:TECH_DEMO_EMAIL };
    await db.prepare('INSERT INTO pos_business_state (id,business_id,products,sales,categories,receipt_settings,category_catalog_version,updated_at) VALUES (?,?,?,?,?,?,1,?)')
      .bind(businessId,businessId,JSON.stringify(catalog),JSON.stringify(salesFixtures),JSON.stringify(techDemoCategories),JSON.stringify(demoReceipt),now()).run();
    const voidedDemo = salesFixtures.find(sale => sale.status === 'voided');
    if (voidedDemo?.voidedAt) {
      const currentStock = techDemoProducts.find(product=>product.id===101)?.stock || 0;
      await db.prepare("INSERT INTO pos_inventory_adjustments (business_id,request_id,product_id,product_name,kind,before_stock,after_stock,reason,actor_name,created_at) VALUES (?,'void:V-00005:101','101','Cable USB-C reforzado 1 m','Anulación',?,?,'Venta de ejemplo anulada','Demostración',?)").bind(businessId,currentStock-1,currentStock,voidedDemo.voidedAt).run();
    }
    await db.prepare("INSERT INTO pos_inventory_units (business_id,product_id,identifier,secondary_identifier,unit_cost,supplier,received_at) VALUES (?,'107',?,?,?,'Proveedor ficticio DTC',?)").bind(businessId,'999000000000003','999000000000011',310000,now()).run();
    const shift = await db.prepare("SELECT id,opening_amount,cash_sales,card_sales,transfer_sales,sales_count,units_sold,cash_entries,cash_outs FROM pos_cash_shifts WHERE business_id=? AND status='open' LIMIT 1").bind(businessId).first<any>();
    if (!shift) {
      await db.prepare("INSERT INTO pos_cash_shifts (business_id,status,opened_by_user_id,opened_by_name,opening_amount,cash_sales,card_sales,transfer_sales,sales_count,units_sold,cash_entries,cash_outs,opened_at) VALUES (?,'open',?,'Demostración',100000,87000,19000,47000,3,5,0,0,?)").bind(businessId,ownerId,serviceDayOffset(-2)+'T08:50:00.000Z').run();
    } else if (Number(shift.sales_count || 0) === 0 && Number(shift.cash_sales || 0) === 0 && Number(shift.card_sales || 0) === 0 && Number(shift.transfer_sales || 0) === 0 && Number(shift.cash_entries || 0) === 0 && Number(shift.cash_outs || 0) === 0) {
      // Corrige el turno de la demostración creado antes de que las ventas
      // simuladas alimentaran la caja. Luego no se toca si un visitante vende.
      await db.prepare('UPDATE pos_cash_shifts SET opening_amount=100000,cash_sales=87000,card_sales=19000,transfer_sales=47000,sales_count=3,units_sold=5 WHERE id=?').bind(shift.id).run();
    }
    const examples = [
      ['OS-001','Laura de Ejemplo',demoPhone(101),'DEMO-DOC-001','Celular','Samsung','Galaxy A54','DEMO-A54-001','Pantalla quebrada y marco con golpes','Pantalla quebrada y sin respuesta táctil','Cambio de módulo de pantalla','Reparado / listo para entregar',285000,85000,285000],
      ['OS-002','Andrés de Ejemplo',demoPhone(102),'DEMO-DOC-002','Computador portátil','Lenovo','IdeaPad 3','DEMO-PORT-002','No enciende, incluye cargador','No enciende después de una actualización','Diagnóstico de encendido','Esperando respuesta del cliente',115000,0,0],
      ['OS-003','Camila de Ejemplo',demoPhone(103),'DEMO-DOC-003','Tablet','Apple','iPad 9ª generación','DEMO-TAB-003','Pantalla con líneas verticales','Pantalla con líneas verticales y toque intermitente','Reparación y diagnóstico de pantalla de tablet','Recibido',175000,0,0],
      ['OS-004','Miguel de Ejemplo',demoPhone(104),'DEMO-DOC-004','Consola','Sony','PlayStation 5','DEMO-CON-004','No lee discos','La consola no reconoce discos físicos','Mantenimiento de consola y ajuste de lector','Entregado',160000,35000,160000],
      ['OS-006','Natalia de Ejemplo',demoPhone(106),'DEMO-DOC-006','Celular','Genérico','Teléfono 6,5 pulgadas','DEMO-CEL-006','Carcasa en buen estado','Batería con poca autonomía','Sustitución de batería y prueba de carga','En reparación',148000,51000,0],
      ['OS-007','Julián de Ejemplo',demoPhone(107),'DEMO-DOC-007','Computador portátil','Lenovo','ThinkBook 14','DEMO-PORT-007','Ventilador ruidoso','Temperatura elevada y ruido de ventilación','Mantenimiento de portátil y limpieza interna','En diagnóstico',95000,0,0],
      ['OS-008','Daniela de Ejemplo',demoPhone(108),'DEMO-DOC-008','Computador portátil','HP','ProBook 450','DEMO-PORT-008','Sin golpes, incluye cargador','Arranque lento y disco mecánico desgastado','Instalación de SSD y migración del sistema','Reparado / listo para entregar',215000,87000,215000],
    ];
    const orderIds = new Map<string, number>();
    for (const [index,item] of examples.entries()) {
      const createdAt = serviceDayOffset(index === 0 ? -5 : index >= 4 ? -2 : -3)+'T14:00:00.000Z';
      const [number,name,phone,document,type,brand,model,identifier,condition,issue,service,status,estimated,cost,total]=item;
      const promisedAt = [0, 4, 6].includes(index) ? serviceDayOffset(index === 0 ? -1 : index === 4 ? 0 : 1)+'T15:30' : null;
      const inserted=await db.prepare("INSERT INTO pos_service_orders (business_id,order_number,customer_name,customer_phone,customer_document,device_type,device_brand,device_model,device_identifier,physical_condition,reported_issue,planned_service,status,estimated_total,parts_cost,final_total,created_by_user_id,created_by_name,created_at,updated_at,estimated_delivery_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id")
        .bind(businessId,number,name,phone,document,type,brand,model,identifier,condition,issue,service,status,estimated,cost,total,ownerId,'Demostración',createdAt,createdAt,promisedAt).first<{id:number}>();
      if (!inserted) throw new Error('No fue posible crear la orden de demostración.');
      orderIds.set(String(number),inserted.id);
      await db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,to_status,note,actor_name,created_at) VALUES (?,?,'Creación','Recibido','Recepción ficticia del equipo','Demostración',?)")
        .bind(businessId,inserted.id,createdAt).run();
      if (status!=='Recibido') await db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,from_status,to_status,note,actor_name,created_at) VALUES (?,?,'Cambio de estado','Recibido',?,'Seguimiento de demostración','Demostración',?)")
        .bind(businessId,inserted.id,status,serviceDayOffset(index===0?-3:-1)+'T16:00:00.000Z').run();
    }
    for (const fixture of consumption) {
      const product=catalog.find(item=>item.image.endsWith('/'+fixture.image+'.jpg'))!;
      await db.prepare("INSERT INTO pos_service_stock_movements (business_id,order_id,product_id,product_name,quantity,before_stock,after_stock,unit_cost,reason,request_id,actor_id,actor_name,created_at) VALUES (?,?,?,?,1,?,?,?,'Consumo ficticio para la reparación',?,?,'Demostración',?)")
        .bind(businessId,orderIds.get(fixture.order),String(product.id),product.name,product.stock+1,product.stock,product.cost,'demo:part:'+fixture.order,ownerId,serviceDayOffset(fixture.day)+'T15:00:00.000Z').run();
    }
    let demoStep = 'técnicos';
    try {
    const demoTechnicians = [
      { name: 'Valentina de Ejemplo', phone: demoPhone(191), document: 'DEMO-TEC-01', commission: 35 },
      { name: 'Samuel de Ejemplo', phone: demoPhone(192), document: 'DEMO-TEC-02', commission: 30 },
    ];
    const technicians: Record<string, any> = {};
    for (const technician of demoTechnicians) {
      demoStep = `técnico ${technician.name}`;
      let row = await db.prepare('SELECT * FROM pos_employees WHERE business_id=? AND name=? LIMIT 1').bind(businessId,technician.name).first<any>();
      if (!row) {
        const created = await db.prepare("INSERT INTO pos_employees (business_id,name,phone,document,position,is_technician,active,created_at,updated_at) VALUES (?,?,?,?,? ,1,1,?,?) RETURNING *").bind(businessId,technician.name,technician.phone,technician.document,'Técnico',now(),now()).first<any>();
        row = created;
      }
      if (!row) continue;
      const technicianId = Number(row.id ?? row.employee_id ?? row.user_id);
      if (!Number.isInteger(technicianId) || technicianId < 1) throw new Error('No encontramos el identificador del técnico.');
      technicians[technician.name] = { ...row, id: technicianId };
      demoStep = `comisión de ${technician.name}`;
      await db.prepare('INSERT INTO pos_service_technician_commissions (business_id,technician_id,commission_percent,updated_by_name,updated_at) VALUES (?,?,?,?,?) ON CONFLICT (technician_id) DO UPDATE SET commission_percent=EXCLUDED.commission_percent,updated_by_name=EXCLUDED.updated_by_name,updated_at=EXCLUDED.updated_at RETURNING technician_id').bind(businessId,technicianId,technician.commission,'Demostración',now()).first<any>();
    }
    const valentina = technicians['Valentina de Ejemplo'];
    const deliveredAt = serviceDayOffset(-1)+'T16:40:00.000Z';
    const settlementAt = serviceDayOffset(-1)+'T17:05:00.000Z';
    const samuel = technicians['Samuel de Ejemplo'];
    if (valentina) {
      demoStep = 'comisión pendiente';
      await db.prepare("UPDATE pos_service_orders SET technician_user_id=?,technician_name=? WHERE business_id=? AND order_number IN ('OS-003','OS-006','OS-008')").bind(valentina.id,valentina.name,businessId).run();
      await db.prepare("UPDATE pos_service_orders SET repair_completed_at=?,commission_percent=35,commission_mode='net_parts',commission_base=128000,commission_amount=44800,commission_status='pending' WHERE business_id=? AND order_number='OS-008'").bind(serviceDayOffset(-1)+'T16:00:00.000Z',businessId).run();
      await db.prepare("UPDATE pos_service_orders SET technician_user_id=?,technician_name=?,commission_percent=35,commission_base=200000,commission_amount=70000,commission_mode='net_parts',commission_status='pending',commission_settled_at=COALESCE(commission_settled_at,?),repair_completed_at=COALESCE(repair_completed_at,?),updated_at=? WHERE business_id=? AND order_number='OS-001'").bind(valentina.id,valentina.name,serviceDayOffset(-3)+'T15:40:00.000Z',serviceDayOffset(-3)+'T15:40:00.000Z',now(),businessId).run();
    }
    if (samuel) {
      demoStep = 'comisión pagada';
      await db.prepare("UPDATE pos_service_orders SET technician_user_id=?,technician_name=? WHERE business_id=? AND order_number IN ('OS-002','OS-007')").bind(samuel.id,samuel.name,businessId).run();
      await db.prepare("UPDATE pos_service_orders SET technician_user_id=?,technician_name=?,commission_percent=30,commission_base=125000,commission_amount=37500,commission_status='paid',commission_settled_at=COALESCE(commission_settled_at,?),commission_paid_at=COALESCE(commission_paid_at,?),commission_paid_by_name=COALESCE(NULLIF(commission_paid_by_name,''),'Administración'),repair_completed_at=COALESCE(repair_completed_at,?),delivered_at=COALESCE(delivered_at,?),updated_at=? WHERE business_id=? AND order_number='OS-004'").bind(samuel.id,samuel.name,serviceDayOffset(-1)+'T16:20:00.000Z',settlementAt,serviceDayOffset(-1)+'T15:30:00.000Z',deliveredAt,now(),businessId).run();
      demoStep = 'orden liquidada';
      const paidOrder = await db.prepare("SELECT id,order_number,final_total,parts_cost,commission_percent,commission_amount FROM pos_service_orders WHERE business_id=? AND order_number='OS-004'").bind(businessId).first<any>();
      demoStep = 'liquidación registrada';
      const settlement = await db.prepare('SELECT id FROM pos_technician_settlements WHERE business_id=? AND technician_id=? LIMIT 1').bind(businessId,samuel.id).first<any>();
      if (paidOrder && !settlement) {
        const createdSettlement = await db.prepare("INSERT INTO pos_technician_settlements (business_id,technician_id,technician_name,total,note,created_at,created_by,paid_at,paid_by,payment_method,shift_id) VALUES (?,?,?,?,?,?,?,?,?,?,NULL) RETURNING id").bind(businessId,samuel.id,samuel.name,Number(paidOrder.commission_amount || 0),'Liquidación de reparación entregada · demostración',settlementAt,'Administración',settlementAt,'Administración','Transferencia').first<any>();
        if (createdSettlement) await db.prepare('INSERT INTO pos_technician_settlement_items (business_id,settlement_id,order_id,order_number,final_total,parts_cost,commission_percent,commission_amount) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (order_id) DO NOTHING').bind(businessId,createdSettlement.id,paidOrder.id,paidOrder.order_number,paidOrder.final_total,paidOrder.parts_cost,paidOrder.commission_percent,paidOrder.commission_amount).run();
      }
      const servicePayment = await db.prepare("SELECT id FROM pos_service_payments WHERE business_id=? AND order_id=? AND kind='Pago final' LIMIT 1").bind(businessId,paidOrder?.id || 0).first<any>();
      if (paidOrder && !servicePayment) {
        const paymentShift = await db.prepare("SELECT id FROM pos_cash_shifts WHERE business_id=? AND status='open' LIMIT 1").bind(businessId).first<any>();
        await db.prepare("INSERT INTO pos_service_payments (business_id,order_id,shift_id,kind,payment_method,amount,actor_name,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(businessId,paidOrder.id,paymentShift?.id || null,'Pago final','Transferencia',160000,'Demostración',deliveredAt).run();
        if (paymentShift) await db.prepare('UPDATE pos_cash_shifts SET repair_transfer_income=repair_transfer_income+160000 WHERE id=?').bind(paymentShift.id).run();
      }
    }
    if (valentina && !await db.prepare("SELECT id FROM pos_service_orders WHERE business_id=? AND order_number='OS-005'").bind(businessId).first()) {
      const at=now();
      const sample=await db.prepare(`INSERT INTO pos_service_orders (business_id,order_number,customer_name,customer_phone,device_type,device_brand,device_model,reported_issue,planned_service,status,estimated_total,final_total,parts_cost,created_by_user_id,created_by_name,created_at,updated_at,delivered_at,repair_completed_at,technician_user_id,technician_name,commission_percent,commission_base,commission_amount,commission_mode,commission_status,commission_settled_at)
        VALUES (?,'OS-005','Cliente de Ejemplo','0000000105','Celular','Motorola','Moto G54','Puerto de carga','Cambio de puerto','Entregado',100000,100000,10000,?,'Demostración',?,?,?,?,?,?,35,70000,24500,'net_parts','pending',?) RETURNING id`).bind(businessId,ownerId,new Date(Date.parse(at)-36*3600000).toISOString(),at,at,new Date(Date.parse(at)-3*3600000).toISOString(),valentina.id,valentina.name,at).first<any>();
      await db.prepare("INSERT INTO pos_service_payments (business_id,order_id,kind,payment_method,amount,actor_name,created_at) VALUES (?,?,'Saldo','Transferencia',100000,'Demostración',?)").bind(businessId,sample.id,at).run();
      await db.prepare("INSERT INTO pos_returns (business_id,return_type,source_type,source_id,source_number,amount,payment_method,reason,actor_name,created_at,commission_delta) VALUES (?,'service_refund','service_order',?,'OS-005',20000,'Transferencia','Ajuste ficticio de garantía','Demostración',?,-7000)").bind(businessId,String(sample.id),at).run();
    }
    const paidExample=await db.prepare("SELECT id,total FROM pos_technician_settlements WHERE business_id=? AND payment_method='Transferencia' AND created_by='Administración' ORDER BY id LIMIT 1").bind(businessId).first<any>();
    if (paidExample) await db.prepare("INSERT INTO pos_technician_settlement_compensations (business_id,settlement_id,amount,payment_method,reason,actor_id,actor_name,created_at) VALUES (?,?,?,'Transferencia','Recuperación ficticia del pago',?,'Demostración',?) ON CONFLICT (business_id,settlement_id) DO NOTHING").bind(businessId,paidExample.id,paidExample.total,ownerId,now()).run();
    demoStep = 'devolución';
    const returnItems = JSON.stringify([{ id: 105, name: 'Funda antigolpes iPhone 13', qty: 1, price: 32000 }]);
    const existingReturn = await db.prepare("SELECT id FROM pos_returns WHERE business_id=? AND source_type='sale' AND source_id IN ('demo-sale-002','demo-sale-003') LIMIT 1").bind(businessId).first<any>();
    if (existingReturn) await db.prepare("UPDATE pos_returns SET source_id='demo-sale-003',source_number='V-00003',amount=32000,payment_method='Transferencia',reason='La funda no era compatible con el modelo del cliente.',restock=1,items=?,actor_name='Sofía de Ejemplo' WHERE id=?").bind(returnItems,existingReturn.id).run();
    else await db.prepare("INSERT INTO pos_returns (business_id,return_type,source_type,source_id,source_number,amount,payment_method,reason,restock,items,actor_name,shift_id,created_at) VALUES (?,'sale_return','sale','demo-sale-003','V-00003',32000,'Transferencia','La funda no era compatible con el modelo del cliente.',1,?,'Sofía de Ejemplo',NULL,?)").bind(businessId,returnItems,salesDay+'T13:28:00.000Z').run();
    const fixtureOrder = await db.prepare("SELECT id,order_number FROM pos_service_orders WHERE business_id=? AND order_number='OS-002'").bind(businessId).first<any>();
    if (fixtureOrder && !await db.prepare("SELECT id FROM pos_service_payments WHERE business_id=? AND order_id=? LIMIT 1").bind(businessId,fixtureOrder.id).first()) {
      for (const [method,amount] of [['Tarjeta',60000],['Transferencia',40000]]) {
        await db.prepare("INSERT INTO pos_service_payments (business_id,order_id,shift_id,kind,payment_method,amount,actor_name,created_at) VALUES (?,?,NULL,'Anticipo',?,?,?,?)").bind(businessId,fixtureOrder.id,method,amount,'Demostración',now()).run();
      }
      const at = now();
      const mixed = JSON.stringify({Efectivo:0,Tarjeta:10000,Transferencia:5000});
      const returned = await db.prepare("INSERT INTO pos_returns (business_id,return_type,source_type,source_id,source_number,amount,payment_method,reason,actor_name,created_at,payment_breakdown) VALUES (?,'service_refund','service_order',?,?,15000,'Mixto',?,?,?,?) RETURNING id").bind(businessId,String(fixtureOrder.id),fixtureOrder.order_number,'Reintegro parcial de diagnóstico · ejemplo','Demostración',at,mixed).first<any>();
      await db.prepare("INSERT INTO pos_returns (business_id,return_type,source_type,source_id,source_number,amount,payment_method,reason,actor_name,created_at,payment_breakdown,compensates_id) VALUES (?,'compensation','service_order',?,?,15000,'Mixto',?,?,?,?,?)").bind(businessId,String(fixtureOrder.id),fixtureOrder.order_number,'Registro de ejemplo compensado','Demostración',at,mixed,returned.id).run();
      await db.prepare("INSERT INTO pos_returns (business_id,return_type,source_type,source_id,source_number,amount,payment_method,reason,actor_name,created_at,payment_breakdown) VALUES (?,'service_refund','service_order',?,?,15000,'Mixto',?,?,?,?)").bind(businessId,String(fixtureOrder.id),fixtureOrder.order_number,'Reintegro parcial de diagnóstico confirmado','Demostración',at,mixed).run();
    }
    await db.prepare("UPDATE pos_businesses SET notification_preferences='{}',notification_scan_at=NULL WHERE id=?").bind(businessId).run();
    const demoActor = {businessId,name:'Demostración'};
    await notificationEvent(db,demoActor,'critical','Venta anulada','Se anuló una venta de ejemplo.','venta','V-00005','demo:void').run();
    if (paidExample) await notificationEvent(db,demoActor,'info','Pago a técnico','Se pagó una liquidación de ejemplo.','liquidación',String(paidExample.id),'demo:payment').run();
    } catch (error: any) {
      throw new Error(`No pudimos preparar ${demoStep} de demostración: ${error?.message || 'error desconocido'}`);
    }
  });
}
async function initializeTables() {
  // La instalación comercial usa una sola aplicación, pero cada negocio tendrá
  // una identidad y datos propios. Por ahora todos los registros históricos se
  // conservan dentro del negocio inicial (id 1); todavía no se habilita la
  // creación de clientes nuevos hasta que todas las operaciones estén aisladas.
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_businesses (id BIGSERIAL PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', plan TEXT NOT NULL DEFAULT 'monthly', expires_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
  await env.DB.prepare("INSERT INTO pos_businesses (id,code,name,status,plan,created_at,updated_at) VALUES (1,'demo-dtc-stage','DitaPOS Tech','active','demo',?,?) ON CONFLICT (id) DO NOTHING").bind(now(),now()).run();
  await ensureLedger(env.DB);
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_commission_config_events (id BIGSERIAL PRIMARY KEY,business_id BIGINT NOT NULL,technician_id BIGINT,field TEXT NOT NULL,previous_value TEXT,new_value TEXT NOT NULL,actor_id BIGINT NOT NULL,actor_name TEXT NOT NULL,created_at TEXT NOT NULL)").run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS pos_service_photos (id BIGSERIAL PRIMARY KEY,order_id BIGINT NOT NULL,image TEXT NOT NULL)').run();
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS pos_users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, username TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL, permissions TEXT NOT NULL DEFAULT \'[]\', created_at TEXT NOT NULL)'),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_employees (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', document TEXT NOT NULL DEFAULT '', position TEXT NOT NULL DEFAULT '', is_technician INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS pos_sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS pos_password_reset_tokens (id BIGSERIAL PRIMARY KEY, business_id BIGINT NOT NULL, user_id BIGINT NOT NULL, code_hash TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL)'),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, severity TEXT NOT NULL DEFAULT 'info', message TEXT NOT NULL, actor_name TEXT NOT NULL, entity_type TEXT, entity_id TEXT, details TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, read_at TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_cash_shifts (id INTEGER PRIMARY KEY AUTOINCREMENT, status TEXT NOT NULL, opened_by_user_id INTEGER NOT NULL, opened_by_name TEXT NOT NULL, opening_amount INTEGER NOT NULL DEFAULT 0, cash_sales INTEGER NOT NULL DEFAULT 0, card_sales INTEGER NOT NULL DEFAULT 0, transfer_sales INTEGER NOT NULL DEFAULT 0, other_sales INTEGER NOT NULL DEFAULT 0, sales_count INTEGER NOT NULL DEFAULT 0, units_sold INTEGER NOT NULL DEFAULT 0, cash_entries INTEGER NOT NULL DEFAULT 0, cash_outs INTEGER NOT NULL DEFAULT 0, expected_amount INTEGER, counted_amount INTEGER, difference INTEGER, opened_at TEXT NOT NULL, closed_by_user_id INTEGER, closed_by_name TEXT, closed_at TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_cash_movements (id INTEGER PRIMARY KEY AUTOINCREMENT, shift_id INTEGER NOT NULL, type TEXT NOT NULL, amount INTEGER NOT NULL, reason TEXT NOT NULL, actor_name TEXT NOT NULL, created_at TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_business_state (id INTEGER PRIMARY KEY, products TEXT NOT NULL DEFAULT '[]', sales TEXT NOT NULL DEFAULT '[]', categories TEXT NOT NULL DEFAULT '[]', receipt_settings TEXT NOT NULL DEFAULT '{}', category_catalog_version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL)"),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS pos_synced_sales (client_id TEXT PRIMARY KEY, sale_number TEXT NOT NULL, payload TEXT NOT NULL, synced_at TEXT NOT NULL)'),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_service_orders (id INTEGER PRIMARY KEY AUTOINCREMENT, order_number TEXT NOT NULL UNIQUE, customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL, customer_document TEXT NOT NULL DEFAULT '', device_brand TEXT NOT NULL, device_model TEXT NOT NULL, device_identifier TEXT NOT NULL DEFAULT '', device_password TEXT NOT NULL DEFAULT '', accessories TEXT NOT NULL DEFAULT '', physical_condition TEXT NOT NULL DEFAULT '', reported_issue TEXT NOT NULL, planned_service TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Recibido', estimated_total INTEGER NOT NULL DEFAULT 0, parts_cost INTEGER NOT NULL DEFAULT 0, final_total INTEGER NOT NULL DEFAULT 0, created_by_user_id INTEGER NOT NULL, created_by_name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, delivered_at TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_service_order_events (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, event_type TEXT NOT NULL, from_status TEXT, to_status TEXT, note TEXT NOT NULL DEFAULT '', actor_name TEXT NOT NULL, created_at TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_service_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, shift_id INTEGER, kind TEXT NOT NULL, payment_method TEXT NOT NULL, amount INTEGER NOT NULL, actor_name TEXT NOT NULL, created_at TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_service_parts (id BIGSERIAL PRIMARY KEY, order_id BIGINT NOT NULL, amount INTEGER NOT NULL, payment_method TEXT NOT NULL DEFAULT 'Efectivo', supplier TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', actor_name TEXT NOT NULL, created_at TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_service_settings (id INTEGER PRIMARY KEY, technician_commission_percent REAL NOT NULL DEFAULT 30, updated_by_name TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_service_technician_commissions (technician_id INTEGER PRIMARY KEY, commission_percent REAL NOT NULL, updated_by_name TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_employee_payroll (employee_id INTEGER PRIMARY KEY, salary REAL NOT NULL DEFAULT 0, updated_by_name TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_service_stock_movements (id BIGSERIAL PRIMARY KEY,business_id BIGINT NOT NULL,order_id BIGINT NOT NULL,product_id TEXT NOT NULL,product_name TEXT NOT NULL,quantity INTEGER NOT NULL,before_stock INTEGER NOT NULL,after_stock INTEGER NOT NULL,unit_cost NUMERIC(16,2) NOT NULL,source_id BIGINT,reason TEXT NOT NULL,request_id TEXT NOT NULL,actor_id BIGINT NOT NULL,actor_name TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE (business_id,request_id))"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_inventory_adjustments (id BIGSERIAL PRIMARY KEY,business_id BIGINT NOT NULL,request_id TEXT NOT NULL,product_id TEXT NOT NULL,product_name TEXT NOT NULL,kind TEXT NOT NULL,before_stock INTEGER NOT NULL,after_stock INTEGER NOT NULL,reason TEXT NOT NULL,actor_name TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(business_id,request_id))"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_inventory_category_archive (id BIGSERIAL PRIMARY KEY,business_id BIGINT NOT NULL,name TEXT NOT NULL,actor_name TEXT NOT NULL,archived_at TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_inventory_suppliers (id BIGSERIAL PRIMARY KEY,business_id BIGINT NOT NULL,name TEXT NOT NULL,name_key TEXT NOT NULL,contact TEXT NOT NULL,archived BOOLEAN NOT NULL DEFAULT false, UNIQUE(business_id,name_key))"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_inventory_imports (id BIGSERIAL PRIMARY KEY,business_id BIGINT NOT NULL,request_id TEXT NOT NULL,actor_id BIGINT NOT NULL,created_at TEXT NOT NULL,UNIQUE(business_id,request_id))"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_inventory_units (id BIGSERIAL PRIMARY KEY,business_id BIGINT NOT NULL,product_id TEXT NOT NULL,identifier TEXT NOT NULL,secondary_identifier TEXT,unit_cost NUMERIC(16,2) NOT NULL,supplier TEXT NOT NULL,received_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'available',sale_number TEXT,UNIQUE(business_id,identifier))"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_inventory_receipts (id BIGSERIAL PRIMARY KEY, business_id BIGINT NOT NULL, request_id TEXT NOT NULL, supplier TEXT NOT NULL, supplier_id BIGINT, reference TEXT NOT NULL, notes TEXT NOT NULL, actor_id BIGINT NOT NULL, actor_name TEXT NOT NULL, items TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE (business_id, request_id))"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pos_returns (id BIGSERIAL PRIMARY KEY, return_type TEXT NOT NULL, source_type TEXT NOT NULL, source_id TEXT NOT NULL, source_number TEXT NOT NULL, amount INTEGER NOT NULL, payment_method TEXT NOT NULL, reason TEXT NOT NULL, restock INTEGER NOT NULL DEFAULT 0, items TEXT NOT NULL DEFAULT '[]', actor_name TEXT NOT NULL, shift_id INTEGER, created_at TEXT NOT NULL)"),
  ]);
  try { await env.DB.prepare("ALTER TABLE pos_users ADD COLUMN email TEXT NOT NULL DEFAULT ''").run(); } catch { /* La columna ya existe. */ }
  try { await env.DB.prepare("ALTER TABLE pos_password_reset_tokens ADD COLUMN created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP").run(); } catch { /* La columna ya existe. */ }
  // Migración aditiva y reversible: conserva los datos existentes bajo el
  // negocio inicial. Las rutas se irán acotando por business_id antes de abrir
  // el aprovisionamiento comercial.
  for (const table of ['pos_users','pos_employees','pos_sessions','pos_notifications','pos_cash_shifts','pos_cash_movements','pos_business_state','pos_synced_sales','pos_service_orders','pos_service_order_events','pos_service_payments','pos_service_parts','pos_service_settings','pos_service_technician_commissions','pos_employee_payroll','pos_returns','pos_service_photos','pos_technician_settlements','pos_technician_settlement_items']) {
    try { await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN business_id BIGINT NOT NULL DEFAULT 1`).run(); } catch { /* La columna ya existe. */ }
  }
  await env.DB.prepare('ALTER TABLE pos_sessions ADD COLUMN IF NOT EXISTS device_label TEXT').run();
  await env.DB.prepare('ALTER TABLE pos_users ADD COLUMN IF NOT EXISTS disabled_at TEXT, ADD COLUMN IF NOT EXISTS employee_id BIGINT').run();
  await env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_users_linked_employee ON pos_users(business_id,employee_id) WHERE employee_id IS NOT NULL").run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS pos_admin_activity (id BIGSERIAL PRIMARY KEY, business_id BIGINT NOT NULL, actor_id BIGINT NOT NULL, target_id BIGINT NOT NULL, action TEXT NOT NULL, created_at TEXT NOT NULL)').run();
  await env.DB.prepare('ALTER TABLE pos_cash_shifts ADD COLUMN IF NOT EXISTS close_observation TEXT').run();
  await env.DB.prepare('ALTER TABLE pos_cash_movements ADD COLUMN IF NOT EXISTS category TEXT, ADD COLUMN IF NOT EXISTS request_id TEXT, ADD COLUMN IF NOT EXISTS reversal_of BIGINT').run();
  await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_movements_request ON pos_cash_movements(business_id, request_id) WHERE request_id IS NOT NULL').run();
  await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_movements_reversal ON pos_cash_movements(business_id, reversal_of) WHERE reversal_of IS NOT NULL').run();
  await env.DB.prepare('ALTER TABLE pos_inventory_receipts ADD COLUMN IF NOT EXISTS supplier_id BIGINT').run();
  // El usuario solo debe ser único dentro de su propio negocio. La restricción
  // antigua era global y bloqueaba, por ejemplo, que dos clientes distintos
  // usaran el mismo usuario de administrador. PostgreSQL crea esta restricción
  // con este nombre para la columna definida como UNIQUE.
  try { await env.DB.prepare('ALTER TABLE pos_users DROP CONSTRAINT IF EXISTS pos_users_username_key').run(); } catch { /* Instalaciones antiguas compatibles. */ }
  await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_users_business_username ON pos_users(business_id, username)').run();
  await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_service_orders_business_number ON pos_service_orders(business_id, order_number)').run();
  await env.DB.prepare('ALTER TABLE pos_service_orders DROP CONSTRAINT IF EXISTS pos_service_orders_order_number_key').run();
  // Antes solo podía existir una caja abierta para toda la aplicación. Ahora
  // cada negocio conserva su propia caja, sin bloquear a los demás.
  await initializeOfflineTerminals();
  // La misma venta puede existir en dos negocios distintos: el identificador
  // del dispositivo se vuelve único dentro de cada negocio, no globalmente.
  try { await env.DB.prepare('ALTER TABLE pos_synced_sales DROP CONSTRAINT IF EXISTS pos_synced_sales_pkey').run(); } catch { /* Instalación anterior compatible. */ }
  await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_synced_sales_business_client ON pos_synced_sales(business_id,client_id)').run();
  // Solo cambia el nombre heredado de la demostración comercial. Los negocios
  // reales que tengan un nombre propio no se modifican.
  try {
    await env.DB.prepare("UPDATE pos_business_state SET receipt_settings=jsonb_set(COALESCE(NULLIF(receipt_settings,'')::jsonb,'{}'::jsonb),'{businessName}','\"DitaPOS Tech\"'::jsonb,true) WHERE id=1 AND lower(COALESCE(receipt_settings,'')) ~ '(cellhouse|sellhost|sell host|ditaessence taller)'").run();
  } catch { /* Una configuración antigua no debe impedir iniciar el POS. */ }
  // También actualiza instalaciones locales que se crearon antes del centro de notificaciones.
  await env.DB.prepare("ALTER TABLE pos_business_state ADD COLUMN IF NOT EXISTS category_preferences TEXT NOT NULL DEFAULT '{}'").run();
  await env.DB.prepare("ALTER TABLE pos_businesses ADD COLUMN IF NOT EXISTS notification_preferences TEXT NOT NULL DEFAULT '{}', ADD COLUMN IF NOT EXISTS notification_scan_at TEXT").run();
  await env.DB.prepare("ALTER TABLE pos_notifications ADD COLUMN IF NOT EXISTS archived_at TEXT, ADD COLUMN IF NOT EXISTS event_key TEXT").run();
  await env.DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS pos_notification_event_idx ON pos_notifications (business_id,event_key)").run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS pos_notification_browse_idx ON pos_notifications (business_id,archived_at,id DESC)").run();
  for (const statement of ["ALTER TABLE pos_notifications ADD COLUMN severity TEXT NOT NULL DEFAULT 'info'", 'ALTER TABLE pos_notifications ADD COLUMN entity_type TEXT', 'ALTER TABLE pos_notifications ADD COLUMN entity_id TEXT', "ALTER TABLE pos_notifications ADD COLUMN details TEXT NOT NULL DEFAULT '{}' "]) {
    try { await env.DB.prepare(statement).run(); } catch { /* La columna ya existe. */ }
  }
  try { await env.DB.prepare("ALTER TABLE pos_business_state ADD COLUMN categories TEXT NOT NULL DEFAULT '[]'").run(); } catch { /* La columna ya existe. */ }
  try { await env.DB.prepare("ALTER TABLE pos_business_state ADD COLUMN category_catalog_version INTEGER NOT NULL DEFAULT 0").run(); } catch { /* La columna ya existe. */ }
  try { await env.DB.prepare("ALTER TABLE pos_business_state ADD COLUMN receipt_settings TEXT NOT NULL DEFAULT '{}'").run(); } catch { /* La columna ya existe. */ }
  try { await env.DB.prepare('ALTER TABLE pos_service_settings ADD COLUMN order_code_version INTEGER NOT NULL DEFAULT 0').run(); } catch { /* La columna ya existe. */ }
  try { await env.DB.prepare('ALTER TABLE pos_employees ADD COLUMN commission_percent REAL').run(); } catch { /* La columna ya existe. */ }
  for (const statement of ["ALTER TABLE pos_cash_shifts ADD COLUMN card_sales INTEGER NOT NULL DEFAULT 0", "ALTER TABLE pos_cash_shifts ADD COLUMN transfer_sales INTEGER NOT NULL DEFAULT 0", "ALTER TABLE pos_cash_shifts ADD COLUMN other_sales INTEGER NOT NULL DEFAULT 0", "ALTER TABLE pos_cash_shifts ADD COLUMN sales_count INTEGER NOT NULL DEFAULT 0", "ALTER TABLE pos_cash_shifts ADD COLUMN units_sold INTEGER NOT NULL DEFAULT 0"]) {
    try { await env.DB.prepare(statement).run(); } catch { /* La columna ya existe. */ }
  }
  for (const statement of ["ALTER TABLE pos_cash_shifts ADD COLUMN repair_cash_income INTEGER NOT NULL DEFAULT 0", "ALTER TABLE pos_cash_shifts ADD COLUMN repair_card_income INTEGER NOT NULL DEFAULT 0", "ALTER TABLE pos_cash_shifts ADD COLUMN repair_transfer_income INTEGER NOT NULL DEFAULT 0"]) {
    try { await env.DB.prepare(statement).run(); } catch { /* La columna ya existe. */ }
  }
  try { await env.DB.prepare('ALTER TABLE pos_service_orders ADD COLUMN client_ref TEXT').run(); } catch { /* La columna ya existe. */ }
  try { await env.DB.prepare("ALTER TABLE pos_service_orders ADD COLUMN device_type TEXT NOT NULL DEFAULT 'Celular'").run(); } catch { /* La columna ya existe. */ }
  for (const statement of ["ALTER TABLE pos_service_orders ADD COLUMN technician_user_id INTEGER", "ALTER TABLE pos_service_orders ADD COLUMN technician_name TEXT NOT NULL DEFAULT ''", "ALTER TABLE pos_service_orders ADD COLUMN commission_percent REAL", "ALTER TABLE pos_service_orders ADD COLUMN commission_base INTEGER", "ALTER TABLE pos_service_orders ADD COLUMN commission_amount INTEGER", "ALTER TABLE pos_service_orders ADD COLUMN commission_status TEXT NOT NULL DEFAULT 'not_applicable'", "ALTER TABLE pos_service_orders ADD COLUMN commission_settled_at TEXT", "ALTER TABLE pos_service_orders ADD COLUMN commission_paid_at TEXT", "ALTER TABLE pos_service_orders ADD COLUMN commission_paid_by_name TEXT"]) {
    try { await env.DB.prepare(statement).run(); } catch { /* La columna ya existe. */ }
  }
  // Campos añadidos de forma aditiva: no reemplazan ni recalculan órdenes existentes.
  for (const statement of ["ALTER TABLE pos_service_orders ADD COLUMN intake_quoted BOOLEAN", "ALTER TABLE pos_service_payments ADD COLUMN request_ref TEXT", "ALTER TABLE pos_service_orders ADD COLUMN diagnosis TEXT NOT NULL DEFAULT ''", "ALTER TABLE pos_service_orders ADD COLUMN technical_report TEXT NOT NULL DEFAULT ''", "ALTER TABLE pos_service_orders ADD COLUMN parts_used TEXT NOT NULL DEFAULT ''", "ALTER TABLE pos_service_orders ADD COLUMN estimated_delivery_at TEXT", "ALTER TABLE pos_service_orders ADD COLUMN customer_authorized INTEGER NOT NULL DEFAULT 0", "ALTER TABLE pos_service_orders ADD COLUMN authorized_at TEXT", "ALTER TABLE pos_service_orders ADD COLUMN repair_completed_at TEXT", "ALTER TABLE pos_service_orders ADD COLUMN delivery_recipient TEXT NOT NULL DEFAULT ''", "ALTER TABLE pos_service_orders ADD COLUMN delivery_document TEXT NOT NULL DEFAULT ''", "ALTER TABLE pos_service_orders ADD COLUMN delivery_notes TEXT NOT NULL DEFAULT ''"]) {
    try { await env.DB.prepare(statement).run(); } catch { /* La columna ya existe. */ }
  }
  await env.DB.prepare("INSERT INTO pos_service_settings (id,technician_commission_percent,updated_by_name,updated_at) VALUES (1,30,'Sistema',?) ON CONFLICT (id) DO NOTHING").bind(now()).run();
  // Compatibilidad: trabajadores creados antes de que el cargo Técnico habilitara reparaciones.
  await env.DB.prepare("UPDATE pos_employees SET is_technician=1, updated_at=? WHERE lower(trim(position)) IN ('técnico','tecnico') AND is_technician=0").bind(now()).run();
  await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_service_orders_client_ref ON pos_service_orders(client_ref) WHERE client_ref IS NOT NULL').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_service_orders_status ON pos_service_orders(status)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_service_payments_order ON pos_service_payments(order_id)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_service_parts_order ON pos_service_parts(order_id)').run();
  await env.DB.prepare('ALTER TABLE pos_returns ADD COLUMN IF NOT EXISTS request_ref TEXT').run();
  await env.DB.prepare('ALTER TABLE pos_returns ADD COLUMN IF NOT EXISTS payment_breakdown TEXT').run();
  await env.DB.prepare('ALTER TABLE pos_returns ADD COLUMN IF NOT EXISTS compensates_id BIGINT').run();
  await env.DB.prepare('ALTER TABLE pos_returns ADD COLUMN IF NOT EXISTS actor_user_id BIGINT').run();
  await env.DB.prepare("ALTER TABLE pos_service_settings ADD COLUMN IF NOT EXISTS commission_mode TEXT NOT NULL DEFAULT 'net_parts'").run();
  await env.DB.prepare("ALTER TABLE pos_service_orders ADD COLUMN IF NOT EXISTS commission_mode TEXT").run();
  await env.DB.prepare('ALTER TABLE pos_returns ADD COLUMN IF NOT EXISTS commission_delta INTEGER NOT NULL DEFAULT 0').run();
  await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_returns_compensation ON pos_returns(business_id,compensates_id) WHERE compensates_id IS NOT NULL').run();
  await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_returns_request ON pos_returns(business_id,source_type,source_id,request_ref) WHERE request_ref IS NOT NULL').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_pos_returns_source ON pos_returns(source_type,source_id)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_pos_returns_created ON pos_returns(created_at DESC)').run();
}
function cookie(request: Request) { return request.headers.get('cookie')?.split(';').map(item => item.trim()).find(item => item.startsWith(`${SESSION}=`))?.slice(SESSION.length + 1); }
async function current(request: Request, db: Pick<typeof env.DB,'prepare'> = env.DB, lock = false) {
  const id = cookie(request); if (!id) return null;
  const row = await db.prepare("SELECT u.id,u.name,u.username,u.role,u.permissions,s.business_id,b.plan AS business_plan FROM pos_sessions s JOIN pos_users u ON u.id=s.user_id AND u.business_id=s.business_id JOIN pos_businesses b ON b.id=s.business_id AND b.status='active' WHERE s.id=? AND s.expires_at>? AND u.disabled_at IS NULL AND (u.employee_id IS NULL OR EXISTS (SELECT 1 FROM pos_employees e WHERE e.business_id=u.business_id AND e.id=u.employee_id AND e.active=1))"+(lock ? ' FOR SHARE OF u,s,b' : '')).bind(id,now()).first<any>();
  if (!row) return null;
  const {business_plan, ...user}=row;
  return { ...user, businessId:Number(row.business_id || 1), demo:business_plan==='demo', permissions:JSON.parse(row.permissions || '[]') };
}
class SessionAccessChanged extends Error {}
async function keepAuthorized(request: Request, db: Pick<typeof env.DB,'prepare'>, actor: {id:number;businessId:number;role:string;permissions:string[]}) {
  const live=await current(request,db,true);
  if (!live || String(live.id)!==String(actor.id) || live.businessId!==actor.businessId || live.role!==actor.role || JSON.stringify(live.permissions)!==JSON.stringify(actor.permissions)) throw new SessionAccessChanged();
}
const sessionReference = (id:string) => createHash('sha256').update(id).digest('hex');
function sessionDevice(request:Request) {
  const agent=request.headers.get('user-agent') || '';
  const os=/iPhone|iPad/.test(agent)?'iOS':/Android/.test(agent)?'Android':/Windows/.test(agent)?'Windows':/Macintosh/.test(agent)?'macOS':/Linux/.test(agent)?'Linux':'';
  const browser=/Edg\//.test(agent)?'Edge':/Firefox\//.test(agent)?'Firefox':/Chrome\//.test(agent)?'Chrome':/Safari\//.test(agent)?'Safari':'';
  return [browser,os].filter(Boolean).join(' · ') || null;
}
async function session(request:Request, userId: number, businessId = 1, db: Pick<typeof env.DB,'prepare'> = env.DB) {
  const id = token(); const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 12).toISOString();
  await db.prepare('INSERT INTO pos_sessions (id, user_id, business_id, expires_at, created_at, device_label) VALUES (?, ?, ?, ?, ?, ?)').bind(id, userId, businessId, expiresAt, now(), sessionDevice(request)).run();
  return `${SESSION}=${id}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=43200`;
}

function canUseCash(user: any) { return user?.role === 'owner' || user?.permissions?.includes('Caja y movimientos'); }
function canUseServices(user: any) { return user?.role === 'owner' || user?.permissions?.includes(servicePermission); }
function canUseReturns(user: any) {
  return user?.role === 'owner'
    || user?.permissions?.includes(returnsPermission)
    || user?.permissions?.includes('Registrar devoluciones');
}
function canRegisterReturns(user: any) { return user?.role === 'owner' || user?.permissions?.includes('Registrar devoluciones'); }
function canReadSales(user: any) {
  return !!user && (user.role === 'owner' || user.permissions?.includes('Ventas'));
}

const salePaymentMethods = ['Efectivo', 'Tarjeta', 'Transferencia'];
const saleAmount = (value: unknown) => {
  const amount = Math.round(Number(value));
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : 0;
};
type SaleReturnRow = { amount: number; payment_method: string; payment_breakdown?: string; items: string };
async function getPriorSaleReturns(db: Pick<typeof env.DB, 'prepare'>, businessId: number, sale: any) {
  const rows = await db.prepare("SELECT amount,payment_method,payment_breakdown,items FROM pos_returns r WHERE business_id=? AND source_type='sale' AND (source_id=? OR source_id=?) AND compensates_id IS NULL AND NOT EXISTS (SELECT 1 FROM pos_returns c WHERE c.business_id=r.business_id AND c.compensates_id=r.id) ORDER BY id")
    .bind(businessId,String(sale.number),String(sale.clientId || sale.number)).all<SaleReturnRow>();
  return rows.results || [];
}

const offlineCostContext = 'ditapos-offline-cost-v1';
function saleCostToken(product: any, businessId: number) {
  if (!/^[a-f0-9]{64}$/i.test(process.env.SERVICE_DEVICE_KEY?.trim() || '') || product.cost == null || product.cost === '') return undefined;
  const cost = Number(product.cost);
  if (!Number.isFinite(cost) || cost < 0) return undefined;
  return encryptDeviceKey(JSON.stringify([String(product.id),cost,Date.now()]),businessId,offlineCostContext);
}

function readSaleCostToken(token: unknown, productId: unknown, businessId: number, soldAt: unknown) {
  if (typeof token !== 'string' || token.length > 240 || !token.startsWith('ditapos-device:v1:')) return null;
  try {
    const [id,cost,issuedAt] = JSON.parse(readDeviceKey(token,businessId,offlineCostContext));
    const elapsed = Date.parse(String(soldAt)) - Number(issuedAt);
    return elapsed >= -300000 && elapsed <= 24*60*60*1000 && id === String(productId) && Number.isFinite(cost) && cost >= 0 ? Number(cost) : null;
  } catch { return null; }
}

function businessPayload<T>(payload: T, actor: any): T {
  const visible = publicFinancialFields(payload,maySeeCost(actor),actor?.role === 'owner');
  if (actor?.role === 'owner' || actor?.permissions?.includes('Punto de venta')) {
    const source = (payload as any)?.businessState?.products;
    if (Array.isArray(source)) visible.businessState.products = visible.businessState.products.map((product:any,index:number)=>
      ({...product, valuationRef:saleCostToken(source[index],actor.businessId || 1)}));
  }
  return visible;
}

function canSeeCashTotals(user: any) { return user?.role === 'owner' || user?.permissions?.includes('Ver indicadores financieros'); }
async function canViewShift(user: any) {
  if (canSeeCashTotals(user)) return true;
  if (!canUseCash(user)) return false;
  const state = await env.DB.prepare('SELECT receipt_settings FROM pos_business_state WHERE business_id=?').bind(user.businessId).first<{receipt_settings: string}>();
  return !receiptSettings(JSON.parse(state?.receipt_settings || '{}')).blindCashClose;
}
function cashMovementVisibility(movements:any[],user:any) {
  if (user?.role==='owner' || user?.permissions?.includes('Ver indicadores financieros')) return movements;
  return movements.filter(movement=>!/^liquidación pagada|^pago de comisión|^compensación #.*liquidación #/i.test(String(movement.reason || '')) && movement.category!=='Compensación de liquidación');
}
function expectedCash(shift: any) {
  return Number(shift.opening_amount) + Number(shift.cash_sales) + Number(shift.repair_cash_income || 0) + Number(shift.cash_entries) - Number(shift.cash_outs);
}
async function activeCashShift(user: any) {
  if (!user) return null;
  const shift = await env.DB.prepare("SELECT * FROM pos_cash_shifts WHERE business_id=? AND status='open' AND parked_at IS NULL ORDER BY id DESC LIMIT 1").bind(user.businessId || 1).first<any>();
  if (!shift) return null;
  if (!await canViewShift(user)) return { id: shift.id, status: shift.status, opened_by_user_id: shift.opened_by_user_id, opened_by_name: shift.opened_by_name, opened_at: shift.opened_at, reconciliationStartedAt: shift.reconciliation_started_at };
  const movements = await env.DB.prepare('SELECT id, shift_id, type, amount, reason, actor_name, created_at, category, reversal_of, (request_id IS NOT NULL AND reversal_of IS NULL) AS reversible FROM pos_cash_movements WHERE shift_id=? ORDER BY id DESC').bind(shift.id).all<any>();
  return { ...shift, reconciliationStartedAt: shift.reconciliation_started_at, movements: cashMovementVisibility(movements.results || [],user) };
}

async function notificationCounts(businessId: number) {
  const row = await env.DB.prepare("SELECT COUNT(*) FILTER (WHERE read_at IS NULL) AS unread, COUNT(*) FILTER (WHERE severity='critical') AS critical, COUNT(*) FILTER (WHERE severity='warning') AS warning FROM pos_notifications WHERE business_id=? AND archived_at IS NULL").bind(businessId).first<{unread:string;critical:string;warning:string}>();
  return {unread:Number(row?.unread||0),critical:Number(row?.critical||0),warning:Number(row?.warning||0)};
}

export async function GET(request: Request) {
  await tables();
  const count = await env.DB.prepare('SELECT COUNT(*) as count FROM pos_users').first<{ count: number }>();
  const url = new URL(request.url);
  const requestedBusinessCode = String(url.searchParams.get('business') || '').trim().toUpperCase();
  let user = await current(request);
  let clearMismatchedSession = false;
  let accessStatus = '';
  // Una sesión de demostración o de otro negocio nunca puede reutilizarse al
  // abrir la URL de un cliente. El enlace determina el negocio y obliga a
  // iniciar sesión allí cuando la cookie actual pertenece a otro espacio.
  if (requestedBusinessCode) {
    const requestedBusiness = await env.DB.prepare("SELECT id,status FROM pos_businesses WHERE code=?").bind(requestedBusinessCode).first<any>();
    if (requestedBusiness) {
      accessStatus = String(requestedBusiness.status || '');
      if (accessStatus !== 'active' || (user && Number(requestedBusiness.id) !== Number(user.businessId))) {
        user = null;
        clearMismatchedSession = true;
      }
    }
  }
  if(url.searchParams.get('resource')==='service-photos'){
    if(!user||!canUseServices(user))return json({error:'Sin permiso.'},403);
    const rows=await env.DB.prepare('SELECT image FROM pos_service_photos WHERE business_id=? AND order_id=? ORDER BY id').bind(user.businessId,Number(url.searchParams.get('orderId'))).all<any>();
    return json({photos:rows.results.map(p=>p.image)});
  }
  if (url.searchParams.get('resource') === 'service-settings') {
    if (!user || user.role !== 'owner') return json({ error: 'Solo el propietario puede configurar comisiones.' }, 403);
    const settings = await env.DB.prepare('SELECT technician_commission_percent,updated_by_name,updated_at FROM pos_service_settings WHERE business_id=?').bind(user.businessId).first<any>();
    const technicians = await env.DB.prepare("SELECT e.id,e.name,e.phone,e.position,COALESCE(c.commission_percent,0) AS commission_percent,(c.technician_id IS NOT NULL) AS has_custom_commission FROM pos_employees e LEFT JOIN pos_service_technician_commissions c ON c.technician_id=e.id WHERE e.business_id=? AND e.is_technician=1 AND e.active=1 ORDER BY e.name").bind(user.businessId).all<any>();
    return json({ settings, technicians: technicians.results || [] });
  }
  if (url.searchParams.get('resource') === 'service-technician-commission') {
    if (!user || !canUseServices(user)) return json({ error: 'No tienes permiso para consultar comisiones.' }, 403);
    const technicianId = Number(url.searchParams.get('technicianId') || 0);
    if (!technicianId) return json({ error: 'Técnico inválido.' }, 400);
    const settings = await env.DB.prepare('SELECT technician_commission_percent FROM pos_service_settings WHERE business_id=?').bind(user.businessId).first<any>();
    const custom = await env.DB.prepare('SELECT commission_percent FROM pos_service_technician_commissions WHERE business_id=? AND technician_id=?').bind(user.businessId,technicianId).first<any>();
    return json({ commissionPercent: user.role==='owner' ? Number(custom?.commission_percent ?? 0) : undefined, hasCustom: Boolean(custom) });
  }
  if (url.searchParams.get('resource') === 'service-technicians') {
    if (!user || !canUseServices(user)) return json({ error: 'No tienes permiso para consultar técnicos.' }, 403);
    const technicians = await env.DB.prepare("SELECT e.id,e.name,e.phone,e.position,COALESCE(c.commission_percent,0) AS commission_percent,(c.technician_id IS NOT NULL) AS has_custom_commission FROM pos_employees e LEFT JOIN pos_service_technician_commissions c ON c.technician_id=e.id WHERE e.business_id=? AND e.is_technician=1 AND e.active=1 ORDER BY e.name").bind(user.businessId).all<any>();
    return json(businessPayload({ technicians: technicians.results || [] },user));
  }
  if (url.searchParams.get('resource') === 'employees') {
    if (!user || user.role !== 'owner') return json({ error: 'Solo el propietario puede consultar trabajadores.' }, 403);
    const employees = await env.DB.prepare('SELECT id,name,phone,document,position,is_technician,active,created_at,updated_at FROM pos_employees WHERE business_id=? ORDER BY active DESC,name').bind(user.businessId).all<any>();
    return json({ employees: employees.results || [] });
  }
  if (url.searchParams.get('resource') === 'technician-ledger') {
    if (!user || user.role !== 'owner') return json({error:'Solo el propietario puede consultar liquidaciones.'},403);
    const from=url.searchParams.get('from')||'', to=url.searchParams.get('to')||'';
    const requestedTimeZone=String(url.searchParams.get('timeZone')||'UTC');
    const timeZone=/^[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+$/.test(requestedTimeZone)&&requestedTimeZone.length<=64?requestedTimeZone:'UTC';
    const ledger=await readLedger(env.DB,from,to,timeZone,user.businessId);
    const settings=await env.DB.prepare('SELECT commission_mode FROM pos_service_settings WHERE business_id=?').bind(user.businessId).first<any>();
    return json({...ledger,commissionMode:settings?.commission_mode || 'net_parts'});

  }
  if (url.searchParams.get('resource') === 'employee-payroll') {
    if (!user || user.role !== 'owner') return json({ error: 'Solo el propietario puede consultar pagos de empleados.' }, 403);
    const from = String(url.searchParams.get('from') || ''), to = String(url.searchParams.get('to') || '');
    const employees = await env.DB.prepare(`SELECT e.id,e.name,e.position,COALESCE(c.commission_percent,0) AS commission_percent,COALESCE(SUM(CASE WHEN o.commission_status IN ('pending','paid') THEN o.commission_amount ELSE 0 END),0) AS commission_total,COUNT(o.id) FILTER (WHERE o.commission_status IN ('pending','paid')) AS repairs_count,COALESCE(SUM(CASE WHEN o.commission_status IN ('pending','paid') THEN o.final_total ELSE 0 END),0) AS repairs_total FROM pos_employees e LEFT JOIN pos_service_technician_commissions c ON c.technician_id=e.id LEFT JOIN pos_service_orders o ON o.business_id=e.business_id AND o.technician_user_id=e.id AND (?='' OR substr(o.commission_settled_at,1,10)>=?) AND (?='' OR substr(o.commission_settled_at,1,10)<=?) WHERE e.business_id=? AND e.active=1 AND e.is_technician=1 GROUP BY e.id,e.name,e.position,c.commission_percent ORDER BY e.name`).bind(from,from,to,to,user.businessId).all<any>();
    return json({ employees: employees.results || [], from, to });
  }
  if (url.searchParams.get('resource') === 'service-commissions') {
    if (!user || user.role !== 'owner') return json({ error: 'Solo el propietario puede consultar liquidaciones.' }, 403);
    const from = String(url.searchParams.get('from') || ''), to = String(url.searchParams.get('to') || '');
    const requestedTimeZone=String(url.searchParams.get('timeZone')||'UTC');
    const timeZone=/^[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+$/.test(requestedTimeZone)&&requestedTimeZone.length<=64?requestedTimeZone:'UTC';
    const commissions = await env.DB.prepare(`SELECT id,order_number,technician_user_id,technician_name,final_total,parts_cost,commission_percent,commission_base,commission_amount,commission_status,commission_settled_at,commission_paid_at FROM pos_service_orders WHERE business_id=? AND commission_status IN ('pending','paid') AND (?='' OR (commission_settled_at::timestamptz AT TIME ZONE ?)::date>=CAST(NULLIF(?,'') AS date)) AND (?='' OR (commission_settled_at::timestamptz AT TIME ZONE ?)::date<=CAST(NULLIF(?,'') AS date)) ORDER BY commission_settled_at DESC`).bind(user.businessId,from,timeZone,from,to,timeZone,to).all<any>();
    return json({ commissions: commissions.results || [] });
  }
  if (url.searchParams.get('resource') === 'my-service-commission') {
    if (!user || !canUseServices(user)) return json({ error: 'No tienes permiso para consultar comisiones.' }, 403);
    const today=now().slice(0,10), owner=user.role==='owner';
    const row=await env.DB.prepare(`SELECT COALESCE(SUM(commission_amount),0) AS total,COALESCE(SUM(CASE WHEN commission_status='pending' THEN commission_amount ELSE 0 END),0) AS pending,COALESCE(SUM(CASE WHEN commission_status='paid' THEN commission_amount ELSE 0 END),0) AS paid,COUNT(*) AS orders_count FROM pos_service_orders WHERE business_id=? AND commission_status IN ('pending','paid') AND substr(commission_settled_at,1,10)=? AND (?=1 OR technician_user_id=?)`).bind(user.businessId,today,owner?1:0,user.id).first<any>();
    return json({ summary: row || {total:0,pending:0,paid:0,orders_count:0} });
  }
  if (url.searchParams.get('resource') === 'inventory-suppliers') {
    if (!user || (user.role !== 'owner' && (!user.permissions?.includes('Inventario') || !user.permissions?.includes('Recibir mercancía')))) return json({error:'No tienes permiso para consultar proveedores.'},403);
    const suppliers = await env.DB.prepare('SELECT id,name,contact,archived FROM pos_inventory_suppliers WHERE business_id=? AND (archived=false OR ?=true) ORDER BY name LIMIT 500').bind(user.businessId,user.role==='owner').all<any>();
    const requested = url.searchParams.get('supplier') || '';
    const receipts = requested && user.role === 'owner' ? await env.DB.prepare('SELECT id,reference,notes,actor_name,created_at FROM pos_inventory_receipts WHERE business_id=? AND (lower(supplier)=lower(?) OR supplier_id=(SELECT id FROM pos_inventory_suppliers WHERE business_id=? AND name_key=?)) ORDER BY id DESC LIMIT 100').bind(user.businessId,requested,user.businessId,requested.toLocaleLowerCase('es')).all<any>() : null;
    return json({suppliers:suppliers.results,receipts:receipts?.results || []});
  }
  if (url.searchParams.get('resource') === 'inventory-units') {
    if (!user || (user.role !== 'owner' && (!user.permissions?.includes('Inventario') || !user.permissions?.includes('Consultar movimientos de inventario')))) return json({error:'No tienes permiso para consultar unidades.'},403);
    const productId = url.searchParams.get('productId') || '';
    if (!productId) return json({error:'Selecciona un producto.'},400);
    const query = String(url.searchParams.get('query') || '').trim().slice(0,80).toUpperCase();
    const status = url.searchParams.get('status') || '';
    const offset = Math.max(0,Math.min(2147483600,Math.floor(Number(url.searchParams.get('page')) || 0) * 30));
    const showCost = user.role === 'owner' || user.permissions?.includes('Ver costos y márgenes');
    const result = await env.DB.prepare("SELECT id,identifier,secondary_identifier,status,supplier,received_at,sale_number,CASE WHEN ? THEN unit_cost END AS unit_cost FROM pos_inventory_units WHERE business_id=? AND product_id=? AND (?='' OR status=?) AND (?='' OR strpos(identifier,?)>0 OR strpos(COALESCE(secondary_identifier,''),?)>0) ORDER BY id DESC LIMIT 31 OFFSET ?").bind(showCost,user.businessId,productId,status,status,query,query,query,offset).all<any>();
    return json({units:result.results.slice(0,30),hasMore:result.results.length>30});
  }
  if (url.searchParams.get('resource') === 'inventory-movements') {
    if (!user || (user.role !== 'owner' && (!user.permissions?.includes('Inventario') || !user.permissions?.includes('Consultar movimientos de inventario')))) return json({error:'No tienes permiso para consultar movimientos.'},403);
    const productId = url.searchParams.get('productId') || '';
    const [query, kind, actor, from, to] = ['query','kind','actor','from','to'].map(key=>String(url.searchParams.get(key) || '').trim().slice(0,160));
    const offset = Math.max(0,Math.min(2147483600,Math.floor(Number(url.searchParams.get('page')) || 0) * 30));
    const result = await env.DB.prepare(`SELECT * FROM (
      SELECT 'a-'||id AS id,product_id,product_name,kind,before_stock,after_stock,reason,actor_name,created_at FROM pos_inventory_adjustments WHERE business_id=?
      UNION ALL
      SELECT 's-'||id,product_id,product_name,CASE WHEN source_id IS NULL THEN 'Consumo de repuesto' ELSE 'Retorno de repuesto' END,before_stock,after_stock,'Orden #'||order_id||' · '||reason,actor_name,created_at FROM pos_service_stock_movements WHERE business_id=?
      UNION ALL
      SELECT 'r-'||r.id||'-'||(item->>'productId'),item->>'productId',item->>'name','Recepción',(item->>'before')::integer,(item->>'after')::integer,concat_ws(' · ',NULLIF(r.supplier,''),NULLIF(r.reference,''),NULLIF(r.notes,'')),r.actor_name,r.created_at FROM pos_inventory_receipts r CROSS JOIN LATERAL jsonb_array_elements(r.items::jsonb) AS item WHERE r.business_id=?
      ) AS journal WHERE (?='' OR product_id=?) AND (?='' OR strpos(lower(product_name),lower(?))>0) AND (?='' OR kind=?) AND (?='' OR strpos(lower(actor_name),lower(?))>0)
      AND (?='' OR substr(created_at,1,10)>=?) AND (?='' OR substr(created_at,1,10)<=?)
      ORDER BY created_at DESC,id DESC LIMIT 31 OFFSET ?`).bind(user.businessId,user.businessId,user.businessId,productId,productId,query,query,kind,kind,actor,actor,from,from,to,to,offset).all<any>();
    return json({movements:result.results.slice(0,30),hasMore:result.results.length>30});
  }
  if (url.searchParams.get('resource') === 'service-device-key') {
    if (user?.role !== 'owner') return json({ error: 'Solo el propietario puede consultar la clave del equipo.' }, 403);
    const id = Number(url.searchParams.get('orderId'));
    if (!Number.isSafeInteger(id) || id < 1) return json({ error: 'Orden no válida.' }, 400);
    const result = await env.DB.transaction(async db => {
      const order = await db.prepare('SELECT device_password FROM pos_service_orders WHERE business_id=? AND id=? FOR UPDATE').bind(user.businessId,id).first<any>();
      if (!order) return null;
      const stored = String(order.device_password || '');
      const value = readDeviceKey(stored, user.businessId);
      if (stored && stored === value) await db.prepare('UPDATE pos_service_orders SET device_password=? WHERE business_id=? AND id=?').bind(encryptDeviceKey(value,user.businessId),user.businessId,id).run();
      await db.prepare('INSERT INTO pos_admin_activity (business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,?,?)').bind(user.businessId,user.id,id,'view-device-key',now()).run();
      return { value };
    }).catch(() => undefined);
    if (result === undefined) return json({ error: 'No fue posible recuperar la clave del equipo.' }, 503);
    if (!result) return json({ error: 'No encontramos esa orden.' }, 404);
    return json(result, 200, { 'Cache-Control': 'no-store' });
  }
  if (url.searchParams.get('resource') === 'service-customers') {
    if (!user || !canUseServices(user)) return json({error:'No tienes permiso para consultar clientes de taller.'},403);
    const search = String(url.searchParams.get('search') || '').trim().slice(0,100);
    if (search.length < 3) return json({customers:[]});
    const query = search.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
    const digits = search.replace(/[^0-9]/g,'');
    const result = await env.DB.prepare(`
      WITH matches AS (
        SELECT id, customer_name AS name, customer_phone AS phone, customer_document AS document,
          COALESCE(NULLIF(lower(regexp_replace(customer_document,'[^[:alnum:]]','','g')),''),
                   NULLIF(regexp_replace(customer_phone,'[^0-9]','','g'),''),
                   lower(customer_name)) AS customer_key
        FROM pos_service_orders
        WHERE business_id=? AND (
          strpos(translate(lower(customer_name),'áéíóúüñ','aeiouun'),?)>0
          OR strpos(lower(customer_document),?)>0
          OR (length(?)>=3 AND (strpos(regexp_replace(customer_phone,'[^0-9]','','g'),?)>0
             OR strpos(regexp_replace(customer_document,'[^0-9]','','g'),?)>0))
        )
      ), unique_matches AS (
        SELECT DISTINCT ON (customer_key) id, name, phone, document
        FROM matches ORDER BY customer_key,id DESC
      )
      SELECT name,phone,document FROM unique_matches ORDER BY id DESC LIMIT 8
    `).bind(user.businessId,query,query,digits,digits,digits).all();
    return json({customers:result.results},200,{'Cache-Control':'no-store'});
  }
  if (url.searchParams.get('resource') === 'service-orders') {
    if (!user || !canUseServices(user)) return json({ error: 'No tienes permiso para consultar las órdenes de servicio.' }, 403);
    const search = String(url.searchParams.get('search') || '').trim().toLowerCase();
    const status = String(url.searchParams.get('status') || '').trim();
    const from = String(url.searchParams.get('from') || '').trim();
    const to = String(url.searchParams.get('to') || '').trim();
    const result = await env.DB.prepare(`SELECT o.*,
      COALESCE((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM pos_service_stock_movements m WHERE m.business_id=o.business_id AND m.order_id=o.id), '[]'::jsonb) AS stock_movements,
      COALESCE((SELECT SUM(p.amount) FROM pos_service_payments p WHERE p.business_id=o.business_id AND p.order_id=o.id), 0) AS paid_total,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.id,'kind',p.kind,'payment_method',p.payment_method,'amount',p.amount,'actor_name',p.actor_name,'created_at',p.created_at) ORDER BY p.created_at) FROM pos_service_payments p WHERE p.business_id=o.business_id AND p.order_id=o.id), '[]'::jsonb) AS payments,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',sp.id,'amount',sp.amount,'payment_method',sp.payment_method,'supplier',sp.supplier,'note',sp.note,'actor_name',sp.actor_name,'created_at',sp.created_at) ORDER BY sp.id) FROM pos_service_parts sp WHERE sp.business_id=o.business_id AND sp.order_id=o.id), '[]'::jsonb) AS parts,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',e.id,'event_type',e.event_type,'from_status',e.from_status,'to_status',e.to_status,'note',e.note,'actor_name',e.actor_name,'created_at',e.created_at) ORDER BY e.created_at DESC) FROM pos_service_order_events e WHERE e.business_id=o.business_id AND e.order_id=o.id), '[]'::jsonb) AS events
      FROM pos_service_orders o
      WHERE o.business_id=?
        AND (? = '' OR lower(o.order_number || ' ' || o.customer_name || ' ' || o.customer_phone || ' ' || o.device_brand || ' ' || o.device_model || ' ' || o.device_identifier) LIKE '%' || ? || '%')
        AND (? = '' OR o.status = ?)
        AND (? = '' OR substr(o.created_at,1,10) >= ?)
        AND (? = '' OR substr(o.created_at,1,10) <= ?)
      ORDER BY o.id DESC LIMIT 500`).bind(user.businessId, search, search, status, status, from, from, to, to).all<any>();
    const orders = (result.results || []).map(({ device_password, ...order }) => ({
      ...order, has_device_key: Boolean(device_password),
      parts: maySeeCost(user) ? order.parts : [],
      events: user.role === 'owner' ? order.events : order.events.filter((event:any)=>!['Liquidación','Ajuste de comisión por devolución','Pago de comisión','Compensación de devolución'].includes(event.event_type)),
    }));
    return json(businessPayload({ orders },user));
  }
  if (url.searchParams.get('resource') === 'sale-return-context') {
    if (!user || !canUseReturns(user)) return json({ error: 'No tienes permiso para consultar devoluciones.' }, 403);
    const number = url.searchParams.get('number')?.trim() || '';
    if (!number || number.length > 120) return json({ error: 'Selecciona un comprobante válido.' }, 400);
    const state = await env.DB.prepare('SELECT sales FROM pos_business_state WHERE business_id=?')
      .bind(user.businessId).first<{ sales: string }>();
    const sales = JSON.parse(state?.sales || '[]');
    const sale = sales.find((entry: { number?: string; status?: string }) => entry.number === number && entry.status !== 'voided');
    if (!sale) return json({ error: 'La venta no está disponible para devoluciones.' }, 404);
    const prior = await getPriorSaleReturns(env.DB, user.businessId, sale);
    const quantities = new Map<string, number>();
    const unitIds = new Set<string>();
    let refunded = 0;
    for (const record of prior) {
      refunded += saleAmount(record.amount);
      for (const line of JSON.parse(record.items || '[]')) {
        const id = String(line.id);
        quantities.set(id, (quantities.get(id) || 0) + saleAmount(line.qty));
        if (Array.isArray(line.unitIds)) for (const unitId of line.unitIds) unitIds.add(String(unitId));
      }
    }
    return json({ refunded, quantities: Object.fromEntries(quantities), unitIds: [...unitIds] });
  }
  if (url.searchParams.get('resource') === 'returns-dashboard') {
    if (!user || !canUseReturns(user)) return json({ error: 'No tienes permiso para gestionar devoluciones.' }, 403);
    const [orders, state, returns] = await Promise.all([
      env.DB.prepare(`SELECT o.id,o.order_number,o.customer_name,o.customer_phone,o.device_brand,o.device_model,o.status,o.final_total,o.estimated_total,
        COALESCE((SELECT SUM(amount) FROM pos_service_payments p WHERE p.business_id=o.business_id AND p.order_id=o.id),0) AS paid_total,
        COALESCE((SELECT SUM(CASE WHEN r.compensates_id IS NULL THEN r.amount ELSE -r.amount END) FROM pos_returns r WHERE r.business_id=o.business_id AND r.source_type='service_order' AND r.source_id=o.id::text),0) AS returned_total
        FROM pos_service_orders o
        WHERE o.business_id=?
          AND COALESCE((SELECT SUM(amount) FROM pos_service_payments p WHERE p.business_id=o.business_id AND p.order_id=o.id),0) > COALESCE((SELECT SUM(CASE WHEN r.compensates_id IS NULL THEN r.amount ELSE -r.amount END) FROM pos_returns r WHERE r.business_id=o.business_id AND r.source_type='service_order' AND r.source_id=o.id::text),0)
        ORDER BY o.id DESC LIMIT 300`).bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT products,sales,categories,receipt_settings,updated_at FROM pos_business_state WHERE business_id=?').bind(user.businessId).first<any>(),
      env.DB.prepare('SELECT r.*, EXISTS (SELECT 1 FROM pos_returns c WHERE c.business_id=r.business_id AND c.compensates_id=r.id) AS compensated FROM pos_returns r WHERE business_id=? ORDER BY created_at DESC LIMIT 300').bind(user.businessId).all<any>(),
    ]);
    const safeParse = (value: string, fallback: any) => { try { return JSON.parse(value || ''); } catch { return fallback; } };
    return json(businessPayload({
      serviceOrders: orders.results || [],
      sales: safeParse(state?.sales, []).filter((sale: any) => sale.status !== 'voided'),
      returns: (returns.results || []).map((item: any) => ({ ...item, items: safeParse(item.items, []) })),
    },user));
  }
  if (url.searchParams.get('resource') === 'business-report-export') {
    if (!user || (user.role !== 'owner' && (!user.permissions?.includes('Reportes') || !user.permissions?.includes('Exportar reportes')))) {
      return json({error:'No tienes permiso para exportar reportes.'},403);
    }
    return json({businessId:user.businessId});
  }
  if (url.searchParams.get('resource') === 'business-report') {
    if (!user || (user.role !== 'owner' && !user.permissions?.includes('Reportes'))) {
      return json({error:'No tienes permiso para consultar reportes.'},403);
    }
    const periods=reportPeriods(url.searchParams.get('from') || '',url.searchParams.get('to') || '');
    if (!periods) return json({error:'Selecciona un rango válido de hasta 366 días.'},400);
    const owner=user.role==='owner';
    try {
      return json(await readBusinessReport(env.DB,user.businessId,periods,{
        costs:owner || Boolean(user.permissions?.includes('Ver costos y márgenes')),
        financial:owner || Boolean(user.permissions?.includes('Ver indicadores financieros')),
        technicians:owner,
        export:owner || Boolean(user.permissions?.includes('Exportar reportes')),
      }));
    } catch {
      return json({error:'No se pudo cargar el reporte. Inténtalo de nuevo.'},500);
    }
  }
  if (url.searchParams.get('resource') === 'returns-report') {
    if (!user || (user.role !== 'owner' && (!user.permissions?.includes('Reportes') || !maySeeCost(user)))) return json({error:'No tienes permiso para consultar ajustes de costos.'},403);
    const from = String(url.searchParams.get('from') || ''), to = String(url.searchParams.get('to') || '');
    if ([from,to].some(date=>date && !/^\d{4}-\d{2}-\d{2}$/.test(date))) return json({error:'Rango inválido.'},400);
    const rows = await env.DB.prepare(`SELECT r.source_type,r.source_number,r.source_id,r.amount,r.items,
      COALESCE(o.restock,r.restock) AS original_restock,r.compensates_id
      FROM pos_returns r LEFT JOIN pos_returns o ON o.business_id=r.business_id AND o.id=r.compensates_id
      WHERE r.business_id=?
        AND (?='' OR (r.created_at::timestamptz AT TIME ZONE 'America/Bogota')::date >= NULLIF(?,'')::date)
        AND (?='' OR (r.created_at::timestamptz AT TIME ZONE 'America/Bogota')::date <= NULLIF(?,'')::date)`).bind(user.businessId,from,from,to,to).all();
    const voidStock = await env.DB.prepare(`SELECT request_id,product_id,after_stock-before_stock AS quantity
      FROM pos_inventory_adjustments WHERE business_id=? AND kind='Anulación' AND request_id LIKE 'void:%'
        AND (?='' OR (created_at::timestamptz AT TIME ZONE 'America/Bogota')::date >= NULLIF(?,'')::date)
        AND (?='' OR (created_at::timestamptz AT TIME ZONE 'America/Bogota')::date <= NULLIF(?,'')::date)`).bind(user.businessId,from,from,to,to).all();
    return json({returns:rows.results,voidStock:voidStock.results});
  }
  if (url.searchParams.get('resource') === 'service-summary') {
    if (!user || user.role !== 'owner') return json({ error: 'Solo el propietario puede consultar resultados de reparaciones.' }, 403);
    const from = String(url.searchParams.get('from') || ''), to = String(url.searchParams.get('to') || '');
    const row = await env.DB.prepare(`SELECT COUNT(DISTINCT o.id) AS orders_count,
      COALESCE((SELECT SUM(sp.amount) FROM pos_service_payments sp WHERE sp.business_id=?
        AND (?='' OR (sp.created_at::timestamptz AT TIME ZONE 'America/Bogota')::date >= NULLIF(?,'')::date)
        AND (?='' OR (sp.created_at::timestamptz AT TIME ZONE 'America/Bogota')::date <= NULLIF(?,'')::date)),0) AS income,
      COALESCE((SELECT SUM(parts_cost) FROM pos_service_orders so WHERE so.business_id=? AND (?='' OR substr(so.created_at,1,10)>=?) AND (?='' OR substr(so.created_at,1,10)<=?)),0) AS parts_cost,
      COALESCE((SELECT SUM(GREATEST(final_total-COALESCE((SELECT SUM(amount) FROM pos_service_payments sp WHERE sp.business_id=so.business_id AND sp.order_id=so.id),0),0)) FROM pos_service_orders so WHERE so.business_id=? AND so.status NOT IN ('Cancelado','Sin reparación') AND (?='' OR substr(so.created_at,1,10)>=?) AND (?='' OR substr(so.created_at,1,10)<=?)),0) AS pending,
      COALESCE((SELECT SUM(so.commission_amount - COALESCE((SELECT SUM(r.commission_delta) FROM pos_returns r
        WHERE r.business_id=so.business_id AND r.source_type='service_order' AND r.source_id=so.id::text),0))
        FROM pos_service_orders so WHERE so.business_id=? AND commission_status IN ('pending','paid')
        AND (?='' OR (so.commission_settled_at::timestamptz AT TIME ZONE 'America/Bogota')::date >= NULLIF(?,'')::date)
        AND (?='' OR (so.commission_settled_at::timestamptz AT TIME ZONE 'America/Bogota')::date <= NULLIF(?,'')::date)),0)
      + COALESCE((SELECT SUM(r.commission_delta) FROM pos_returns r WHERE r.business_id=?
        AND (?='' OR (r.created_at::timestamptz AT TIME ZONE 'America/Bogota')::date >= NULLIF(?,'')::date)
        AND (?='' OR (r.created_at::timestamptz AT TIME ZONE 'America/Bogota')::date <= NULLIF(?,'')::date)),0) AS technician_commissions
      FROM pos_service_orders o LEFT JOIN pos_service_payments p ON p.business_id=o.business_id AND p.order_id=o.id
      WHERE o.business_id=? AND (?='' OR substr(o.created_at,1,10)>=?) AND (?='' OR substr(o.created_at,1,10)<=?)`).bind(user.businessId,from,from,to,to,user.businessId,from,from,to,to,user.businessId,from,from,to,to,user.businessId,from,from,to,to,user.businessId,from,from,to,to,user.businessId,from,from,to,to).first<any>();
    const payroll = await env.DB.prepare(`SELECT
      COALESCE((SELECT SUM(total) FROM pos_technician_settlements WHERE business_id=? AND paid_at IS NOT NULL
        AND (?='' OR (paid_at::timestamptz AT TIME ZONE 'America/Bogota')::date>=NULLIF(?,'')::date)
        AND (?='' OR (paid_at::timestamptz AT TIME ZONE 'America/Bogota')::date<=NULLIF(?,'')::date)),0) AS settlement_paid,
      COALESCE((SELECT SUM(amount) FROM pos_technician_settlement_compensations WHERE business_id=?
        AND (?='' OR (created_at::timestamptz AT TIME ZONE 'America/Bogota')::date>=NULLIF(?,'')::date)
        AND (?='' OR (created_at::timestamptz AT TIME ZONE 'America/Bogota')::date<=NULLIF(?,'')::date)),0) AS settlement_recovered`)
      .bind(user.businessId,from,from,to,to,user.businessId,from,from,to,to).first<any>();
    return json({summary:{...row,...payroll}});
  }
  if (url.searchParams.get('resource') === 'admin-access') {
    if (user?.role !== 'owner') return json({error:'Se requiere una sesión de propietario.'},403);
    const [sessions,activity] = await Promise.all([
      env.DB.prepare("SELECT s.id,s.created_at,s.expires_at,s.device_label,u.name,u.username FROM pos_sessions s JOIN pos_users u ON u.business_id=s.business_id AND u.id=s.user_id WHERE s.business_id=? AND s.expires_at>? ORDER BY s.created_at DESC").bind(user.businessId,now()).all<{id:string;created_at:string;expires_at:string;device_label:string|null;name:string;username:string}>(),
      env.DB.prepare('SELECT id,actor_id,target_id,action,created_at FROM pos_admin_activity WHERE business_id=? ORDER BY id DESC LIMIT 100').bind(user.businessId).all(),
    ]);
    return json({sessions:sessions.results.map(({id,...row})=>({...row,reference:sessionReference(id),current:id===cookie(request)})),activity:activity.results});
  }
  if (url.searchParams.get('resource') === 'backup') {
    if (!user || user.role !== 'owner') return json({ error: 'Solo el propietario puede descargar respaldos.' }, 403);
    const [users, employees, notifications, shifts, movements, businessState, syncedSales, serviceOrders, serviceEvents, servicePayments, serviceParts, serviceSettings, serviceTechnicianCommissions, technicianSettlements, technicianSettlementItems, servicePhotos, returns] = await Promise.all([
      env.DB.prepare('SELECT id, name, username, role, permissions, created_at FROM pos_users WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT * FROM pos_employees WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT id, type, severity, message, actor_name, entity_type, entity_id, details, created_at, read_at FROM pos_notifications WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT * FROM pos_cash_shifts WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT id, shift_id, type, amount, reason, actor_name, created_at FROM pos_cash_movements WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT id, products, sales, categories, receipt_settings, category_catalog_version, updated_at FROM pos_business_state WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT client_id, sale_number, payload, synced_at FROM pos_synced_sales WHERE business_id=? ORDER BY synced_at').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT * FROM pos_service_orders WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT * FROM pos_service_order_events WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT * FROM pos_service_payments WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT * FROM pos_service_parts WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT * FROM pos_service_settings WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT * FROM pos_service_technician_commissions WHERE business_id=? ORDER BY technician_id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT * FROM pos_technician_settlements WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT * FROM pos_technician_settlement_items WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT * FROM pos_service_photos WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
      env.DB.prepare('SELECT * FROM pos_returns WHERE business_id=? ORDER BY id').bind(user.businessId).all<any>(),
    ]);
    const createdAt = now();
    const backup = { format: 'cellhouse-pos-backup', version: 7, createdAt, data: { users: users.results || [], employees: employees.results || [], notifications: notifications.results || [], cashShifts: shifts.results || [], cashMovements: movements.results || [], businessState: businessState.results || [], syncedSales: syncedSales.results || [], serviceOrders: (serviceOrders.results || []).map(({ device_password, ...order }: any) => order), serviceEvents: serviceEvents.results || [], servicePayments: servicePayments.results || [], serviceParts: serviceParts.results || [], serviceSettings: serviceSettings.results || [], serviceTechnicianCommissions: serviceTechnicianCommissions.results || [], technicianSettlements: technicianSettlements.results || [], technicianSettlementItems: technicianSettlementItems.results || [], servicePhotos:servicePhotos.results||[], returns:returns.results||[] } };
    const stamp = createdAt.slice(0, 19).replace(/[:T]/g, '-');
    return new Response(JSON.stringify(backup, null, 2), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="ditaessencepos-respaldo-${stamp}.json"`, 'Cache-Control': 'no-store' } });
  }
  if (url.searchParams.get('resource') === 'cash-closures') {
    if (!user || user.role !== 'owner') return json({ error: 'Solo el propietario puede consultar los cierres de caja.' }, 403);
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    const closures = await env.DB.prepare(`SELECT s.id, s.opening_amount, s.cash_sales, s.card_sales, s.transfer_sales, s.other_sales, s.repair_cash_income, s.repair_card_income, s.repair_transfer_income, s.sales_count, s.units_sold, s.cash_entries, s.cash_outs, s.expected_amount, s.counted_amount, s.difference, s.opened_by_name, s.opened_at, s.closed_by_name, s.closed_at, s.close_observation,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'type', m.type, 'amount', m.amount, 'reason', m.reason, 'actor_name', m.actor_name, 'created_at', m.created_at, 'category', m.category, 'reversal_of', m.reversal_of) ORDER BY m.created_at) FROM pos_cash_movements m WHERE m.shift_id=s.id), '[]'::jsonb) AS movements
      FROM pos_cash_shifts s
      WHERE s.business_id=? AND s.status='closed'
        AND (? = '' OR substr(s.closed_at, 1, 10) >= ?)
        AND (? = '' OR substr(s.closed_at, 1, 10) <= ?)
      ORDER BY s.closed_at DESC
      LIMIT 200`).bind(user.businessId, from, from, to, to).all<any>();
    return json({ closures: closures.results || [] });
  }
  if (url.searchParams.get('view') === 'notifications') {
    if (user?.role !== 'owner') return json({error:'Solo el propietario puede consultar notificaciones.'},403);
    const filter = url.searchParams.get('filter') || '';
    const archived = filter === 'archived';
    const rawDay = url.searchParams.get('day') || '';
    const day = /^\d{4}-\d{2}-\d{2}$/.test(rawDay) && Number.isFinite(Date.parse(rawDay)) ? rawDay : '';
    const page = Math.max(1, Math.min(100000, Math.trunc(Number(url.searchParams.get('page')) || 1)));
    const conditions = ['business_id=?', archived ? 'archived_at IS NOT NULL' : 'archived_at IS NULL'];
    const args: unknown[] = [user.businessId];
    if (filter==='unread') conditions.push('read_at IS NULL');
    if (['critical','warning','info'].includes(filter)) { conditions.push('severity=?'); args.push(filter); }
    if (day) {
      const from = new Date(day+'T05:00:00.000Z');
      conditions.push('created_at>=? AND created_at<?');
      args.push(from.toISOString(),new Date(from.getTime()+86400000).toISOString());
    }
    const where = conditions.join(' AND ');
    const [items,total,counts,preferences] = await Promise.all([
      env.DB.prepare(`SELECT id,type,severity,message,actor_name,entity_type,entity_id,created_at,read_at FROM pos_notifications WHERE ${where} ORDER BY id DESC LIMIT 20 OFFSET ?`).bind(...args,(page-1)*20).all(),
      env.DB.prepare(`SELECT COUNT(*) AS total FROM pos_notifications WHERE ${where}`).bind(...args).first(),
      notificationCounts(user.businessId),
      notificationSettings(env.DB,user.businessId),
    ]);
    return json({items:items.results,total:Number((total as {total:string})?.total||0),counts,preferences});
  }
  const workers = user?.role === 'owner' ? await env.DB.prepare("SELECT id, name, username, role, permissions, employee_id, disabled_at FROM pos_users WHERE business_id=? AND role='worker' ORDER BY name").bind(user.businessId).all<any>() : null;
  if (user?.role === 'owner') await scanNotificationIncidents(user.businessId).catch(()=>{});
  const notifications = user?.role === 'owner' ? await notificationCounts(user.businessId) : null;
  const knownState = url.searchParams.get('knownState') || '';
  function workspaceTag(updatedAt: string) {
    return createHash('sha256').update(JSON.stringify([user.businessId, user.id, user.role, user.permissions, updatedAt])).digest('hex');
  }
  const revision = user && /^[a-f0-9]{64}$/.test(knownState)
    ? await env.DB.prepare('SELECT updated_at FROM pos_business_state WHERE business_id=?').bind(user.businessId).first<{ updated_at: string }>()
    : null;
  const unchanged = Boolean(user && revision && workspaceTag(revision.updated_at) === knownState);
  const state = user && !unchanged ? await env.DB.prepare('SELECT products, sales, categories, category_preferences, receipt_settings, category_catalog_version, updated_at FROM pos_business_state WHERE business_id=?').bind(user.businessId).first<any>() : null;
  const workspaceVersion = unchanged ? knownState : state ? workspaceTag(state.updated_at) : undefined;
  return json(businessPayload({ initialized: Number(count?.count || 0) > 0, setupProtected: Boolean(SETUP_TOKEN), accessStatus, user, workers: workers?.results.map(worker => ({ ...worker, permissions: JSON.parse(worker.permissions || '[]') })) || [], notificationCounts: notifications, cashShift: await activeCashShift(user), workspaceVersion, businessState: state ? { products: JSON.parse(state.products || '[]'), sales: canReadSales(user) ? JSON.parse(state.sales || '[]') : [], categories: Number(state.category_catalog_version || 0) >= 1 ? JSON.parse(state.categories || '[]') : [], categoryPreferences: JSON.parse(state.category_preferences || '{}'), receiptSettings: receiptSettings(JSON.parse(state.receipt_settings || '{}')), updatedAt: state.updated_at } : null }, user), 200, clearMismatchedSession ? { 'Set-Cookie': `${SESSION}=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0` } : {});
}
export async function POST(request: Request) {
  try {
  let body: unknown;
  try { body = await request.json(); } catch { return json({ error: 'Solicitud JSON inválida.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
    !('action' in body) || typeof body.action !== 'string' || !body.action) {
    return json({ error: 'Selecciona una acción válida.' }, 400);
  }
  await tables();
  const data = body as { action: string; [key: string]: any };
  const limited = limitPublicAction(request, String(data?.action || '')); if (limited) return limited;
  if (data.action !== 'login' && recoveryActions.has(data.action) &&
      (String(data.businessCode || '').trim().toLowerCase()===TECH_DEMO_CODE || (await current(request))?.demo)) {
    return json({ ok:true,simulated:true });
  }
  if (data.action === 'provision-business') {
    if (!provisionAuthorized(request)) return json({ error: 'No autorizado.' }, 401);
    const businessCode = String(data.businessCode || '').trim().toUpperCase().slice(0, 40);
    const businessName = String(data.businessName || '').trim().slice(0, 100);
    const ownerName = String(data.ownerName || '').trim().slice(0, 100);
    const username = String(data.username || '').trim().toLowerCase().slice(0, 60);
    const password = String(data.password || '');
    if (!/^[A-Z0-9-]{6,40}$/.test(businessCode) || !businessName || !ownerName || !username || password.length < 8) return json({ error: 'Datos de activación inválidos.' }, 400);
    const created = await env.DB.transaction(async db => {
      const existing = await db.prepare('SELECT id FROM pos_businesses WHERE code=?').bind(businessCode).first<any>();
      if (existing) return null;
      const insertBusiness = () => db.prepare("INSERT INTO pos_businesses (code,name,status,plan,created_at,updated_at) VALUES (?,?,'active','monthly',?,?) ON CONFLICT (id) DO NOTHING RETURNING id")
        .bind(businessCode,businessName,now(),now()).first<{ id: number }>();
      let business = await insertBusiness();
      // The demo reserves its ID explicitly without advancing the PostgreSQL sequence.
      if (!business) business = await insertBusiness();
      const businessId = Number(business?.id);
      if (!businessId) throw new Error('No fue posible crear el negocio.');
      const owner = await db.prepare("INSERT INTO pos_users (business_id,name,username,email,password_hash,role,permissions,created_at) VALUES (?,?,?,?,?,'owner','[]',?) RETURNING id").bind(businessId,ownerName,username,String(data.ownerEmail || '').trim().toLowerCase(),await hashPassword(password),now()).first<any>();
      await db.prepare('INSERT INTO pos_business_state (id,business_id,products,sales,categories,receipt_settings,category_catalog_version,updated_at) VALUES (?,?,?,?,?,?,1,?)').bind(businessId,businessId,'[]','[]','[]',JSON.stringify({ ...DEFAULT_RECEIPT_SETTINGS, businessName }),now()).run();
      await db.prepare("INSERT INTO pos_service_settings (id,business_id,technician_commission_percent,updated_by_name,updated_at) VALUES (?, ?, 30, 'Sistema', ?) ON CONFLICT (id) DO NOTHING").bind(businessId,businessId,now()).run();
      return { businessId, ownerId: Number(owner?.id) };
    });
    if (!created) return json({ error: 'Esta invitación ya fue usada.' }, 409);
    const origin = new URL(request.url).origin;
    return json({ ok: true, accessUrl: `${origin}/?business=${encodeURIComponent(businessCode)}` }, 201);
  }
  if (data.action === 'set-business-status') {
    if (!provisionAuthorized(request)) return json({ error: 'No autorizado.' }, 401);
    const businessCode = String(data.businessCode || '').trim().toUpperCase().slice(0, 40);
    const status = String(data.status || '').trim().toLowerCase();
    if (!/^[A-Z0-9-]{6,40}$/.test(businessCode) || !['active','suspended'].includes(status)) return json({ error: 'Datos de estado inválidos.' }, 400);
    const result = await env.DB.prepare('UPDATE pos_businesses SET status=?,updated_at=? WHERE code=?').bind(status,now(),businessCode).run();
    if (!result.meta.changes) return json({ error: 'No encontramos el negocio indicado.' }, 404);
    return json({ ok: true, businessCode, status });
  }
  if (data.action === 'account-recovery-request') {
    const email = String(data.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Escribe el correo registrado.' }, 400);
    const rows = await env.DB.prepare("SELECT u.id,u.business_id,u.username,b.code AS business_code FROM pos_users u JOIN pos_businesses b ON b.id=u.business_id WHERE lower(u.email)=? AND u.role='owner' AND b.status='active' AND b.plan<>'demo'").bind(email).all<any>();
    for (const user of rows.results || []) { const code = String(randomInt(100000,1000000)); await env.DB.prepare('DELETE FROM pos_password_reset_tokens WHERE user_id=? AND business_id=?').bind(user.id,user.business_id).run(); await env.DB.prepare('INSERT INTO pos_password_reset_tokens (business_id,user_id,code_hash,expires_at,created_at) VALUES (?,?,?,?,?)').bind(user.business_id,user.id,await hashPassword(code),new Date(Date.now()+15*60*1000).toISOString(),now()).run(); await sendRecoveryEmail(email,user.username,user.business_code,code); }
    return json({ ok:true, message:'Si el correo coincide, recibirás tu usuario y un código de recuperación.' });
  }
  if (data.action === 'account-recovery-confirm') {
    const email = String(data.email || '').trim().toLowerCase(); const code = String(data.code || '').trim(); const password = String(data.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(code) || password.length < 12 || password.length > 128) return json({ error:'Completa el correo, código de 6 dígitos y una contraseña de 12 a 128 caracteres.' },400);
    const tokens = await env.DB.prepare("SELECT t.*,u.username,b.code AS business_code FROM pos_password_reset_tokens t JOIN pos_users u ON u.id=t.user_id AND u.business_id=t.business_id JOIN pos_businesses b ON b.id=t.business_id WHERE lower(u.email)=? AND t.used_at IS NULL AND t.expires_at>? AND u.disabled_at IS NULL AND b.status='active' AND b.plan<>'demo' ORDER BY t.id DESC").bind(email,now()).all<any>();
    let valid:any = null; for (const row of tokens.results || []) if (await validPassword(code,row.code_hash)) { valid=row; break; }
    if (!valid || !await confirmPasswordRecovery(valid,password)) return json({ error:'El código es inválido o venció. Solicita uno nuevo.' },400);
    return json({ ok:true, username:valid.username, businessCode:valid.business_code, message:`Contraseña actualizada. Tu usuario es ${valid.username}.` });
  }
  if (data.action === 'request-recovery') {
    const email = String(data.email || '').trim().toLowerCase();
    const businessCode = String(data.businessCode || '').trim().toUpperCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Escribe el correo registrado.' }, 400);
    if (!/^[A-Z0-9-]{6,40}$/.test(businessCode)) return json({ error: 'No encontramos el código de negocio de esta cuenta.' }, 400);
    const account = await env.DB.prepare("SELECT u.id,u.business_id,u.username,b.code AS business_code FROM pos_users u JOIN pos_businesses b ON b.id=u.business_id WHERE b.code=? AND b.status='active' AND b.plan<>'demo' AND u.role='owner'").bind(businessCode).first<any>();
    if (account) {
      const code = String(randomInt(100000,1000000));
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      await env.DB.prepare('INSERT INTO pos_password_reset_tokens (business_id,user_id,code_hash,expires_at,created_at) VALUES (?,?,?,?,?)').bind(account.business_id, account.id, await hashPassword(code), expiresAt, now()).run();
      const response = await fetch(`${PLATFORM_URL}/api/internal/taller/recovery-email`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${PROVISIONING_KEY}` }, body: JSON.stringify({ businessCode, email, username: account.username, code }) });
      if (!response.ok) {
        await env.DB.prepare('DELETE FROM pos_password_reset_tokens WHERE business_id=? AND user_id=? AND expires_at=?').bind(account.business_id, account.id, expiresAt).run();
        const details = await response.json().catch(() => ({} as any));
        console.error('Taller recovery email failed:', response.status);
        return json({ error: 'No pudimos enviar el correo. Verifica que el correo corresponda al propietario y vuelve a intentar.' }, 502);
      }
    }
    return json({ ok: true, message: 'Si los datos coinciden, recibirás un código de recuperación.' });
  }
  if (data.action === 'confirm-recovery') {
    const email = String(data.email || '').trim().toLowerCase(); const businessCode = String(data.businessCode || '').trim().toUpperCase();
    const code = String(data.code || '').trim();
    const password = String(data.password || '');
    if ((!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !/^[A-Z0-9-]{6,40}$/.test(businessCode)) || !/^\d{6}$/.test(code) || password.length < 12 || password.length > 128) return json({ error: 'Completa el correo, código y una contraseña de 12 a 128 caracteres.' }, 400);
    const account = await env.DB.prepare("SELECT u.id,u.business_id,u.username FROM pos_users u JOIN pos_businesses b ON b.id=u.business_id WHERE b.code=? AND b.status='active' AND b.plan<>'demo' AND u.role='owner' ORDER BY u.id LIMIT 1").bind(businessCode).first<any>();
    if (!account) return json({ error: 'No pudimos validar la solicitud.' }, 400);
    const resets = await env.DB.prepare("SELECT * FROM pos_password_reset_tokens WHERE business_id=? AND user_id=? AND used_at IS NULL AND expires_at>? ORDER BY id DESC").bind(account.business_id, account.id, now()).all<any>();
    let reset:any = null;
    for (const candidate of resets.results || []) if (await validPassword(code, candidate.code_hash)) { reset = candidate; break; }
    if (!reset || !await confirmPasswordRecovery(reset,password)) return json({ error: 'El código es inválido o venció. Solicita uno nuevo.' }, 400);
    return json({ ok: true, username: account.username, message: 'Contraseña actualizada. Ya puedes ingresar.' });
  }
  if (data.action === 'demo-login') {
    if (!DEMO_MODE) return json({ error: 'La demostración no está disponible en esta instalación.' }, 404);
    const business=await env.DB.prepare(`SELECT b.id FROM pos_businesses b WHERE ${demoBusinessIdentity} ORDER BY (b.code=?) DESC LIMIT 1`).bind(TECH_DEMO_CODE,TECH_DEMO_CODE).first<{id:number}>();
    if (!business) return json({ error:'La demostración no está disponible.' },404);
    const businessId=Number(business.id);
    let user = await env.DB.prepare("SELECT id FROM pos_users WHERE business_id=? AND username='demostracion' AND role='owner'").bind(businessId).first<{id:number}>();
    if (!user) {
      await env.DB.prepare("INSERT INTO pos_users (business_id,name,username,email,password_hash,role,permissions,created_at) VALUES (?,'Demostración','demostracion',?,?,'owner','[]',?) ON CONFLICT (business_id,username) DO NOTHING")
        .bind(businessId,TECH_DEMO_EMAIL,await hashPassword(token()),now()).run();
      user = await env.DB.prepare("SELECT id FROM pos_users WHERE business_id=? AND username='demostracion' AND role='owner'").bind(businessId).first<{id:number}>();
    }
    if (!user) return json({error:'No se pudo abrir la demostración.'},503);
    await seedDemoData(businessId,Number(user.id));
    const safeUser = { id:Number(user.id), name:'Demostración',username:'demostracion',role:'owner',permissions:[],businessId,demo:true };
    return json({ user:safeUser,cashShift:await activeCashShift(safeUser) },200,{'Set-Cookie':await session(request,safeUser.id,businessId)});
  }
  if (['create-technician-settlement','pay-technician-settlements','compensate-technician-settlement'].includes(data.action)) {
    const actor=await current(request);
    if(!actor || actor.role!=='owner') return json({error:'Solo el propietario puede liquidar y pagar.'},403);
    const result=data.action==='create-technician-settlement'?await createSettlement(env.DB,data,actor):data.action==='compensate-technician-settlement'?await compensateSettlement(env.DB,data,actor):await paySettlements(env.DB,data,actor);
    return json({ok:true,...result,cashShift:await activeCashShift(actor)});
  }
  if (data.action === 'setup') {
    if (SETUP_TOKEN && String(data.setupToken || '').trim() !== SETUP_TOKEN) return json({ error: 'El código de activación no es válido.' }, 403);
    if (!data.name?.trim() || !data.username?.trim() || typeof data.password !== 'string' || data.password.length < 12 || data.password.length > 128) return json({ error: 'Completa los datos y usa una contraseña de 12 a 128 caracteres.' }, 400);
    const passwordHash=await hashPassword(data.password);
    const result=await env.DB.transaction(async db=>{
      await db.prepare('SELECT pg_advisory_xact_lock(781235)').first();
      if (await db.prepare('SELECT 1 FROM pos_users LIMIT 1').first()) return null;
      const owner=await db.prepare("INSERT INTO pos_users (name,username,password_hash,role,permissions,created_at) VALUES (?,?,?,'owner','[]',?) RETURNING id,name,username,role,business_id").bind(data.name.trim(),data.username.trim().toLowerCase(),passwordHash,now()).first<{id:number;name:string;username:string;role:string;business_id:number}>();
      if (!owner) return null;
      const businessId=Number(owner.business_id);
      return {user:{id:owner.id,name:owner.name,username:owner.username,role:owner.role,permissions:[],businessId},cookie:await session(request,owner.id,businessId,db)};
    });
    return result?json({user:result.user},201,{'Set-Cookie':result.cookie}):json({error:'El propietario ya fue creado.'},409);
  }
  if (data.action === 'login') {
    const attempt = requestBuckets.get(publicActionKey(request, 'login'));
    const businessCode = String(data.businessCode || '').trim().toUpperCase();
    const username=String(data.username || '').trim().toLowerCase();
    const password=String(data.password || '');
    if (password.length>128) return json({error:'Usuario o contraseña incorrectos.'},401);
    const candidates=await env.DB.prepare("SELECT u.id,u.business_id,u.password_hash FROM pos_users u JOIN pos_businesses b ON b.id=u.business_id WHERE u.username=? AND u.disabled_at IS NULL AND (?='' OR b.code=?) ORDER BY u.id LIMIT 2").bind(username,businessCode,businessCode).all<any>();
    if (candidates.results.length>1) return json({error:'Abre el enlace de acceso de tu negocio para iniciar sesión.'},400);
    const candidate=candidates.results[0];
    if (!candidate || !(await validPassword(password,candidate.password_hash))) return json({error:'Usuario o contraseña incorrectos.'},401);
    const authenticated=await env.DB.transaction(async db=>{
      const user=await db.prepare("SELECT u.id,u.name,u.username,u.role,u.permissions,u.business_id,b.status AS business_status,b.plan AS business_plan FROM pos_users u JOIN pos_businesses b ON b.id=u.business_id WHERE u.id=? AND u.business_id=? AND u.username=? AND u.password_hash=? AND u.disabled_at IS NULL AND (u.employee_id IS NULL OR EXISTS (SELECT 1 FROM pos_employees e WHERE e.business_id=u.business_id AND e.id=u.employee_id AND e.active=1)) FOR SHARE OF u,b").bind(candidate.id,candidate.business_id,username,candidate.password_hash).first<any>();
      if (!user) return null;
      if (user.business_status!=='active') return { suspended:true } as const;
      const safeUser={id:user.id,name:user.name,username:user.username,role:user.role,permissions:JSON.parse(user.permissions || '[]'),businessId:Number(user.business_id),demo:user.business_plan==='demo'};
      return {user:safeUser,cookie:await session(request,user.id,safeUser.businessId,db)};
    });
    if (!authenticated) return json({error:'Usuario o contraseña incorrectos.'},401);
    if ('suspended' in authenticated) return json({error:'El acceso a tu negocio está suspendido.'},403);
    if (attempt) attempt.count = Math.max(0, attempt.count - 1);
    return json({user:authenticated.user,cashShift:await activeCashShift(authenticated.user)},200,{'Set-Cookie':authenticated.cookie});
  }
  if (['offline-terminal-authorize','offline-terminal-status','offline-terminal-drain','offline-terminal-review','cash-reconciliation-start','cash-reconciliation-status','cash-reconciliation-park','cash-offline-conflict-reject','cash-parked-shifts'].includes(data.action)) {
    try {
      const result = await env.DB.transaction(async db => {
        const actor = await current(request, db, true);
        const terminalAction = data.action.startsWith('offline-terminal-');
        if (!actor || (terminalAction
          ? actor.demo || (data.action === 'offline-terminal-authorize' && actor.role !== 'owner' && !actor.permissions.includes('Punto de venta'))
          : !canUseCash(actor) || !allowsOperation(actor, 'Cerrar caja'))) {
          throw new OfflineTerminalError('No tienes autorización para esta operación.', 403, 'ACTION_DENIED');
        }
        if (data.action === 'offline-terminal-authorize') {
          const sessionId = cookie(request)!;
          const session = await db.prepare('SELECT expires_at FROM pos_sessions WHERE id=? AND business_id=? AND user_id=?')
            .bind(sessionId, actor.businessId, actor.id).first<{ expires_at: string }>();
          if (!session) throw new OfflineTerminalError('Vuelve a iniciar sesión para autorizar la terminal.', 403, 'ACTION_DENIED');
          return authorizeOfflineTerminal(db, actor, data, sessionDevice(request), { digest: sessionReference(sessionId), expiresAt: session.expires_at });
        }
        if (data.action === 'offline-terminal-review') return reviewOfflineTerminalSale(db, actor, data.entry);
        if (terminalAction) return offlineTerminalStatus(db, actor, data, data.action === 'offline-terminal-drain');
        if (data.action === 'cash-parked-shifts') {
          if (actor.role !== 'owner') throw new OfflineTerminalError('Solo el propietario puede consultar turnos resguardados.', 403, 'OWNER_REQUIRED');
          const rows = await db.prepare("SELECT id,opened_by_name,opened_at,parked_at,park_reason FROM pos_cash_shifts WHERE business_id=? AND status='parked' ORDER BY id DESC")
            .bind(actor.businessId).all();
          return { shifts: rows.results };
        }
        const shift = await lockOfflineTurn(db, actor.businessId, Number(data.shiftId));
        if (actor.role !== 'owner' && Number(shift.opened_by_user_id) !== Number(actor.id)) {
          throw new OfflineTerminalError('Solo quien abrió este turno o el propietario puede consultar su conciliación.', 403, 'TURN_DENIED');
        }
        if (data.action === 'cash-reconciliation-start') {
          if (shift.status !== 'open') throw new OfflineTerminalError('Este turno ya está cerrado.', 409, 'SHIFT_CLOSED');
          return { reconciliation: await startCashReconciliation(db, actor, shift) };
        }
        if (data.action === 'cash-reconciliation-park') {
          await parkOfflineShift(db, actor, shift, typeof data.reason === 'string' ? data.reason : '', data.confirm === true);
          return { parked: true };
        }
        if (data.action === 'cash-offline-conflict-reject') await rejectOfflineConflict(db, actor, shift, data);
        return { reconciliation: await cashReconciliationStatus(db, actor, shift) };
      });
      return json(result);
    } catch (error) {
      if (error instanceof OfflineTerminalError) return json({ error: error.message, code: error.code }, error.status);
      throw error;
    }
  }
  if (data.action === 'open-cash') {
    const actor = await current(request);
    if (!allowsOperation(actor,'Abrir caja')) return json({error:'No tienes permiso para realizar esta operación.'},403); if (!actor || !canUseCash(actor)) return json({ error: 'No tienes permiso para abrir la caja.' }, 403);
    const openingAmount = Number(data.openingAmount); if (data.openingAmount == null || data.openingAmount === '' || !Number.isSafeInteger(openingAmount) || openingAmount < 0 || openingAmount > 2147483647) return json({ error: 'Ingresa un fondo inicial válido.' }, 400);
    const existing = await activeCashShift(actor); if (existing) return json({ shift: existing, alreadyOpen: true });
    try {
      await env.DB.transaction(async db=>{
      const result = await db.prepare("INSERT INTO pos_cash_shifts (business_id, status, opened_by_user_id, opened_by_name, opening_amount, cash_sales, cash_entries, cash_outs, opened_at) VALUES (?, 'open', ?, ?, ?, 0, 0, 0, ?)").bind(actor.businessId, actor.id, actor.name, openingAmount, now()).run();
      await notificationEvent(db,actor,'info','Apertura de caja','Se abrió la caja principal.','turno de caja',String(result.meta.last_row_id),'open:'+result.meta.last_row_id).run();
      });
      return json({ shift: await activeCashShift(actor) }, 201);
    } catch {
      const shift = await activeCashShift(actor); return shift ? json({ shift, alreadyOpen: true }) : json({ error: 'No fue posible abrir la caja.' }, 409);
    }
  }
  if (data.action === 'sync-sales') {
    const actor = await current(request);
    if (!actor || (actor.role !== 'owner' && !actor.permissions?.includes('Punto de venta'))) return json({ error: 'No tienes permiso para registrar ventas.' }, 403);
    const incoming = Array.isArray(data.sales) ? data.sales.slice(0, 200) : [];
    if (!incoming.length) return json({ error: 'No hay ventas pendientes para sincronizar.' }, 400);
    if (incoming.length !== 1 && incoming.some((entry: any) => entry?.terminalId)) return json({ error: 'Envía las operaciones de la terminal en orden, una por solicitud.' }, 400);
    class SaleValidationError extends Error {
      constructor(message: string, readonly status = 400) { super(message); }
    }
    try {
      const result = await env.DB.transaction(async db => {
        const authorized = await current(request,db,true);
        if (!authorized || authorized.id!==actor.id || authorized.businessId!==actor.businessId || (authorized.role !== 'owner' && !authorized.permissions?.includes('Punto de venta'))) throw new SaleValidationError('La sesión ya no está autorizada para registrar ventas.',403);
        await db.prepare('INSERT INTO pos_business_state (id, business_id, products, sales, categories, receipt_settings, category_catalog_version, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?) ON CONFLICT (id) DO NOTHING').bind(actor.businessId, actor.businessId, '[]', '[]', '[]', JSON.stringify(DEFAULT_RECEIPT_SETTINGS), now()).run();
        await db.prepare('SELECT id FROM pos_business_state WHERE business_id=? FOR UPDATE').bind(actor.businessId).first();
        const state = await db.prepare('SELECT products, sales, categories, receipt_settings, updated_at FROM pos_business_state WHERE business_id=?').bind(actor.businessId).first<any>();
        let products = JSON.parse(state?.products || '[]');
        const savedSales = JSON.parse(state?.sales || '[]');
        const categories = JSON.parse(state?.categories || '[]');
        const historicalMax = await db.prepare("SELECT MAX(CAST(SUBSTRING(sale_number FROM '^V-([0-9]{1,12})$') AS BIGINT)) AS value FROM pos_synced_sales WHERE business_id=?").bind(actor.businessId).first<{value: string | null}>();
        let nextNumber = savedSales.reduce((highest: number, sale: any) => Math.max(highest, Number(String(sale?.number || '').replace(/\D/g, '')) || 0), Number(historicalMax?.value || 0)) + 1;
        const syncedSales: any[] = [];
        const synced: { clientId: string; number: string }[] = [];
        let applied = 0;

        for (const entry of incoming) {
          const clientId = String(entry?.clientId || entry?.sale?.clientId || '').trim();
          const shiftId = Number(entry?.shiftId);
          const source = entry?.sale || {};
          const offline = entry.offline === true;
          if ((offline || source.actorUserId != null) && Number(source.actorUserId) !== Number(actor.id)) throw new SaleValidationError('No se puede verificar el responsable de la venta pendiente. Consérvala para revisión.',403);
          if (!clientId || clientId.length > 120 || !Number.isInteger(shiftId) || shiftId < 1) throw new SaleValidationError('Una venta pendiente no contiene una identificación válida.', 400);
          const previous = await db.prepare('SELECT sale_number,payload FROM pos_synced_sales WHERE business_id=? AND client_id=?').bind(actor.businessId, clientId).first<{ sale_number: string; payload: string }>();
          if (previous) {
            const stored = JSON.parse(previous.payload);
            if (Number(stored.actorUserId) !== Number(actor.id) || Number(stored.shiftId) !== shiftId) throw new SaleValidationError('La referencia ya pertenece a otra operación.',409);
            if (stored.terminalId) {
              const originalShift = await db.prepare('SELECT * FROM pos_cash_shifts WHERE id=? AND business_id=? FOR UPDATE').bind(shiftId, actor.businessId).first<any>();
              if (!offline || entry.terminalId !== stored.terminalId || !originalShift) throw new SaleValidationError('La referencia ya pertenece a otra operación.',409);
              const original = await lockOfflineSale(db, authorized, originalShift, entry, clientId, sessionReference(cookie(request) || ''));
              if (!original.repeated || original.rejected) throw new SaleValidationError('No se pudo comprobar la referencia confirmada.',409);
            }
            syncedSales.push(savedSales.find((item: any) => item.clientId === clientId) || stored);
            synced.push({ clientId, number: previous.sale_number });
            continue;
          }
          if (entry.terminalId && !offline) throw new SaleValidationError('La operación no corresponde a una venta sin conexión.',409);
          const shift = await db.prepare('SELECT * FROM pos_cash_shifts WHERE id=? AND business_id=? FOR UPDATE').bind(shiftId, actor.businessId).first<any>();
          if (!shift) throw new SaleValidationError('No se encontró el turno original de la operación.',409);
          const terminal = offline && entry.terminalId ? await lockOfflineSale(db, authorized, shift, entry, clientId, sessionReference(cookie(request) || '')) : null;
          if (terminal?.rejected) return { rejected: { clientId } };
          if (terminal?.repeated) throw new SaleValidationError('La referencia de la terminal está en revisión.', 409);
          if (shift.status !== 'open' && !(terminal && shift.status === 'parked')) throw new SaleValidationError('El turno original de la venta ya no está abierto. La operación requiere revisión y el cierre se conserva.', 409);
          if (!terminal && shift.reconciliation_started_at) throw new SaleValidationError('La caja está en conciliación. Los nuevos cobros están detenidos.',409);
          const soldAt = Date.parse(source.createdAt);
          if ((offline && (!Number.isFinite(soldAt) || (terminal && entry.occurredAt !== source.createdAt))) ||
              (Number.isFinite(soldAt) && (soldAt < Date.parse(shift.opened_at) || soldAt > Date.now() + 5 * 60 * 1000))) {
            throw new SaleValidationError('La fecha de la venta no corresponde al turno original.',409);
          }
          if (terminal && (!Array.isArray(source.items) || source.items.length > 200)) throw new SaleValidationError('La venta supera el límite de referencias admitidas sin conexión.');
          const productById = new Map<string, any>(products.map((product: any) => [String(product.id), product]));
          const fixedTerms = terminal?.terms;
          const policy = fixedTerms?.policy ?? receiptSettings(JSON.parse(state?.receipt_settings || '{}'));
          const items = (Array.isArray(source.items) ? source.items : []).map((item: any) => {
            if (!item || typeof item!=='object') throw new SaleValidationError('La venta contiene productos inválidos.');
            const product = productById.get(String(item.id));
            const originalPrice=Number(item.originalPrice ?? item.price);
            const price=Number(item.price);
            const qty=Number(item.qty);
            if (!product || product.archivedAt || product.usage === 'repair' || qty > saleAmount(product.stock)) throw new SaleValidationError('Las existencias o la disponibilidad cambiaron. La venta no se aplicó.',409);
            if (!Number.isSafeInteger(qty) || qty<1 || !Number.isSafeInteger(price) || price<0 || !Number.isSafeInteger(originalPrice) || originalPrice < price) throw new SaleValidationError('La venta contiene cantidades o precios inválidos.');
            const terms = fixedTerms ? fixedTerms.products[String(item.id)] : product;
            if (!terms || terms.price == null || originalPrice !== Number(terms.price)) throw new SaleValidationError('El precio original no coincide con el catálogo autorizado. La venta se conserva para revisión.',409);
            const canDiscount = fixedTerms ? fixedTerms.policy.canDiscount :
              !policy.restrictPriceEdits || authorized.role === 'owner' || authorized.permissions?.includes('Aplicar descuentos en ventas');
            if (price<originalPrice && !canDiscount) throw new SaleValidationError('La venta no está autorizada para ajustar este precio.',403);
            if ((originalPrice-price)*100 > originalPrice*policy.maxDiscountPercent) throw new SaleValidationError('El descuento supera el máximo configurado.',409);
            if (policy.blockBelowCost && (terms.cost==null || price<Number(terms.cost))) throw new SaleValidationError('El precio no cumple la política de venta del negocio.',409);
            const barcode = String(terms.barcode || '').trim().slice(0, 120);
            const sku = String(terms.sku || '').trim().slice(0, 120);
            const priorCost = offline && !terminal ? readSaleCostToken(item.valuationRef, item.id, actor.businessId, source.createdAt) : null;
            if (offline && !terminal && priorCost == null) throw new SaleValidationError('La venta anterior carece de una referencia de costo verificable y se conserva para revisión.',409);
            return { unitIdentifiers: Array.isArray(item.unitIdentifiers) ? item.unitIdentifiers.map((value: unknown) => String(value).trim().toUpperCase()) : [], id: product.id, name: String(terms.name), barcode, sku, qty, price, originalPrice, discount: originalPrice - price, isGift: price === 0, stockDeducted: qty, cost: priorCost ?? (terms.cost == null ? null : Number(terms.cost)) };
          }).filter((item: any) => item.qty > 0 && item.name);
          if (items.some((item: any) => item.id == null) || new Set(items.map((item: any) => String(item.id))).size !== items.length) {
            throw new SaleValidationError('Los productos de la venta deben tener identificaciones únicas.');
          }
          const total = items.reduce((sum: number, item: any) => sum + item.qty * item.price, 0);
          if (!Number.isSafeInteger(total) || total>2147483647 || (source.total != null && total!==Number(source.total))) throw new SaleValidationError('El total de la venta no coincide con los productos registrados.',409);
          const paymentMethods = ['Efectivo', 'Tarjeta', 'Transferencia'];
          const requestedBreakdown = source.paymentBreakdown && typeof source.paymentBreakdown === 'object' ? source.paymentBreakdown : { [String(source.payment || 'Efectivo')]: total };
          // A gift sale has a valid zero total and therefore does not require a payment method.
          if (terminal && (Object.entries(requestedBreakdown).some(([method, amount]) => !paymentMethods.includes(method) || !Number.isSafeInteger(amount) || Number(amount)<0) ||
            ((Number(requestedBreakdown.Tarjeta) > 0 || Number(requestedBreakdown.Transferencia) > 0) && source.paymentVerification !== 'manual'))) {
            throw new SaleValidationError('Confirma que el medio distinto de efectivo se registró manualmente.',400);
          }
          const paymentBreakdown = total === 0 ? {} : Object.fromEntries(paymentMethods.map(method => [method, saleAmount(requestedBreakdown[method])] as const).filter(([, amount]) => amount > 0));
          const paymentTotal = Object.values(paymentBreakdown).reduce((sum: number, amount: any) => sum + Number(amount), 0);
          if (paymentTotal !== total || (total > 0 && !Object.keys(paymentBreakdown).length)) throw new SaleValidationError('Los medios de pago deben sumar exactamente el total de la venta.', 400);
          const payment = total === 0 ? 'Obsequio' : Object.keys(paymentBreakdown).length > 1 ? 'Pago dividido' : Object.keys(paymentBreakdown)[0];
          const createdAt = Number.isFinite(new Date(source.createdAt).getTime()) ? new Date(source.createdAt).toISOString() : now();
          if (!items.length || !Number.isFinite(total) || total < 0) throw new SaleValidationError('Una venta pendiente contiene información incompleta.', 400);
          const saleNumber = 'V-' + String(nextNumber++).padStart(5, '0');
          for (const item of items) {
            const product = productById.get(String(item.id));
            if (!product?.serialized) { if (item.unitIdentifiers.length) throw new SaleValidationError('Este producto se vende por cantidad.',400); continue; }
            if (entry.offline === true || item.qty > saleAmount(product.stock) || item.qty !== item.unitIdentifiers.length || item.qty > 100 || new Set(item.unitIdentifiers).size !== item.qty) throw new SaleValidationError('Identifica cada unidad del producto para registrar la venta.',400);
            const units = await db.prepare("SELECT id,identifier,secondary_identifier,unit_cost FROM pos_inventory_units WHERE business_id=? AND product_id=? AND status='available' AND (identifier=ANY(?::text[]) OR secondary_identifier=ANY(?::text[])) ORDER BY id FOR UPDATE").bind(actor.businessId,String(item.id),item.unitIdentifiers,item.unitIdentifiers).all<any>();
            if (units.results.length !== item.qty) throw new SaleValidationError('Una o más unidades ya no están disponibles.',409);
            item.units = units.results.map(unit => ({id:unit.id,identifier:unit.identifier,secondaryIdentifier:unit.secondary_identifier,cost:Number(unit.unit_cost)}));
            item.cost = item.units.reduce((sum: number, unit: any) => sum + unit.cost, 0) / item.qty;
            item.stockDeducted = item.qty;
            for (const unit of units.results) await db.prepare("UPDATE pos_inventory_units SET status='sold',sale_number=? WHERE business_id=? AND id=?").bind(saleNumber,actor.businessId,unit.id).run();
          }
          const cashDue = Number(paymentBreakdown.Efectivo || 0);
          const tendered = Number(source.cashTendered);
          const recordedCash = cashDue > 0 && Number.isSafeInteger(tendered) && tendered >= cashDue ? { cashTendered: tendered, change: tendered - cashDue } : {};
          const offlineOrigin = terminal ? {
            terminalId: entry.terminalId, catalogVersion: entry.catalogVersion, offlineSequence: entry.sequence,
            paymentVerification: Number(paymentBreakdown.Tarjeta || paymentBreakdown.Transferencia || 0) > 0 ? 'manual' : 'cash',
          } : {};
          const sale = { clientId, number: saleNumber, createdAt, date: terminal ? serviceDay(createdAt) : String(source.date || createdAt.slice(0, 10)), payment, paymentBreakdown, total, items, shiftId, actorName: actor.name, actorUserId: actor.id, syncedAt: now(), ...offlineOrigin, ...recordedCash };
          syncedSales.push(sale);
          const quantities = new Map(items.map((item: any) => [String(item.id), item.stockDeducted]));
          for (const item of items) {
            const available = saleAmount(productById.get(String(item.id))?.stock);
            if (item.stockDeducted) await db.prepare('INSERT INTO pos_inventory_adjustments (business_id,request_id,product_id,product_name,kind,before_stock,after_stock,reason,actor_name,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(actor.businessId,'sale:'+clientId+':'+item.id,String(item.id),item.name,'Venta',available,available-item.stockDeducted,saleNumber,actor.name,createdAt).run();
          }
          products = products.map((product: any) => quantities.has(String(product.id)) ? { ...product, stock: Math.max(0, Number(product.stock || 0) - Number(quantities.get(String(product.id)) || 0)) } : product);
          savedSales.unshift(sale);
          const units = items.reduce((sum: number, item: any) => sum + item.qty, 0);
          const cashAmount = Number(paymentBreakdown.Efectivo || 0), cardAmount = Number(paymentBreakdown.Tarjeta || 0), transferAmount = Number(paymentBreakdown.Transferencia || 0);
          await db.prepare("UPDATE pos_cash_shifts SET cash_sales=cash_sales+?,card_sales=card_sales+?,transfer_sales=transfer_sales+?,sales_count=sales_count+1,units_sold=units_sold+? WHERE business_id=? AND id=? AND status IN ('open','parked')").bind(cashAmount, cardAmount, transferAmount, units, actor.businessId, shiftId).run();
          await db.prepare('INSERT INTO pos_synced_sales (business_id, client_id, sale_number, payload, synced_at) VALUES (?, ?, ?, ?, ?) RETURNING client_id').bind(actor.businessId, clientId, saleNumber, JSON.stringify(sale), now()).run();
          const originalTotal = items.reduce((sum: number,item: any) => sum + item.originalPrice * item.qty,0);
          const discountPercent = originalTotal ? items.reduce((sum: number,item: any)=>sum+(item.originalPrice-item.price)*item.qty,0)*100/originalTotal : 0;
          if (discountPercent > 0 && discountPercent > (await notificationSettings(db,actor.businessId)).discountPercent) {
            await notificationEvent(db,actor,'warning','Descuento elevado',`Descuento de ${discountPercent.toFixed(1)} % en la venta.`,'venta',saleNumber,'discount:'+saleNumber).run();
          }
          if (terminal) await recordOfflineSale(db, authorized, entry, clientId);
          synced.push({ clientId, number: saleNumber });
          applied += 1;
        }

        const updatedAt = applied ? now() : state?.updated_at;
        if (applied) await db.prepare('UPDATE pos_business_state SET products=?, sales=?, categories=?, category_catalog_version=1, updated_at=? WHERE business_id=?').bind(JSON.stringify(products), JSON.stringify(savedSales), JSON.stringify(categories), updatedAt, actor.businessId).run();
        return { syncedSales, businessState: { products, sales: canReadSales(actor) ? savedSales : [], categories, receiptSettings: receiptSettings(JSON.parse(state?.receipt_settings || '{}')), synced, updatedAt } };
      });
      if (result.rejected) return json({ rejected: result.rejected });
      return json(businessPayload({ ok: true, ...result, cashShift: await activeCashShift(actor) }, actor));
    } catch (error) {
      if (error instanceof SaleValidationError || error instanceof OfflineTerminalError) {
        const entry = incoming[0];
        const clientId = String(entry?.clientId || '');
        const reviewPending = incoming.length === 1 && entry?.offline === true && entry.terminalId && clientId
          ? await registerOfflineConflict(actor, entry, clientId, error.message) : false;
        return json({ error: error.message, reviewPending, ...(error instanceof OfflineTerminalError ? { code: error.code } : {}) }, error.status);
      }
      throw error;
    }
  }
  if (data.action === 'void-cash-sale' || data.action === 'record-cash-sale') {
    return json({ error: 'Actualiza DitaPOS Tech para utilizar el registro o la anulación de ventas.' }, 410);
  }
  if (data.action === 'void-sale') {
    const actor = await current(request);
    if (!actor || (actor.role !== 'owner' && (!actor.permissions?.includes('Ventas') || !actor.permissions?.includes('Anular ventas')))) {
      return json({ error: 'No tienes permiso para anular ventas.' }, 403);
    }
    const saleNumber = String(data.saleNumber || '').trim();
    const reason = String(data.reason || '').trim();
    if (!saleNumber || saleNumber.length > 120 || !hasDescriptiveVoidReason(reason) || reason.length > 500) {
      return json({ error: 'Selecciona una venta e indica un motivo con al menos 10 letras o números y máximo 500 caracteres.' }, 400);
    }

    const result = await env.DB.transaction(async db => {
      const state = await db.prepare('SELECT products,sales,categories,receipt_settings FROM pos_business_state WHERE business_id=? FOR UPDATE').bind(actor.businessId).first<any>();
      const sales = JSON.parse(state?.sales || '[]');
      const index = sales.findIndex((item: any) => String(item.number) === saleNumber);
      const original = sales[index];
      if (!original) return { error: 'No encontramos esa venta.', status: 404 };
      if (original.status === 'voided') return { error: 'Esta venta ya fue anulada.', status: 409 };

      const products = JSON.parse(state.products || '[]');
      const returns = await getPriorSaleReturns(db, actor.businessId, original);
      const resolvedIds = new Set(returns.flatMap(item => JSON.parse(item.items || '[]')).flatMap((line: any) => (line.unitIds || []).map(String)));
      const identifiers = (original.items || []).flatMap((line: any) => (line.units || []).map((unit: any) => String(unit.id))).filter((id: string) => !resolvedIds.has(id));
      if (identifiers.length && data.returnedPhysically !== true) return { error: "Confirma el retorno físico de todas las unidades para anular esta venta.", status: 400 };
      if (identifiers.length) {
        const units = await db.prepare("SELECT id FROM pos_inventory_units WHERE business_id=? AND sale_number=? AND status='sold' AND id=ANY(?::bigint[]) FOR UPDATE").bind(actor.businessId,saleNumber,identifiers).all<any>();
        if (units.results.length !== identifiers.length) return { error: "No están disponibles todas las unidades de esta venta para retorno.", status: 409 };
      }
      const returnedUnits = new Map<string, number>();
      for (const item of returns) {
        for (const line of JSON.parse(item.items || '[]')) {
          const id = String(line.id);
          returnedUnits.set(id, (returnedUnits.get(id) || 0) + saleAmount(line.qty));
        }
      }
      const stockToRestore = new Map<string, { id: string; name: string; qty: number }>();
      for (const line of original.items || []) {
        const id = String(line.id);
        const restock = stockToRestore.get(id) || { id, name: String(line.name || ''), qty: 0 };
        restock.qty += saleAmount(line.stockDeducted ?? line.qty);
        stockToRestore.set(id, restock);
      }
      for (const entry of stockToRestore.values()) entry.qty = Math.max(0, entry.qty - (returnedUnits.get(entry.id) || 0));
      const activeIds = new Set(products.map((item: any) => String(item.id)));
      const missingItems = [...stockToRestore.values()].filter(item => item.qty > 0 && !activeIds.has(item.id));
      const updatedProducts = products.map((item: any) => {
        const qty = stockToRestore.get(String(item.id))?.qty || 0;
        return qty ? { ...item, stock: Number(item.stock || 0) + qty } : item;
      });

      const total = saleAmount(original.total);
      const amountsByMethod: Record<string, number> = {};
      let unallocated = total;
      for (const method of salePaymentMethods) {
        const payment = original.paymentBreakdown ? saleAmount(original.paymentBreakdown[method])
          : String(original.payment).toLowerCase() === method.toLowerCase() ? total : 0;
        amountsByMethod[method] = Math.min(payment, unallocated);
        unallocated -= amountsByMethod[method];
      }
      if (unallocated) amountsByMethod['Sin desglose'] = unallocated;
      const previouslyReturned = Math.min(total, returns.reduce((sum, item) => sum + saleAmount(item.amount), 0));
      const remaining = remainingRefundMethods({
        Efectivo: amountsByMethod.Efectivo || 0,
        Tarjeta: amountsByMethod.Tarjeta || 0,
        Transferencia: amountsByMethod.Transferencia || 0,
      }, returns);
      Object.assign(amountsByMethod, remaining);
      if (unallocated) amountsByMethod['Sin desglose'] = Math.max(0,total - previouslyReturned - Object.values(remaining).reduce((sum,value)=>sum+value,0));
      const voidedAt = now();
      const cash = amountsByMethod.Efectivo || 0;
      const shift = cash > 0
        ? await db.prepare("SELECT * FROM pos_cash_shifts WHERE business_id=? AND status='open' AND parked_at IS NULL AND reconciliation_started_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE").bind(actor.businessId).first<any>()
        : null;
      const cashStatus = cash === 0 ? 'not_applicable' : !shift ? 'unassigned' : cash > expectedCash(shift) ? 'insufficient' : 'registered';
      const cashShiftId = cashStatus === 'registered' ? shift.id : null;
      if (cashShiftId != null) {
        await db.prepare("INSERT INTO pos_cash_movements (business_id,shift_id,type,amount,reason,actor_name,created_at,category) VALUES (?,?,'out',?,?,?,?,?)")
          .bind(actor.businessId,cashShiftId,cash,'Anulación de venta ' + saleNumber,actor.name,voidedAt,'Anulación de venta').run();
        await db.prepare("UPDATE pos_cash_shifts SET cash_outs=cash_outs+? WHERE id=? AND business_id=?")
          .bind(cash,cashShiftId,actor.businessId).run();
      }

      const voidAdjustment = {
        amountsByMethod: Object.fromEntries(Object.entries(amountsByMethod).filter(([, value]) => value > 0)),
        previouslyReturned, cashShiftId, cashStatus, missingItems,
      };
      const sale = { ...original, status: 'voided', voidedAt, voidedBy: actor.name, voidedById: actor.id, voidReason: reason, voidAdjustment };
      if (identifiers.length) await db.prepare("UPDATE pos_inventory_units SET status='available',sale_number=NULL WHERE business_id=? AND id=ANY(?::bigint[])").bind(actor.businessId,identifiers).run();
      sales[index] = sale;
      for (const product of products) {
        const quantity = stockToRestore.get(String(product.id))?.qty || 0;
        if (quantity) await db.prepare('INSERT INTO pos_inventory_adjustments (business_id,request_id,product_id,product_name,kind,before_stock,after_stock,reason,actor_name,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(actor.businessId,'void:'+saleNumber+':'+product.id,String(product.id),product.name,'Anulación',Number(product.stock),Number(product.stock)+quantity,saleNumber+' · '+reason,actor.name,voidedAt).run();
      }
      await db.prepare('UPDATE pos_business_state SET products=?,sales=?,updated_at=? WHERE business_id=?')
        .bind(JSON.stringify(updatedProducts),JSON.stringify(sales),voidedAt,actor.businessId).run();
      await db.prepare('INSERT INTO pos_notifications (business_id,type,severity,message,actor_name,entity_type,entity_id,details,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(actor.businessId,'Venta anulada','critical',actor.name + ' anuló la venta ' + saleNumber + '.',actor.name,'venta',saleNumber,JSON.stringify({ motivo: reason, ajuste: voidAdjustment }),voidedAt).run();
      const businessState = { products: updatedProducts, sales, categories: JSON.parse(state.categories || '[]'), receiptSettings: receiptSettings(JSON.parse(state.receipt_settings || '{}')), updatedAt: voidedAt };
      return { sale, businessState };
    });
    if ('error' in result) return json({ error: result.error }, result.status);
    return json(businessPayload({ ok: true, ...result, cashShift: await activeCashShift(actor) }, actor));
  }
  if (data.action === 'create-service-order') {
    const actor = await current(request);
    if (!allowsOperation(actor,'Crear órdenes de servicio')) return json({error:'No tienes permiso para realizar esta operación.'},403); if (!actor || !canUseServices(actor)) return json({ error: 'No tienes permiso para crear órdenes de servicio.' }, 403);
    const required = ['customerName', 'customerPhone', 'customerDocument', 'deviceBrand', 'deviceModel'];
    if (required.some(key => !String(data[key] || '').trim())) return json({ error: 'Completa cliente, teléfono, documento, marca y modelo.' }, 400);
    const photos=data.photos||[];
    if(!Array.isArray(photos)||photos.length>4||photos.some((p:any)=>typeof p!=='string'||p.length>700000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(p)))return json({error:'Fotos no válidas. Adjunta hasta 4 imágenes.'},400);
    const initialPayment = Number(data.initialPayment || 0), initialMethod = String(data.initialPaymentMethod || 'Efectivo');
    if (!Number.isSafeInteger(initialPayment) || initialPayment < 0 || !['Efectivo','Tarjeta','Transferencia'].includes(initialMethod)) return json({error:'Abono inicial no válido.'},400);
    if (initialPayment>0 && !allowsOperation(actor,'Registrar pagos de reparaciones')) return json({error:'No tienes permiso para registrar el abono inicial.'},403);
    const hasQuote = data.estimatedTotal !== undefined && data.estimatedTotal !== null && String(data.estimatedTotal).trim() !== '';
    if (hasQuote && !allowsOperation(actor,'Definir valores de reparación')) return json({error:'No tienes permiso para definir una cotización.'},403);
    if (Number(data.finalTotal || 0) > 0 && !allowsOperation(actor,'Definir valores de reparación')) return json({error:'No tienes permiso para definir el valor final.'},403);
    if (actor.role !== 'owner' && Number(data.partsCost || 0) > 0) return json({error:'Registra los costos de repuestos desde la orden, con el permiso correspondiente.'},403);
    if (hasQuote && (!Number.isSafeInteger(Number(data.estimatedTotal)) || Number(data.estimatedTotal) < 0 || Number(data.estimatedTotal) > 2147483647)) return json({error:'Ingresa un valor estimado válido en pesos.'},400);
    const promised = String(data.estimatedDeliveryAt || '');
    if (promised && !Number.isFinite(Date.parse(promised))) return json({error:'Fecha de entrega no válida.'},400);
    const createdAt = now(), clientRef = String(data.clientId || '').trim() || null;
    if (clientRef) { const previous = await env.DB.prepare('SELECT id,order_number FROM pos_service_orders WHERE business_id=? AND client_ref=?').bind(actor.businessId, clientRef).first<any>(); if (previous) return json({ order: { id: previous.id, order_number: previous.order_number }, alreadyCreated: true, cashShift: await activeCashShift(actor) }); }
    const result = await env.DB.transaction(async db => {
      await keepAuthorized(request,db,actor);
      await db.prepare("SELECT pg_advisory_xact_lock(781234)").first();
      if (clientRef) {
        const previous = await db.prepare('SELECT id,order_number FROM pos_service_orders WHERE business_id=? AND client_ref=?').bind(actor.businessId, clientRef).first<any>();
        if (previous) return {id:previous.id,orderNumber:previous.order_number};
      }
      const cashShift = initialPayment > 0 ? await db.prepare("SELECT id FROM pos_cash_shifts WHERE business_id=? AND status='open' AND parked_at IS NULL AND reconciliation_started_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE").bind(actor.businessId).first<any>() : null;
      if (initialPayment > 0 && !cashShift) throw new Error('Abre caja antes de registrar un abono.');
      const next = await db.prepare('SELECT COALESCE(MAX(id),0)+1 AS number FROM pos_service_orders WHERE business_id=?').bind(actor.businessId).first<any>();
      const orderNumber = String(Number(next?.number || 1)).padStart(3, '0');
      const deviceType = ['Celular','Computador portátil','Computador de escritorio','Tablet','Consola','Otro'].includes(String(data.deviceType)) ? String(data.deviceType) : 'Celular';
      const insert = await db.prepare(`INSERT INTO pos_service_orders (business_id,order_number,customer_name,customer_phone,customer_document,device_type,device_brand,device_model,device_identifier,device_password,accessories,physical_condition,reported_issue,planned_service,notes,status,estimated_total,parts_cost,final_total,created_by_user_id,created_by_name,created_at,updated_at,client_ref,technician_user_id,technician_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'Recibido',?,?,?,?,?,?,?, ?,NULL,'')`).bind(actor.businessId,orderNumber,String(data.customerName).trim(),String(data.customerPhone).trim(),String(data.customerDocument||'').trim(),deviceType,String(data.deviceBrand).trim(),String(data.deviceModel).trim(),String(data.deviceIdentifier||'').trim(),encryptDeviceKey(String(data.devicePassword||'').trim(),actor.businessId),String(data.accessories||'').trim(),String(data.physicalCondition||'').trim(),String(data.reportedIssue||'').trim(),String(data.plannedService||'').trim(),String(data.notes||'').trim(),Math.max(0,Math.round(Number(data.estimatedTotal)||0)),Math.max(0,Math.round(Number(data.partsCost)||0)),Math.max(0,Math.round(Number(data.finalTotal)||0)),actor.id,actor.name,createdAt,createdAt,clientRef).run();
      const id = Number(insert.meta.last_row_id);
      for(const photo of photos)await db.prepare('INSERT INTO pos_service_photos (business_id,order_id,image) VALUES (?,?,?)').bind(actor.businessId,id,photo).run();
      await db.prepare('UPDATE pos_service_orders SET estimated_delivery_at=?,intake_quoted=? WHERE id=? AND business_id=?').bind(promised||null,hasQuote,id,actor.businessId).run();
      if (initialPayment > 0) {
        const column = initialMethod==='Efectivo'?'repair_cash_income':initialMethod==='Tarjeta'?'repair_card_income':'repair_transfer_income';
        await db.prepare('INSERT INTO pos_service_payments (business_id,order_id,shift_id,kind,payment_method,amount,actor_name,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(actor.businessId,id,cashShift.id,'Anticipo',initialMethod,initialPayment,actor.name,createdAt).run();
        await db.prepare(`UPDATE pos_cash_shifts SET ${column}=${column}+? WHERE id=?`).bind(initialPayment,cashShift.id).run();
      }
      await db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,to_status,note,actor_name,created_at) VALUES (? ,?,'Creación','Recibido',?,?,?)").bind(actor.businessId,id,'Equipo recibido y orden creada.',actor.name,createdAt).run();
      return { id, orderNumber };
    });
    return json({ order: { id: result.id, order_number: result.orderNumber }, cashShift: await activeCashShift(actor) }, 201);
  }
  if (data.action === 'save-service-commission-mode') {
    const owner = await current(request);
    if (owner?.role !== 'owner') return json({error:'Solo el propietario puede configurar comisiones.'},403);
    const mode = String(data.mode || '');
    if (!['net','net_parts'].includes(mode)) return json({error:'Modalidad de comisión inválida.'},400);
    await env.DB.transaction(async db => {
      const previous = await db.prepare('SELECT commission_mode FROM pos_service_settings WHERE business_id=? FOR UPDATE').bind(owner.businessId).first<any>();
      if (!previous) throw new Error('No encontramos la configuración del negocio.');
      if (previous.commission_mode === mode) return;
      const at = now();
      await db.prepare('UPDATE pos_service_settings SET commission_mode=?,updated_by_name=?,updated_at=? WHERE business_id=?').bind(mode,owner.name,at,owner.businessId).run();
      await db.prepare("INSERT INTO pos_commission_config_events (business_id,field,previous_value,new_value,actor_id,actor_name,created_at) VALUES (?,'mode',?,?,?,?,?)").bind(owner.businessId,previous.commission_mode,mode,owner.id,owner.name,at).run();
    });
    return json({ok:true,mode});
  }
  if (data.action === 'save-service-settings') {
    const owner = await current(request); if (!owner || owner.role !== 'owner') return json({ error: 'Solo el propietario puede configurar comisiones.' }, 403);
    const percent = Number(data.technicianCommissionPercent); if (!Number.isFinite(percent) || percent < 0 || percent > 100) return json({ error: 'El porcentaje debe estar entre 0 y 100.' }, 400);
    await env.DB.prepare('UPDATE pos_service_settings SET technician_commission_percent=?,updated_by_name=?,updated_at=? WHERE business_id=?').bind(percent,owner.name,now(),owner.businessId).run();
    return json({ ok: true, percent });
  }
  if (data.action === 'create-employee') {
    const owner = await current(request); if (!owner || owner.role !== 'owner') return json({ error: 'Solo el propietario puede agregar trabajadores.' }, 403);
    const name=String(data.name||'').trim(),position=String(data.position||'').trim(),isTechnician=position==='Técnico'||Boolean(data.isTechnician); if(!name)return json({error:'Escribe el nombre del trabajador.'},400);
    const result=await env.DB.transaction(async db=>{
    await keepAuthorized(request,db,owner);
    const result=await db.prepare('INSERT INTO pos_employees (business_id,name,phone,document,position,is_technician,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(owner.businessId,name,String(data.phone||'').trim(),String(data.document||'').trim(),position,isTechnician?1:0,data.active===false?0:1,now(),now()).run();
    if (isTechnician) {
      const config=await db.prepare('SELECT technician_commission_percent FROM pos_service_settings WHERE business_id=?').bind(owner.businessId).first<{technician_commission_percent:number}>();
      if(config) await db.prepare('INSERT INTO pos_service_technician_commissions (business_id,technician_id,commission_percent,updated_by_name,updated_at) VALUES (?,?,?,?,?) RETURNING technician_id').bind(owner.businessId,result.meta.last_row_id,config.technician_commission_percent,owner.name,now()).run();
    }
    await db.prepare('INSERT INTO pos_admin_activity (business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,?,?)').bind(owner.businessId,owner.id,result.meta.last_row_id,'create-employee',now()).run();
    await notificationEvent(db,owner,'info','Trabajador registrado','Se agregó un trabajador al equipo.','equipo',String(result.meta.last_row_id),'employee:'+result.meta.last_row_id).run();
    return result;
    });
    return json({ employee:{id:result.meta.last_row_id,name,phone:String(data.phone||'').trim(),document:String(data.document||'').trim(),position,is_technician:isTechnician?1:0,active:data.active===false?0:1} },201);
  }
  if (data.action === 'update-employee') {
    const owner = await current(request); if (!owner || owner.role !== 'owner') return json({ error: 'Solo el propietario puede editar trabajadores.' }, 403);
    const id=Number(data.employeeId),name=String(data.name||'').trim(),position=String(data.position||'').trim(),isTechnician=position==='Técnico'||Boolean(data.isTechnician);
    if (!Number.isSafeInteger(id) || id<1 || !name) return json({error:'Datos del trabajador incompletos.'},400);
    const updated=await env.DB.transaction(async db=>{
      await keepAuthorized(request,db,owner);
      const stamp=now();
      const employee=await db.prepare('UPDATE pos_employees SET name=?,phone=?,document=?,position=?,is_technician=?,updated_at=? WHERE business_id=? AND id=? RETURNING id').bind(name,String(data.phone||'').trim(),String(data.document||'').trim(),position,isTechnician?1:0,stamp,owner.businessId,id).first();
      if (!employee) return false;
      if (isTechnician) await db.prepare('INSERT INTO pos_service_technician_commissions (business_id,technician_id,commission_percent,updated_by_name,updated_at) SELECT business_id,?,technician_commission_percent,?,? FROM pos_service_settings WHERE business_id=? ON CONFLICT (technician_id) DO NOTHING RETURNING technician_id').bind(id,owner.name,stamp,owner.businessId).run();
      await db.prepare('INSERT INTO pos_admin_activity (business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,?,?)').bind(owner.businessId,owner.id,id,'update-employee',stamp).run();
      return true;
    });
    return updated?json({ok:true}):json({error:'Trabajador no disponible en este negocio.'},404);
  }
  if (data.action === 'delete-employee' || data.action === 'reactivate-employee') {
    const owner=await current(request);
    if (owner?.role!=='owner') return json({error:'Se requiere una sesión de propietario.'},403);
    const employeeId=Number(data.employeeId);
    if (!Number.isSafeInteger(employeeId) || employeeId<1) return json({error:'Trabajador inválido.'},400);
    const active=data.action==='reactivate-employee';
    const stamp=now();
    const updated=await env.DB.transaction(async db=>{
      await keepAuthorized(request,db,owner);
      const employee=await db.prepare('SELECT active FROM pos_employees WHERE business_id=? AND id=? FOR UPDATE').bind(owner.businessId,employeeId).first<{active:number}>();
      if(!employee)return false;
      if (Boolean(employee.active)===active) return true;
      await db.prepare('UPDATE pos_employees SET active=?,updated_at=? WHERE business_id=? AND id=?').bind(active?1:0,stamp,owner.businessId,employeeId).run();
      if (!active) {
        const worker=await db.prepare("UPDATE pos_users SET disabled_at=COALESCE(disabled_at,?) WHERE business_id=? AND employee_id=? AND role='worker' RETURNING id").bind(stamp,owner.businessId,employeeId).first<{id:number}>();
        if (worker) {
          await db.prepare('DELETE FROM pos_sessions WHERE business_id=? AND user_id=?').bind(owner.businessId,worker.id).run();
          await db.prepare('INSERT INTO pos_admin_activity (business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,?,?)').bind(owner.businessId,owner.id,worker.id,'disable-worker',stamp).run();
        }
      }
      await db.prepare('INSERT INTO pos_admin_activity (business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,?,?)').bind(owner.businessId,owner.id,employeeId,active?'reactivate-employee':'disable-employee',stamp).run();
      if (!active) await notificationEvent(db,owner,'info','Trabajador desactivado','Se desactivó un trabajador del equipo.','equipo',String(employeeId)).run();
      return true;
    });
    return updated ? json({ok:true}) : json({error:'Trabajador no disponible en este negocio.'},404);
  }
  if (data.action === 'assign-service-technician') {
    const actor = await current(request);
    if (!allowsOperation(actor,'Procesar reparaciones')) return json({error:'No tienes permiso para realizar esta operación.'},403); if (!actor || !canUseServices(actor)) return json({ error: 'No tienes permiso para asignar técnicos.' }, 403);
    const orderId = Number(data.orderId), technicianId = Number(data.technicianUserId);
    if (!Number.isSafeInteger(orderId) || orderId<1 || !Number.isSafeInteger(technicianId) || technicianId<1) return json({error:'Orden o técnico inválido.'},400);
    const failure=await env.DB.transaction(async db=>{
      await keepAuthorized(request,db,actor);
      const order = await db.prepare('SELECT status,commission_status,technician_user_id FROM pos_service_orders WHERE business_id=? AND id=? FOR UPDATE').bind(actor.businessId,orderId).first<any>();
      if (!order) return {error:'No encontramos esa orden.',status:404};
      if (['Entregado','Cancelado','Sin reparación'].includes(order.status) || ['pending','paid'].includes(order.commission_status)) return {error:'La orden ya está cerrada o liquidada.',status:409};
      const technician = await db.prepare("SELECT id,name FROM pos_employees WHERE business_id=? AND id=? AND is_technician=1 AND active=1 FOR SHARE").bind(actor.businessId,technicianId).first<any>();
      if (!technician) return {error:'Selecciona un técnico válido.',status:400};
      if (Number(order.technician_user_id)===technicianId) return null;
      const changedAt=now();
      await db.batch([db.prepare("UPDATE pos_service_orders SET technician_user_id=?,technician_name=?,commission_status='not_applicable',updated_at=? WHERE business_id=? AND id=?").bind(technician.id,technician.name,changedAt,actor.businessId,orderId),db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,note,actor_name,created_at) VALUES (? ,?,'Asignación',?,?,?)").bind(actor.businessId,orderId,`Técnico asignado: ${technician.name}.`,actor.name,changedAt)]);
      return null;
    });
    if (failure) return json({error:failure.error},failure.status);
    return json({ ok: true });
  }
  if (data.action === 'save-service-technician-commission') {
    const owner = await current(request); if (!owner || owner.role !== 'owner') return json({ error: 'Solo el propietario puede configurar comisiones.' }, 403);
    const technicianId = Number(data.technicianId), percent = Number(data.commissionPercent);
    if (!Number.isInteger(technicianId) || technicianId < 1 || !Number.isFinite(percent) || percent < 0 || percent > 100) return json({ error: 'El porcentaje debe estar entre 0 y 100.' }, 400);
    const changed = await env.DB.transaction(async db => {
    const technician = await db.prepare('SELECT id FROM pos_employees WHERE business_id=? AND id=? AND is_technician=1 FOR UPDATE').bind(owner.businessId,technicianId).first();
    if (!technician) return false;
    const previous = await db.prepare('SELECT commission_percent FROM pos_service_technician_commissions WHERE business_id=? AND technician_id=?').bind(owner.businessId,technicianId).first<any>();
    if (previous && Number(previous.commission_percent) === percent) return true;
    await db.prepare('INSERT INTO pos_service_technician_commissions (business_id,technician_id,commission_percent,updated_by_name,updated_at) VALUES (?,?,?,?,?) ON CONFLICT (technician_id) DO UPDATE SET business_id=EXCLUDED.business_id,commission_percent=EXCLUDED.commission_percent,updated_by_name=EXCLUDED.updated_by_name,updated_at=EXCLUDED.updated_at RETURNING technician_id').bind(owner.businessId,technicianId,percent,owner.name,now()).run();
    await db.prepare("INSERT INTO pos_commission_config_events (business_id,technician_id,field,previous_value,new_value,actor_id,actor_name,created_at) VALUES (?,?,'percent',?,?,?,?,?)").bind(owner.businessId,technicianId,previous ? String(previous.commission_percent) : null,String(percent),owner.id,owner.name,now()).run();
    return true;
    });
    return changed ? json({ok:true,percent}) : json({error:'No encontramos ese técnico en tu negocio.'},404);
  }
  if (data.action === 'save-employee-salary') {
    const owner = await current(request); if (!owner || owner.role !== 'owner') return json({ error: 'Solo el propietario puede configurar sueldos.' }, 403);
    const employeeId = Number(data.employeeId), salary = Number(data.salary);
    if (!Number.isInteger(employeeId) || employeeId < 1 || !Number.isFinite(salary) || salary < 0) return json({ error: 'Sueldo no válido.' }, 400);
    const employee = await env.DB.prepare('SELECT id FROM pos_employees WHERE business_id=? AND id=?').bind(owner.businessId,employeeId).first();
    if (!employee) return json({ error: 'No encontramos ese trabajador en tu negocio.' }, 404);
    await env.DB.prepare('INSERT INTO pos_employee_payroll (business_id,employee_id,salary,updated_by_name,updated_at) VALUES (?,?,?,?,?) ON CONFLICT (employee_id) DO UPDATE SET business_id=EXCLUDED.business_id,salary=EXCLUDED.salary,updated_by_name=EXCLUDED.updated_by_name,updated_at=EXCLUDED.updated_at RETURNING employee_id').bind(owner.businessId,employeeId,salary,owner.name,now()).run();
    return json({ ok: true, salary });
  }
  if (data.action === 'update-service-order') {
    const actor = await current(request); if (actor?.role !== 'owner') return json({ error: 'No tienes permiso para editar órdenes de servicio.' }, 403);
    const id = Number(data.orderId); if (!Number.isInteger(id) || id < 1) return json({ error: 'Orden no válida.' }, 400);
    const existing = await env.DB.prepare('SELECT id FROM pos_service_orders WHERE business_id=? AND id=?').bind(actor.businessId,id).first(); if (!existing) return json({ error: 'No encontramos esa orden.' }, 404);
    await env.DB.prepare(`UPDATE pos_service_orders SET customer_name=?,customer_phone=?,customer_document=?,device_brand=?,device_model=?,device_identifier=?,device_password=COALESCE(?,device_password),accessories=?,physical_condition=?,reported_issue=?,planned_service=?,notes=?,estimated_total=?,parts_cost=?,final_total=?,updated_at=? WHERE business_id=? AND id=?`).bind(String(data.customerName||'').trim(),String(data.customerPhone||'').trim(),String(data.customerDocument||'').trim(),String(data.deviceBrand||'').trim(),String(data.deviceModel||'').trim(),String(data.deviceIdentifier||'').trim(),typeof data.devicePassword === 'string' ? encryptDeviceKey(data.devicePassword.trim(),actor.businessId) : null,String(data.accessories||'').trim(),String(data.physicalCondition||'').trim(),String(data.reportedIssue||'').trim(),String(data.plannedService||'').trim(),String(data.notes||'').trim(),Math.max(0,Math.round(Number(data.estimatedTotal)||0)),Math.max(0,Math.round(Number(data.partsCost)||0)),Math.max(0,Math.round(Number(data.finalTotal)||0)),now(),actor.businessId,id).run();
    await env.DB.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,note,actor_name,created_at) VALUES (? ,?,'Edición',?,?,?)").bind(actor.businessId,id,String(data.changeNote||'Datos de la orden actualizados.'),actor.name,now()).run();
    return json({ ok: true });
  }
  if (data.action === 'reschedule-service-order') {
    const actor = await current(request);
    if (actor?.role !== 'owner') return json({ error: 'Solo el propietario puede reprogramar órdenes.' }, 403);
    const id = Number(data.orderId), promised = String(data.estimatedDeliveryAt || '').trim(), reason = String(data.reason || '').trim();
    if (!Number.isSafeInteger(id) || id < 1 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(promised) || !Number.isFinite(Date.parse(promised)) || !reason || reason.length > 500) return json({error:'Indica una fecha válida y un motivo de hasta 500 caracteres.'},400);
    const failure = await env.DB.transaction(async db => {
      const order = await db.prepare('SELECT estimated_delivery_at,status FROM pos_service_orders WHERE business_id=? AND id=? FOR UPDATE').bind(actor.businessId,id).first<any>();
      if (!order) return { error: 'No encontramos esa orden.', status: 404 };
      if (['Entregado','Cancelado','Sin reparación'].includes(order.status)) return {error:'La orden ya está cerrada.',status:409};
      if (order.estimated_delivery_at === promised) return null;
      const stamp = now();
      await db.batch([
        db.prepare('UPDATE pos_service_orders SET estimated_delivery_at=?,updated_at=? WHERE business_id=? AND id=?').bind(promised,stamp,actor.businessId,id),
        db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,note,actor_name,created_at) VALUES (?,?,'Reprogramación',?,?,?)").bind(actor.businessId,id,(order.estimated_delivery_at || 'Sin fecha anterior') + ' → ' + promised + ' · ' + reason,actor.name,stamp),
      ]);
      return null;
    });
    return failure ? json({error:failure.error},failure.status) : json({ok:true});
  }
  if (data.action === 'delete-service-order') {
    return json({ error: 'Las órdenes de servicio no se pueden borrar. Conserva el historial completo para control y trazabilidad.' }, 403);
  }
  if (data.action === 'service-inventory-part') {
    const actor = await current(request);
    if (!actor || !canUseServices(actor) || (actor.role !== 'owner' && !actor.permissions?.includes('Gestionar repuestos de inventario'))) return json({ error: 'No tienes permiso para gestionar repuestos de inventario.' }, 403);
    const orderId = Number(data.orderId);
    const productId = String(data.productId || '');
    const quantity = Number(data.quantity);
    const requestId = String(data.requestId || '');
    const movementId = Number(data.movementId || 0);
    const reason = String(data.reason || '').trim();
    if (!Number.isSafeInteger(orderId) || orderId < 1 || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000000 || !/^[a-zA-Z0-9-]{16,80}$/.test(requestId) || !Number.isSafeInteger(movementId) || movementId < 0 || reason.length > 500 || (movementId && (data.returnedPhysically !== true || !reason))) return json({ error: 'Verifica la cantidad y confirma el retorno físico cuando corresponda.' }, 400);
    const result = await env.DB.transaction(async db => {
      await keepAuthorized(request,db,actor);
      const order = await db.prepare('SELECT id,status,order_number FROM pos_service_orders WHERE business_id=? AND id=? FOR UPDATE').bind(actor.businessId,orderId).first<any>();
      if (!order) return { status: 404, error: 'No encontramos esa orden.' };
      const state = await db.prepare('SELECT products,sales,categories,receipt_settings,updated_at FROM pos_business_state WHERE business_id=? FOR UPDATE').bind(actor.businessId).first<any>();
      if (!state) return { status: 409, error: 'El inventario no está disponible.' };
      let products = JSON.parse(state.products || '[]');
      let updatedAt = state.updated_at;
      const previous = await db.prepare('SELECT id,order_id FROM pos_service_stock_movements WHERE business_id=? AND request_id=?').bind(actor.businessId,requestId).first<any>();
      if (previous && Number(previous.order_id) !== orderId) return { status: 409, error: 'La referencia ya pertenece a otra orden.' };
      if (!previous) {
        if (!movementId && ['Entregado','Cancelado','Sin reparación'].includes(order.status)) return { status: 409, error: 'Esta orden está cerrada.' };
        const source = movementId ? await db.prepare('SELECT * FROM pos_service_stock_movements WHERE business_id=? AND order_id=? AND id=? AND source_id IS NULL').bind(actor.businessId,orderId,movementId).first<any>() : null;
        if (movementId && !source) return { status: 404, error: 'No encontramos ese consumo.' };
        if (source) {
          const returned = await db.prepare('SELECT COALESCE(SUM(quantity),0) AS quantity FROM pos_service_stock_movements WHERE business_id=? AND source_id=?').bind(actor.businessId,movementId).first<any>();
          if (quantity + Number(returned?.quantity || 0) > Number(source.quantity)) return { status: 409, error: 'El retorno supera las unidades pendientes.' };
        }
        const product = products.find((item: any) => String(item.id) === (source?.product_id || productId));
        if (!product || product.archivedAt || product.serialized || (!source && (product.usage === "sale" || Number(product.stock) < quantity))) return { status: 409, error: 'El producto no está disponible para este movimiento.' };
        const before = Number(product.stock), after = before + (source ? quantity : -quantity);
        const unitCost = Number(source?.unit_cost ?? product.cost ?? 0);
        updatedAt = now();
        products = products.map((item: any) => item.id === product.id ? { ...item, stock: after } : item);
        await db.prepare('INSERT INTO pos_service_stock_movements (business_id,order_id,product_id,product_name,quantity,before_stock,after_stock,unit_cost,source_id,reason,request_id,actor_id,actor_name,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(actor.businessId,orderId,String(product.id),product.name,quantity,before,after,unitCost,source?.id ?? null,reason || 'Consumo de repuesto',requestId,actor.id,actor.name,updatedAt).run();
        await db.prepare('UPDATE pos_business_state SET products=?,updated_at=? WHERE business_id=?').bind(JSON.stringify(products),updatedAt,actor.businessId).run();
        if (order.status !== 'Entregado') await db.prepare('UPDATE pos_service_orders SET parts_cost=GREATEST(0,parts_cost+?),updated_at=? WHERE business_id=? AND id=?').bind(Math.round(unitCost * quantity) * (source ? -1 : 1),updatedAt,actor.businessId,orderId).run();
        await db.prepare('INSERT INTO pos_service_order_events (business_id,order_id,event_type,note,actor_name,created_at) VALUES (?,?,?,?,?,?)').bind(actor.businessId,orderId,source ? 'Retorno físico de repuesto' : 'Consumo de inventario',product.name + ' × ' + quantity + ' · ' + (reason || 'Consumo de repuesto'),actor.name,updatedAt).run();
      }
      const movements = await db.prepare('SELECT * FROM pos_service_stock_movements WHERE business_id=? AND order_id=? ORDER BY id').bind(actor.businessId,orderId).all<any>();
      const refreshedOrder = await db.prepare('SELECT parts_cost FROM pos_service_orders WHERE business_id=? AND id=?').bind(actor.businessId,orderId).first<any>();
      return { movements: movements.results, partsCost: Number(refreshedOrder?.parts_cost || 0), businessState: { products, sales: canReadSales(actor) ? JSON.parse(state.sales || '[]') : [], categories: JSON.parse(state.categories || '[]'), receiptSettings: receiptSettings(JSON.parse(state.receipt_settings || '{}')), updatedAt } };
    });
    return 'error' in result ? json({error:result.error},result.status) : json(businessPayload(result,actor));
  }
  if (data.action === 'process-service-order') {
    const actor = await current(request);
    if (!allowsOperation(actor,'Procesar reparaciones')) return json({error:'No tienes permiso para realizar esta operación.'},403); if (!actor || !canUseServices(actor)) return json({ error: 'No tienes permiso para procesar órdenes.' }, 403);
    if (data.markReady===true && !allowsOperation(actor,'Finalizar reparaciones')) return json({error:'No tienes permiso para dejar equipos listos.'},403);
    const maySetValue=allowsOperation(actor,'Definir valores de reparación');
    const mayEditParts=allowsOperation(actor,'Registrar repuestos comprados');
    if (!mayEditParts && data.parts !== undefined) return json({error:'No tienes permiso para registrar repuestos comprados.'},403);
    const id = Number(data.orderId); if (!Number.isInteger(id) || id < 1) return json({ error: 'Orden no válida.' }, 400);
    const failure = await env.DB.transaction(async db => {
      await keepAuthorized(request,db,actor);
      const order = await db.prepare('SELECT order_number,status,commission_status,final_total,parts_cost FROM pos_service_orders WHERE business_id=? AND id=? FOR UPDATE').bind(actor.businessId,id).first<any>(); if (!order) return { error: 'No encontramos esa orden.', status: 404 };
      if(['Entregado','Cancelado','Sin reparación'].includes(order.status))return { error: 'Esta orden ya está cerrada.', status: 409 };
      const technicianId=Number(data.technicianUserId||0),technician=await db.prepare("SELECT id,name FROM pos_employees WHERE business_id=? AND id=? AND is_technician=1 AND active=1").bind(actor.businessId,technicianId).first<any>();
      if(!technician)return { error: 'Selecciona el técnico activo que realizó la reparación.', status: 400 };
      if(['pending','paid'].includes(order.commission_status))return { error: 'Esta orden ya generó una comisión y no permite cambiar de técnico.', status: 409 };
      const diagnosis=String(data.diagnosis||'').trim(), report=String(data.technicalReport||'').trim(), parts=String(data.partsUsed||'').trim();
      const suppliedParts=(Array.isArray(data.parts)?data.parts:[]).map((item:any)=>({amount:Math.max(0,Math.round(Number(item?.amount)||0)),paymentMethod:['Efectivo','Tarjeta','Transferencia','Crédito','Otro'].includes(String(item?.paymentMethod))?String(item.paymentMethod):'Efectivo',supplier:String(item?.supplier||'').trim().slice(0,160),note:String(item?.note||'').trim().slice(0,500)})).filter((item:any)=>item.amount>0);
      const currentValue=Number(order.final_total || 0);
      const finalTotal=data.finalTotal===undefined ? currentValue : Number(data.finalTotal);
      if (!Number.isSafeInteger(finalTotal) || finalTotal<0 || finalTotal>2147483647) return {error:'Ingresa un valor final válido.',status:400};
      if (!maySetValue && finalTotal!==currentValue) return {error:'No tienes permiso para definir el valor final.',status:403};
      const storedParts = mayEditParts && !maySeeCost(actor) ? await db.prepare('SELECT 1 FROM pos_service_parts WHERE business_id=? AND order_id=? LIMIT 1').bind(actor.businessId,id).first() : null;
      if (storedParts && suppliedParts.length) return {error:'Los repuestos comprados de esta orden ya están registrados. El propietario puede corregirlos.',status:409};
      const replaceParts=mayEditParts && Array.isArray(data.parts) && !storedParts;
      const partsCost=suppliedParts.reduce((total:number,item:any)=>total+item.amount,0);
      if (!diagnosis && !report) return { error: 'Registra el diagnóstico o el trabajo técnico realizado.', status: 400 };
      if(data.markReady===true&&finalTotal<=0)return { error: 'Registra el valor final real antes de dejar el equipo listo.', status: 400 };
      const changedAt=now();
      await db.batch([
        db.prepare("UPDATE pos_service_orders SET technician_user_id=?,technician_name=?,commission_status='not_applicable',diagnosis=?,technical_report=?,parts_used=?,repair_completed_at=CASE WHEN ? THEN ? ELSE repair_completed_at END,final_total=?,parts_cost=CASE WHEN ? THEN ?+(SELECT ROUND(COALESCE(SUM(CASE WHEN source_id IS NULL THEN quantity*unit_cost ELSE -quantity*unit_cost END),0)) FROM pos_service_stock_movements WHERE business_id=? AND order_id=?) ELSE parts_cost END,updated_at=? WHERE business_id=? AND id=?").bind(technician.id,technician.name,diagnosis,report,parts,data.markReady===true,changedAt,finalTotal,replaceParts,partsCost,actor.businessId,id,changedAt,actor.businessId,id),
        ...(replaceParts ? [db.prepare('DELETE FROM pos_service_parts WHERE business_id=? AND order_id=?').bind(actor.businessId,id),...suppliedParts.map((item:any)=>db.prepare('INSERT INTO pos_service_parts (business_id,order_id,amount,payment_method,supplier,note,actor_name,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(actor.businessId,id,item.amount,item.paymentMethod,item.supplier,item.note,actor.name,changedAt))] : []),
        db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,note,actor_name,created_at) VALUES (? ,?,'Proceso técnico',?,?,?)").bind(actor.businessId,id,`${technician.name} tomó la orden y registró la reparación terminada. La comisión queda pendiente hasta la entrega al cliente.`,actor.name,changedAt),
        ...(data.markReady===true?[db.prepare("UPDATE pos_service_orders SET status='Reparado / listo para entregar' WHERE business_id=? AND id=?").bind(actor.businessId,id),db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,to_status,note,actor_name,created_at) VALUES (? ,?,'Cambio de estado','Reparado / listo para entregar',?,?,?)").bind(actor.businessId,id,'Proceso técnico completado.',actor.name,changedAt)]:[]),
      ]);
      return null;
    });
    if (failure) return json({ error: failure.error }, failure.status);
    return json({ ok:true });
  }
  if (data.action === 'update-service-status') {
    const actor = await current(request);
    const id = Number(data.orderId), status = String(data.status || ''), note = String(data.note || '').trim();
    if (!actor || !allowsOperation(actor,status==='Entregado'?'Entregar equipos':'Cambiar estado de órdenes')) return json({error:'No tienes permiso para actualizar la orden a ese estado.'},403);
    if (!Number.isInteger(id) || !serviceStatuses.includes(status)) return json({ error: 'Orden o estado no válido.' }, 400);
    if(status==='Reparado / listo para entregar')return json({error:'Completa el formulario de reparación para dejar el equipo listo.'},409);
    if (['Cancelado','Sin reparación'].includes(status) && !note) return json({ error: 'Debes explicar por qué la orden queda en ese estado.' }, 400);
    const failure = await env.DB.transaction(async db => {
      await keepAuthorized(request,db,actor);
      await db.prepare('SELECT id FROM pos_service_orders WHERE business_id=? AND id=? FOR UPDATE').bind(actor.businessId,id).first();
      const order = await db.prepare('SELECT order_number,status,technician_user_id,technician_name,final_total,estimated_total,parts_cost,commission_status,COALESCE((SELECT SUM(amount) FROM pos_service_payments WHERE business_id=pos_service_orders.business_id AND order_id=pos_service_orders.id),0) AS paid_total FROM pos_service_orders WHERE business_id=? AND id=?').bind(actor.businessId,id).first<any>(); if (!order) return { error: 'No encontramos esa orden.', status: 404 };
      if (status === order.status) return null;
      if (['Entregado','Cancelado','Sin reparación'].includes(order.status)) return {error:'La orden ya está cerrada.',status:409};
      if(status==='Entregado'&&order.status!=='Reparado / listo para entregar')return { error: 'Primero el técnico debe completar la reparación y dejar el equipo listo.', status: 409 };
      const finalTotal = Number(order.final_total || 0);
      const deliveredPartsCost = Number(order.parts_cost || 0);
      if (status === 'Entregado' && finalTotal <= 0) return { error: 'Registra el valor final de la reparación antes de entregar.', status: 409 };
      const deliveryTechnician=status==='Entregado'&&order.technician_user_id?await db.prepare(`SELECT e.id,e.name,c.commission_percent,COALESCE((SELECT commission_mode FROM pos_service_settings WHERE business_id=e.business_id),'net_parts') AS commission_mode FROM pos_employees e JOIN pos_service_technician_commissions c ON c.technician_id=e.id AND c.business_id=e.business_id WHERE e.business_id=? AND e.id=? AND e.is_technician=1 AND e.active=1`).bind(actor.businessId,order.technician_user_id).first<any>():null;
      if(status==='Entregado'&&!deliveryTechnician)return { error: 'La reparación debe ser tomada por un técnico con porcentaje personalizado antes de entregarla.', status: 409 };
      const recipient=String(data.deliveryRecipient||'').trim(), recipientDocument=String(data.deliveryDocument||'').trim(), deliveryNotes=String(data.deliveryNotes||'').trim();
      if (status === 'Entregado' && !recipient) return { error: 'Registra quién recibe el equipo para completar la salida.', status: 400 };
      const changedAt = now();
      const paymentMethod=String(data.paymentMethod||'Efectivo');
      if(status==='Entregado'&&!['Efectivo','Tarjeta','Transferencia'].includes(paymentMethod)) return { error: 'Selecciona un medio de pago válido.', status: 400 };
      const outstanding=Math.max(0,finalTotal-Number(order.paid_total||0));
      if(status==='Entregado' && outstanding>0 && !allowsOperation(actor,'Registrar pagos de reparaciones')) return {error:'El saldo debe ser registrado por una cuenta autorizada antes de entregar.',status:403};
      const shift=status==='Entregado'&&outstanding>0?await db.prepare("SELECT id FROM pos_cash_shifts WHERE business_id=? AND status='open' AND parked_at IS NULL AND reconciliation_started_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE").bind(actor.businessId).first<any>():null;
      if(status==='Entregado'&&outstanding>0&&!shift)return { error: 'Abre la caja antes de entregar para registrar automáticamente el pago.', status: 409 };
      const updates:any[]=[db.prepare("UPDATE pos_service_orders SET status=?,updated_at=?,delivered_at=CASE WHEN ?='Entregado' THEN ? ELSE delivered_at END,final_total=CASE WHEN ?='Entregado' THEN ? ELSE final_total END,parts_cost=CASE WHEN ?='Entregado' THEN ? ELSE parts_cost END,delivery_recipient=CASE WHEN ?='Entregado' THEN ? ELSE delivery_recipient END,delivery_document=CASE WHEN ?='Entregado' THEN ? ELSE delivery_document END,delivery_notes=CASE WHEN ?='Entregado' THEN ? ELSE delivery_notes END WHERE business_id=? AND id=?").bind(status,changedAt,status,changedAt,status,finalTotal,status,deliveredPartsCost,status,recipient,status,recipientDocument,status,deliveryNotes,actor.businessId,id),db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,from_status,to_status,note,actor_name,created_at) VALUES (?,?,'Cambio de estado',?,?,?,?,?)").bind(actor.businessId,id,order.status,status,note,actor.name,changedAt)];
      if(status==='Entregado') updates.push(db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,note,actor_name,created_at) VALUES (?,?,'Salida / entrega',?,?,?)").bind(actor.businessId,id,`Equipo entregado a ${recipient}${recipientDocument?` · Documento: ${recipientDocument}`:''}${deliveryNotes?` · ${deliveryNotes}`:''}.`,actor.name,changedAt));
      if(status==='Entregado'&&deliveryTechnician&&!['pending','paid'].includes(order.commission_status)){const percent=Number(deliveryTechnician.commission_percent);const base=Math.max(0,finalTotal-(deliveryTechnician.commission_mode==='net' ? 0 : deliveredPartsCost)),commission=Math.round(base*percent/100);updates.push(db.prepare("UPDATE pos_service_orders SET commission_percent=?,commission_base=?,commission_amount=?,commission_mode=?,commission_status='pending',commission_settled_at=? WHERE business_id=? AND id=?").bind(percent,base,commission,deliveryTechnician.commission_mode,changedAt,actor.businessId,id),db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,note,actor_name,created_at) VALUES (?,?,'Liquidación',?,?,?)").bind(actor.businessId,id,`Comisión de ${deliveryTechnician.name}: ${cop(commission)} (${percent}% de ${cop(base)}).`,actor.name,changedAt));}
      if(status==='Entregado'&&outstanding>0){const column=paymentMethod==='Efectivo'?'repair_cash_income':paymentMethod==='Tarjeta'?'repair_card_income':'repair_transfer_income';updates.push(db.prepare('INSERT INTO pos_service_payments (business_id,order_id,shift_id,kind,payment_method,amount,actor_name,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(actor.businessId,id,shift.id,'Saldo',paymentMethod,outstanding,actor.name,changedAt),db.prepare(`UPDATE pos_cash_shifts SET ${column}=${column}+? WHERE business_id=? AND id=?`).bind(outstanding,actor.businessId,shift.id),db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,note,actor_name,created_at) VALUES (?,?,'Pago automático',?,?,?)").bind(actor.businessId,id,`Pago automático de ${cop(outstanding)} mediante ${paymentMethod} al entregar.`,actor.name,changedAt));}
      await db.batch(updates);
      return null;
    });
    if (failure) return json({ error: failure.error }, failure.status);
    return json({ ok: true, cashShift: await activeCashShift(actor) });
  }
  if (data.action === 'pay-technician-commission') {
    const owner=await current(request); if(!owner||owner.role!=='owner')return json({error:'Solo el propietario puede pagar comisiones.'},403);
    const orderId=Number(data.orderId);
    const result = await env.DB.transaction(async db => {
      const locked = await db.prepare("SELECT id FROM pos_service_orders WHERE business_id=? AND id=? FOR UPDATE").bind(owner.businessId,orderId).first();
      if (!locked) return json({error:"No encontramos esa orden."},404);
      if(await db.prepare('SELECT id FROM pos_technician_settlement_items WHERE business_id=? AND order_id=?').bind(owner.businessId,orderId).first()) return json({error:'Registra el pago desde Pago de técnicos para conservar su liquidación.'},409);
      const order=await db.prepare("SELECT order_number,technician_name,commission_amount,commission_status,status,final_total FROM pos_service_orders WHERE business_id=? AND id=?").bind(owner.businessId,orderId).first<any>(); if(!order)return json({error:'No encontramos esa orden.'},404); if(order.commission_status!=='pending')return json({error:'Esta comisión no está pendiente.'},409);
      const payments = await db.prepare('SELECT COALESCE(SUM(amount),0) AS total FROM pos_service_payments WHERE business_id=? AND order_id=?').bind(owner.businessId,orderId).first<any>();
      if (order.status !== 'Entregado' || Number(payments?.total || 0) < Number(order.final_total || 0)) return json({error:'La reparación todavía no está entregada y cobrada.'},409);
      const shift=await db.prepare("SELECT * FROM pos_cash_shifts WHERE business_id=? AND status='open' AND parked_at IS NULL AND reconciliation_started_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE").bind(owner.businessId).first<any>(); if(!shift)return json({error:'Abre la caja para registrar el pago de la comisión.'},409); const paidAt=now(),amount=Number(order.commission_amount||0),reason=`Comisión ${order.order_number} · ${order.technician_name}`;
      if (amount > expectedCash(shift)) return json({error:"No hay suficiente efectivo para pagar la comisión."},409);
      await db.batch([db.prepare("UPDATE pos_service_orders SET commission_status='paid',commission_paid_at=?,commission_paid_by_name=?,updated_at=? WHERE business_id=? AND id=?").bind(paidAt,owner.name,paidAt,owner.businessId,orderId),db.prepare("INSERT INTO pos_cash_movements (business_id,shift_id,type,amount,reason,actor_name,created_at) VALUES (? ,?,'out',?,?,?,?)").bind(owner.businessId,shift.id,amount,reason,owner.name,paidAt),db.prepare("UPDATE pos_cash_shifts SET cash_outs=cash_outs+? WHERE business_id=? AND id=?").bind(amount,owner.businessId,shift.id),db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,note,actor_name,created_at) VALUES (?,?,'Pago de comisión',?,?,?)").bind(owner.businessId,orderId,`${cop(amount)} pagados a ${order.technician_name}.`,owner.name,paidAt)]);
      return null;
    });
    return result || json({ok:true,cashShift:await activeCashShift(owner)});
  }
  if (data.action === 'add-service-payment') {
    const actor = await current(request);
    if (!allowsOperation(actor,'Registrar pagos de reparaciones')) return json({error:'No tienes permiso para realizar esta operación.'},403); if (!actor || !canUseServices(actor)) return json({ error: 'No tienes permiso para registrar pagos de reparaciones.' }, 403);
    const id = Number(data.orderId), amount = Math.round(Number(data.amount)), method = String(data.paymentMethod || ''), kind = data.kind === 'Saldo' ? 'Saldo' : 'Anticipo';
    const requestRef = String(data.requestId || '').trim();
    if (!requestRef || requestRef.length > 100) return json({error:'Referencia de pago no válida.'},400);
    if (!Number.isInteger(id) || !Number.isFinite(amount) || amount <= 0 || !['Efectivo','Tarjeta','Transferencia'].includes(method)) return json({ error: 'Completa un pago válido.' }, 400);
    const failure = await env.DB.transaction(async db => {
      await keepAuthorized(request,db,actor);
      const order = await db.prepare('SELECT order_number,status,final_total,estimated_total FROM pos_service_orders WHERE id=? AND business_id=? FOR UPDATE').bind(id,actor.businessId).first<any>(); if (!order) return { error: 'No encontramos esa orden.', status: 404 };
      if (requestRef) {
        const previous = await db.prepare('SELECT amount,payment_method,kind FROM pos_service_payments WHERE business_id=? AND order_id=? AND request_ref=?').bind(actor.businessId,id,requestRef).first<any>();
        if (previous) return Number(previous.amount) === amount && previous.payment_method === method && previous.kind === kind ? null : {error:'La referencia ya corresponde a otro pago.',status:409};
      }
      if (['Entregado','Cancelado','Sin reparación'].includes(order.status)) return {error:'La orden ya está cerrada.',status:409};
      const total = Number(order.final_total || order.estimated_total || 0);
      const paid = await db.prepare('SELECT COALESCE(SUM(amount),0) AS total FROM pos_service_payments WHERE business_id=? AND order_id=?').bind(actor.businessId,id).first<any>();
      if (total && amount > Math.max(0,total - Number(paid?.total || 0))) return {error:'El pago supera el saldo pendiente.',status:409};
      const shift = await db.prepare("SELECT id FROM pos_cash_shifts WHERE business_id=? AND status='open' AND parked_at IS NULL AND reconciliation_started_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE").bind(actor.businessId).first<any>(); if (!shift) return { error: 'Abre la caja antes de registrar un pago.', status: 409 };
      const column = method === 'Efectivo' ? 'repair_cash_income' : method === 'Tarjeta' ? 'repair_card_income' : 'repair_transfer_income'; const createdAt = now();
      await db.batch([db.prepare('INSERT INTO pos_service_payments (business_id,order_id,shift_id,kind,payment_method,amount,actor_name,created_at,request_ref) VALUES (?,?,?,?,?,?,?,?,?)').bind(actor.businessId,id,shift.id,kind,method,amount,actor.name,createdAt,requestRef || null),db.prepare(`UPDATE pos_cash_shifts SET ${column}=${column}+? WHERE id=? AND business_id=? AND status='open'`).bind(amount,shift.id,actor.businessId),db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,note,actor_name,created_at) VALUES (?,?,'Pago',?,?,?)").bind(actor.businessId,id,`${kind} por ${cop(amount)} mediante ${method}.`,actor.name,createdAt)]);
      return null;
    });
    if (failure) return json({ error: failure.error }, failure.status);
    return json({ ok: true, cashShift: await activeCashShift(actor) });
  }
  if (data.action === 'create-service-refund') {
    const actor = await current(request); if (!actor || !canRegisterReturns(actor)) return json({ error: 'No tienes permiso para registrar devoluciones.' }, 403);
    const orderId = Number(data.orderId), amount = Number(data.amount), reason = String(data.reason || '').trim(), requestRef = String(data.requestId || '');
    const breakdown = refundBreakdown(data.paymentBreakdown, String(data.paymentMethod || ''), amount);
    const method = breakdown && refundMethods.filter(key => breakdown[key] > 0).length === 1 ? refundMethods.find(key => breakdown[key] > 0)! : 'Mixto';
    const cash = breakdown?.Efectivo || 0;
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestRef) || reason.length > 500) return json({error:'Referencia o motivo de devolución inválido.'},400);
    if (!Number.isSafeInteger(orderId) || orderId < 1 || !Number.isSafeInteger(amount) || amount <= 0 || !breakdown || !reason) return json({ error: 'Completa orden, valor, medio de devolución y motivo.' }, 400);
    const result = await env.DB.transaction(async db => {
      await keepAuthorized(request,db,actor);
      const order = await db.prepare(`SELECT o.id,o.order_number,o.status,o.commission_status,o.commission_base,o.commission_mode,o.commission_percent,o.commission_amount,o.final_total,o.parts_cost,COALESCE((SELECT SUM(amount) FROM pos_service_payments p WHERE p.business_id=o.business_id AND p.order_id=o.id),0) AS paid_total,
        COALESCE((SELECT SUM(CASE WHEN r.compensates_id IS NULL THEN r.amount ELSE -r.amount END) FROM pos_returns r WHERE r.business_id=o.business_id AND r.source_type='service_order' AND r.source_id=o.id::text),0) AS returned_total FROM pos_service_orders o WHERE o.business_id=? AND o.id=? FOR UPDATE`).bind(actor.businessId,orderId).first<any>();
      if (!order) return { error: 'No encontramos esa orden.', status: 404 };
      const previous = await db.prepare("SELECT * FROM pos_returns WHERE business_id=? AND source_type='service_order' AND source_id=? AND request_ref=?").bind(actor.businessId,String(order.id),requestRef).first<any>();
      if (previous) return {record:previous,shift:previous.shift_id};
      if (amount > Number(order.paid_total) - Number(order.returned_total)) return { error: 'El valor supera lo recibido y aún no devuelto en esta orden.', status: 400 };
      const paidByMethod = await db.prepare("SELECT payment_method,SUM(amount) AS total FROM pos_service_payments WHERE business_id=? AND order_id=? GROUP BY payment_method").bind(actor.businessId,orderId).all<any>();
      const past = await db.prepare("SELECT amount,payment_method,payment_breakdown FROM pos_returns r WHERE business_id=? AND source_type='service_order' AND source_id=? AND compensates_id IS NULL AND NOT EXISTS (SELECT 1 FROM pos_returns c WHERE c.business_id=r.business_id AND c.compensates_id=r.id) ORDER BY id").bind(actor.businessId,String(order.id)).all<any>();
      const original = {Efectivo:0,Tarjeta:0,Transferencia:0};
      for (const key of refundMethods) original[key] = Number(paidByMethod.results.find(row=>row.payment_method===key)?.total || 0);
      const limits = remainingRefundMethods(original,past.results);
      const authorization = String(data.methodReason || '').trim();
      if (refundMethods.some(key=>breakdown[key]>limits[key]) && (actor.role !== 'owner' || !authorization || authorization.length > 500)) return {error:'El cambio de medio requiere autorización del propietario y justificación.',status:403};
      const shift = cash > 0 ? await db.prepare("SELECT * FROM pos_cash_shifts WHERE business_id=? AND status='open' AND parked_at IS NULL AND reconciliation_started_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE").bind(actor.businessId).first<any>() : null;
      if (cash > 0 && !shift) return { error: 'Abre caja antes de devolver efectivo.', status: 409 };
      if (shift && cash > expectedCash(shift)) return {error:'No hay suficiente efectivo en caja.',status:409};
      if (order.commission_status === 'pending' && await db.prepare("SELECT id FROM pos_technician_settlement_items WHERE business_id=? AND order_id=?").bind(actor.businessId,orderId).first()) {
        return {error:'Esta comisión tiene una liquidación pendiente de conciliar. No se registró la devolución.',status:409};
      }
      const createdAt = now();
      const insert = await db.prepare("INSERT INTO pos_returns (business_id,return_type,source_type,source_id,source_number,amount,payment_method,reason,restock,items,actor_name,shift_id,created_at,request_ref,payment_breakdown) VALUES (?,'service_refund','service_order',?,?,?,?,?,0,'[]',?,?,?,?,?) RETURNING id").bind(actor.businessId,String(order.id),order.order_number,amount,method,reason + (authorization ? " · Justificación del medio: " + authorization : ""),actor.name,shift?.id || null,createdAt,requestRef,JSON.stringify(breakdown)).first<any>();
      const statements = [
        db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,from_status,to_status,note,actor_name,created_at) VALUES (?,?,'Devolución',?,?,?,?,?)").bind(actor.businessId,order.id,order.status,order.status,`Devolución de ${cop(amount)} por ${method}. Motivo: ${reason}`,actor.name,createdAt),
      ];
      if (['pending','paid'].includes(order.commission_status) && order.commission_percent != null) {
        const grossBase = Math.max(0,Number(order.final_total || 0) - (order.commission_mode==='net' ? 0 : Number(order.parts_cost || 0)));
        const percent = Number(order.commission_percent);
        const afterRefund = Math.max(0,grossBase - Number(order.returned_total) - amount);
        const recalculated = Math.round(afterRefund * percent / 100);
        const previous = Math.round(Math.max(0,grossBase - Number(order.returned_total)) * percent / 100);
        if (order.commission_status === 'pending') statements.push(
          db.prepare("UPDATE pos_service_orders SET commission_base=?,commission_amount=? WHERE business_id=? AND id=?").bind(afterRefund,recalculated,actor.businessId,orderId),
          db.prepare("UPDATE pos_returns SET commission_delta=? WHERE business_id=? AND id=?").bind(recalculated-Number(order.commission_amount),actor.businessId,insert.id),
        );
        const note = 'Devolución #' + insert.id + ' · Comisión ' + order.commission_status + ' · ' + cop(previous) + ' → ' + cop(recalculated)
          + (order.commission_status === 'paid' ? ' · Pago histórico conservado; diferencia para revisión.' : ' · Saldo pendiente actualizado.');
        statements.push(db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,note,actor_name,created_at) VALUES (?,?,'Ajuste de comisión por devolución',?,?,?)").bind(actor.businessId,orderId,note,actor.name,createdAt));
      }
      if (shift) statements.push(db.prepare("INSERT INTO pos_cash_movements (business_id,shift_id,type,amount,reason,actor_name,created_at) VALUES (?,?,'out',?,?,?,?)").bind(actor.businessId,shift.id,cash,`Devolución orden ${order.order_number} · ${reason}`,actor.name,createdAt),db.prepare('UPDATE pos_cash_shifts SET cash_outs=cash_outs+? WHERE id=? AND business_id=?').bind(cash,shift.id,actor.businessId));
      statements.push(notificationEvent(db,actor,'critical','Devolución de reparación','Se registró una devolución de '+cop(amount)+'.','devolución',String(insert.id),'return:'+insert.id));
      await db.batch(statements);
      return { record: { id: insert?.id, return_type: 'service_refund', source_number: order.order_number, amount, payment_method: method, payment_breakdown: JSON.stringify(breakdown), reason, actor_name: actor.name, created_at: createdAt }, shift: shift?.id || null };
    });
    if ('error' in result) return json({ error: result.error }, result.status);
    return json({ ok: true, record: result.record, cashShift: await activeCashShift(actor) });
  }
  if (data.action === 'create-sale-return') {
    const actor = await current(request); if (!actor || !canRegisterReturns(actor)) return json({ error: 'No tienes permiso para registrar devoluciones.' }, 403);
    const number = String(data.saleNumber || '').trim(), amount = Number(data.amount), reason = String(data.reason || '').trim(), requestRef = String(data.requestId || '');
    const breakdown = refundBreakdown(data.paymentBreakdown, String(data.paymentMethod || ''), amount);
    const method = breakdown && refundMethods.filter(key => breakdown[key] > 0).length === 1 ? refundMethods.find(key => breakdown[key] > 0)! : 'Mixto';
    const cash = breakdown?.Efectivo || 0;
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestRef) || reason.length > 500) return json({error:'Referencia o motivo de devolución inválido.'},400);
    const requestedItems = Array.isArray(data.items) ? data.items.map((item: any) => ({ id: String(item.id), qty: Number(item.qty), destination: String(item.destination || (data.restock === false ? "no_return" : "available")), unitIds: Array.isArray(item.unitIds) ? item.unitIds.map(String) : [] })).filter((item: any) => item.id && item.qty > 0) : [];
    if (!number || !Number.isSafeInteger(amount) || amount <= 0 || !requestedItems.length || requestedItems.some((item:any) => !Number.isSafeInteger(item.qty) || !["available","defective","no_return"].includes(item.destination)) || new Set(requestedItems.map((item: any) => item.id)).size !== requestedItems.length || !breakdown || !reason) return json({ error: 'Completa la venta, productos, valor, medio y motivo.' }, 400);
    const result = await env.DB.transaction(async db => {
      const state = await db.prepare('SELECT products,sales,categories,receipt_settings,updated_at FROM pos_business_state WHERE business_id=? FOR UPDATE').bind(actor.businessId).first<any>();
      const products = JSON.parse(state?.products || '[]'), sales = JSON.parse(state?.sales || '[]');
      const sale = sales.find((item: any) => String(item.number) === number); if (!sale) return { error: 'No encontramos esa venta.', status: 404 };
      if (sale.status === 'voided') return { error: 'No se pueden devolver productos de una venta anulada.', status: 409 };
      const previous = await db.prepare("SELECT * FROM pos_returns WHERE business_id=? AND source_type='sale' AND source_id=? AND request_ref=?").bind(actor.businessId,number,requestRef).first<any>();
      if (previous) return {record:{...previous,items:JSON.parse(previous.items || '[]')},businessState:undefined};
      const old = await getPriorSaleReturns(db, actor.businessId, sale);
      const returnedAmount = old.reduce((sum, item) => sum + saleAmount(item.amount), 0);
      if (amount > Number(sale.total || 0) - returnedAmount) return { error: 'El valor supera el saldo que puede devolverse de esta venta.', status: 400 };
      const returnedQty = new Map<string,number>(); for (const row of old) { try { for (const item of JSON.parse(row.items || '[]')) returnedQty.set(String(item.id), (returnedQty.get(String(item.id)) || 0) + Number(item.qty || 0)); } catch {} }
      const items = requestedItems.map((item: any) => { const sold = (sale.items || []).find((line: any) => String(line.id) === item.id); return { ...item, validUnits: (sold?.units || []).map((unit: any) => String(unit.id)), name: sold?.name || '', price: Number(sold?.price || 0), cost: sold?.cost == null ? null : Number(sold.cost), max: Number(sold?.qty || 0) - (returnedQty.get(item.id) || 0) }; });
      if (items.some((item: any) => item.validUnits.length ? item.unitIds.length !== item.qty || new Set(item.unitIds).size !== item.qty || item.unitIds.some((id: string) => !item.validUnits.includes(id)) : item.unitIds.length)) return { error: 'Selecciona las unidades exactas que se devuelven.', status: 400 };
      const unitIds = items.flatMap((item: any) => item.unitIds);
      if (unitIds.length) {
        const units = await db.prepare("SELECT id FROM pos_inventory_units WHERE business_id=? AND sale_number=? AND status='sold' AND id=ANY(?::bigint[]) FOR UPDATE").bind(actor.businessId,number,unitIds).all<any>();
        if (units.results.length !== unitIds.length) return { error: 'Una o más unidades ya fueron devueltas.', status: 409 };
      }
      if (items.some((item: any) => !item.name || item.qty > item.max)) return { error: 'Una cantidad supera lo vendido o ya devuelto.', status: 400 };
      const originalAmount = items.reduce((sum: number,item: any) => sum + item.qty * item.price,0);
      if (amount !== originalAmount) return {error:'El importe debe corresponder al precio pagado por las unidades seleccionadas.',status:400};
      const original = Object.fromEntries(refundMethods.map(key=>[key,saleAmount(sale.paymentBreakdown?.[key] ?? (sale.payment === key ? sale.total : 0))])) as Record<typeof refundMethods[number],number>;
      const limits = remainingRefundMethods(original,old);
      const authorization = String(data.methodReason || '').trim();
      if (refundMethods.some(key=>breakdown[key]>limits[key]) && (actor.role !== 'owner' || !authorization || authorization.length > 500)) return {error:'El cambio de medio requiere autorización del propietario y justificación.',status:403};
      const shift = cash > 0 ? await db.prepare("SELECT * FROM pos_cash_shifts WHERE business_id=? AND status='open' AND parked_at IS NULL AND reconciliation_started_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE").bind(actor.businessId).first<any>() : null;
      if (cash > 0 && !shift) return { error: 'Abre caja antes de devolver efectivo.', status: 409 };
      if (shift && cash > expectedCash(shift)) return {error:'No hay suficiente efectivo en caja.',status:409};
      const createdAt = now(), restock = items.some((item:any) => item.destination === "available");
      if (items.some((item:any) => item.destination === "available" && !products.some((product:any) => String(product.id) === item.id && !product.archivedAt))) return {error:"El producto debe estar activo para volver a las existencias disponibles.",status:409};
      for (const item of items) if (item.unitIds.length) await db.prepare("UPDATE pos_inventory_units SET status=?,sale_number=CASE WHEN ?='available' THEN NULL ELSE sale_number END WHERE business_id=? AND id=ANY(?::bigint[])").bind(item.destination === "available" ? "available" : "returned",item.destination,actor.businessId,item.unitIds).run();
      const updatedProducts = restock ? products.map((product: any) => { const item = items.find((line: any) => String(line.id) === String(product.id) && line.destination === "available"); return item ? { ...product, stock: Number(product.stock || 0) + item.qty } : product; }) : products;
      const insert = await db.prepare("INSERT INTO pos_returns (business_id,return_type,source_type,source_id,source_number,amount,payment_method,reason,restock,items,actor_name,shift_id,created_at,request_ref,payment_breakdown) VALUES (?,'sale_return','sale',?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id").bind(actor.businessId,number,number,amount,method,reason + (authorization ? " · Justificación del medio: " + authorization : ""),restock ? 1 : 0,JSON.stringify(items.map(({max,validUnits,...item}: any) => item)),actor.name,shift?.id || null,createdAt,requestRef,JSON.stringify(breakdown)).first<any>();
      if (restock) for (const product of products) {
        const quantity = items.find((item: any) => String(item.id) === String(product.id) && item.destination === "available")?.qty;
        if (quantity) await db.prepare('INSERT INTO pos_inventory_adjustments (business_id,request_id,product_id,product_name,kind,before_stock,after_stock,reason,actor_name,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(actor.businessId,'return:'+insert.id+':'+product.id,String(product.id),product.name,'Devolución',Number(product.stock),Number(product.stock)+quantity,number+' · '+reason,actor.name,createdAt).run();
      }
      await db.prepare('UPDATE pos_business_state SET products=?,updated_at=? WHERE business_id=?').bind(JSON.stringify(updatedProducts),createdAt,actor.businessId).run();
      if (shift) await db.batch([db.prepare("INSERT INTO pos_cash_movements (business_id,shift_id,type,amount,reason,actor_name,created_at) VALUES (?,?,'out',?,?,?,?)").bind(actor.businessId,shift.id,cash,`Devolución venta ${number} · ${reason}`,actor.name,createdAt),db.prepare('UPDATE pos_cash_shifts SET cash_outs=cash_outs+? WHERE id=? AND business_id=?').bind(cash,shift.id,actor.businessId)]);
      await notificationEvent(db,actor,'critical','Devolución de mercancía','Se registró una devolución de '+cop(amount)+'.','devolución',String(insert.id),'return:'+insert.id).run();
      return { record: { id: insert?.id, return_type: 'sale_return', source_number: number, amount, payment_method: method, payment_breakdown: JSON.stringify(breakdown), reason, restock: restock ? 1 : 0, items, actor_name: actor.name, created_at: createdAt }, businessState: { products: updatedProducts, sales: canReadSales(actor) ? sales : [], categories: JSON.parse(state?.categories || '[]'), receiptSettings: receiptSettings(JSON.parse(state?.receipt_settings || '{}')), updatedAt: createdAt } };
    });
    if ('error' in result) return json({ error: result.error }, result.status);
    return json(businessPayload({ ok: true, record: result.record, businessState: result.businessState, cashShift: await activeCashShift(actor) }, actor));
  }
  if (data.action === 'compensate-return') {
    const actor = await current(request);
    if (actor?.role !== 'owner') return json({error:'Solo el propietario puede compensar devoluciones.'},403);
    const id = Number(data.returnId), reason = String(data.reason || '').trim(), requestRef = String(data.requestId || '');
    if (!Number.isSafeInteger(id) || id < 1 || reason.length < 10 || reason.length > 500 || !/^[a-zA-Z0-9-]{16,80}$/.test(requestRef) || data.confirmed !== true) {
      return json({error:'Indica un motivo de al menos 10 caracteres y confirma la corrección del reembolso.'},400);
    }
    const result = await env.DB.transaction(async db => {
      const original = await db.prepare('SELECT * FROM pos_returns WHERE business_id=? AND id=? AND compensates_id IS NULL FOR UPDATE').bind(actor.businessId,id).first<any>();
      if (!original) return {error:'No encontramos esa devolución.',status:404};
      const existing = await db.prepare('SELECT id,request_ref FROM pos_returns WHERE business_id=? AND compensates_id=?').bind(actor.businessId,id).first<any>();
      if (existing) return existing.request_ref === requestRef ? {id:existing.id} : {error:'Esta devolución ya tiene una compensación.',status:409};
      const breakdown = recordedRefund(original);
      if (!breakdown) return {error:'El medio original no permite una compensación automática.',status:409};
      const items = JSON.parse(original.items || '[]');
      const availableItems = items.filter((item:any)=>item.destination === 'available' || (!item.destination && original.restock));
      let state: any, products: any[] = [], order: any;
      if (original.source_type === 'sale') {
        state = await db.prepare('SELECT products,sales FROM pos_business_state WHERE business_id=? FOR UPDATE').bind(actor.businessId).first<any>();
        products = JSON.parse(state?.products || '[]');
        const sale = JSON.parse(state?.sales || '[]').find((item:any)=>String(item.number)===String(original.source_number));
        if (!sale || sale.status === 'voided') return {error:'La venta original no está disponible o ya fue anulada.',status:409};
        for (const item of availableItems) {
          const product = products.find(product=>String(product.id)===String(item.id));
          const movement = await db.prepare('SELECT id,after_stock FROM pos_inventory_adjustments WHERE business_id=? AND product_id=? ORDER BY id DESC LIMIT 1').bind(actor.businessId,String(item.id)).first<any>();
          const expected = await db.prepare('SELECT id FROM pos_inventory_adjustments WHERE business_id=? AND request_id=?').bind(actor.businessId,'return:'+id+':'+item.id).first<any>();
          if (!product || product.archivedAt || Number(product.stock) < Number(item.qty) || !expected || String(movement?.id)!==String(expected.id) || Number(movement.after_stock)!==Number(product.stock)) {
            return {error:'El inventario cambió después de esta devolución. La compensación quedó bloqueada para conservar los movimientos posteriores.',status:409};
          }
        }
        for (const item of items.filter((line:any)=>line.unitIds?.length)) {
          const available = availableItems.includes(item);
          const units = await db.prepare('SELECT id,status,sale_number FROM pos_inventory_units WHERE business_id=? AND product_id=? AND id=ANY(?::bigint[]) FOR UPDATE').bind(actor.businessId,String(item.id),item.unitIds).all<any>();
          if (units.results.length !== item.unitIds.length || units.results.some(unit=>available ? unit.status!=='available' || unit.sale_number : unit.status!=='returned' || String(unit.sale_number)!==String(original.source_number))) {
            return {error:'Las unidades identificadas ya cambiaron de estado.',status:409};
          }
        }
      } else if (original.source_type === 'service_order') {
        order = await db.prepare('SELECT * FROM pos_service_orders WHERE business_id=? AND id=? FOR UPDATE').bind(actor.businessId,Number(original.source_id)).first<any>();
        if (!order) return {error:'No encontramos la orden original.',status:404};
        if (order.commission_status === 'pending' && await db.prepare('SELECT id FROM pos_technician_settlement_items WHERE business_id=? AND order_id=?').bind(actor.businessId,order.id).first()) {
          return {error:'La orden tiene una liquidación pendiente de conciliar.',status:409};
        }
      } else return {error:'Tipo de devolución no reconocido.',status:409};
      const shift = breakdown.Efectivo ? await db.prepare("SELECT id FROM pos_cash_shifts WHERE business_id=? AND status='open' AND parked_at IS NULL AND reconciliation_started_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE").bind(actor.businessId).first<any>() : null;
      if (breakdown.Efectivo && !shift) return {error:'Abre caja antes de registrar el efectivo recuperado.',status:409};
      const at = now();
      const inserted = await db.prepare("INSERT INTO pos_returns (business_id,return_type,source_type,source_id,source_number,amount,payment_method,reason,items,actor_name,shift_id,created_at,request_ref,payment_breakdown,compensates_id,actor_user_id) VALUES (?,'compensation',?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id").bind(actor.businessId,original.source_type,original.source_id,original.source_number,original.amount,original.payment_method,reason,original.items,actor.name,shift?.id || null,at,requestRef,JSON.stringify(breakdown),id,actor.id).first<any>();
      if (shift) await db.batch([
        db.prepare("INSERT INTO pos_cash_movements (business_id,shift_id,type,amount,reason,actor_name,created_at) VALUES (?,?,'in',?,?,?,?)").bind(actor.businessId,shift.id,breakdown.Efectivo,'Compensación #'+inserted.id+' de devolución #'+id,actor.name,at),
        db.prepare('UPDATE pos_cash_shifts SET cash_entries=cash_entries+? WHERE business_id=? AND id=?').bind(breakdown.Efectivo,actor.businessId,shift.id),
      ]);
      if (state) {
        for (const item of availableItems) {
          const product = products.find(product=>String(product.id)===String(item.id));
          const before = Number(product.stock);
          product.stock = before - Number(item.qty);
          await db.prepare("INSERT INTO pos_inventory_adjustments (business_id,request_id,product_id,product_name,kind,before_stock,after_stock,reason,actor_name,created_at) VALUES (?,?,?,?,'Compensación de devolución',?,?,?,?,?)").bind(actor.businessId,'return-compensation:'+inserted.id+':'+item.id,String(item.id),product.name,before,product.stock,reason,actor.name,at).run();
        }
        for (const item of items.filter((line:any)=>line.unitIds?.length)) await db.prepare("UPDATE pos_inventory_units SET status='sold',sale_number=? WHERE business_id=? AND id=ANY(?::bigint[])").bind(original.source_number,actor.businessId,item.unitIds).run();
        if (availableItems.length) await db.prepare('UPDATE pos_business_state SET products=?,updated_at=? WHERE business_id=?').bind(JSON.stringify(products),at,actor.businessId).run();
      }
      if (order) {
        const balance = await db.prepare("SELECT COALESCE(SUM(CASE WHEN compensates_id IS NULL THEN amount ELSE -amount END),0) AS total FROM pos_returns WHERE business_id=? AND source_type='service_order' AND source_id=?").bind(actor.businessId,original.source_id).first<any>();
        let detail = 'Compensación #'+inserted.id+' de devolución #'+id+' · '+reason;
        if (['pending','paid'].includes(order.commission_status) && order.commission_percent != null) {
          const base = Math.max(0,Number(order.final_total)-(order.commission_mode==='net' ? 0 : Number(order.parts_cost))-Number(balance.total));
          const adjusted = Math.round(base*Number(order.commission_percent)/100);
          if (order.commission_status==='pending') await db.batch([
            db.prepare('UPDATE pos_service_orders SET commission_base=?,commission_amount=? WHERE business_id=? AND id=?').bind(base,adjusted,actor.businessId,order.id),
            db.prepare('UPDATE pos_returns SET commission_delta=? WHERE business_id=? AND id=?').bind(adjusted-Number(order.commission_amount),actor.businessId,inserted.id),
          ]);
          detail += ' · Comisión recalculada: '+cop(adjusted)+(order.commission_status==='paid' ? ' · Pago histórico conservado' : '');
        }
        await db.prepare("INSERT INTO pos_service_order_events (business_id,order_id,event_type,note,actor_name,created_at) VALUES (?,?,'Compensación de devolución',?,?,?)").bind(actor.businessId,order.id,detail,actor.name,at).run();
      }
      return {id:inserted.id};
    });
    return 'error' in result ? json({error:result.error},result.status) : json({ok:true,id:result.id,cashShift:await activeCashShift(actor)});
  }

  if (data.action === 'adjust-inventory' || data.action === 'archive-inventory') {
    const actor = await current(request);
    const archive = data.action === 'archive-inventory';
    const permission = archive ? 'Archivar productos' : 'Ajustar existencias';
    if (!actor || (actor.role !== 'owner' && (!actor.permissions?.includes('Inventario') || !actor.permissions?.includes(permission)))) return json({ error: 'No tienes permiso para esta operación.' }, 403);
    const productId = String(data.productId || '');
    const quantity = Number(data.quantity);
    const reason = String(data.reason || '').trim();
    const requestId = String(data.requestId || '');
    if (!productId || !/^[a-zA-Z0-9-]{16,80}$/.test(requestId) || (!archive && (!Number.isSafeInteger(quantity) || !quantity || Math.abs(quantity) > 1000000 || (reason.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 10 || reason.length > 500))) return json({ error: 'Indica una cantidad válida y un motivo de al menos 10 letras o números.' }, 400);
    const result = await env.DB.transaction(async db => {
      const state = await db.prepare('SELECT products,sales,categories,receipt_settings,updated_at FROM pos_business_state WHERE business_id=? FOR UPDATE').bind(actor.businessId).first<any>();
      if (!state) return null;
      let products = JSON.parse(state.products || '[]');
      const product = products.find((item: any) => String(item.id) === productId);
      if (!product) return null;
      let updatedAt = state.updated_at;
      const existing = await db.prepare('SELECT id FROM pos_inventory_adjustments WHERE business_id=? AND request_id=?').bind(actor.businessId,requestId).first();
      if (!existing) {
        const before = Number(product.stock);
        const after = archive ? before : before + quantity;
        const reactivate = archive && data.reactivate === true;
        if ((archive && !reactivate && before !== 0) || (!archive && (after < 0 || product.archivedAt))) return null;
        updatedAt = now();
        let detail = reason;
        if (!archive && product.serialized) {
          const entries = Array.isArray(data.units) ? data.units.map(normalizeUnitIdentifiers) : [];
          if (entries.length !== Math.abs(quantity) || entries.length > 100 || entries.some((ids: string[]) => !validUnitIdentifiers(product.serialized,ids) || (quantity < 0 && ids.length !== 1))) return null;
          const all = entries.flat();
          if (new Set(all).size !== all.length) return null;
          const units = await db.prepare('SELECT id,identifier,secondary_identifier,status,product_id FROM pos_inventory_units WHERE business_id=? AND (identifier=ANY(?::text[]) OR secondary_identifier=ANY(?::text[])) ORDER BY id FOR UPDATE').bind(actor.businessId,all,all).all<any>();
          if (quantity > 0) {
            if (units.results.length) return null;
            for (const ids of entries) await db.prepare("INSERT INTO pos_inventory_units (business_id,product_id,identifier,secondary_identifier,unit_cost,supplier,received_at) VALUES (?,?,?,?,?,'',?)").bind(actor.businessId,productId,ids[0],ids[1] ?? null,Number(product.cost || 0),updatedAt).run();
          } else {
            if (units.results.length !== all.length || units.results.some(unit => unit.product_id !== productId || unit.status !== 'available')) return null;
            for (const unit of units.results) await db.prepare("UPDATE pos_inventory_units SET status='adjusted_out' WHERE business_id=? AND id=?").bind(actor.businessId,unit.id).run();
          }
          detail = reason + ' · Unidades: ' + all.join(', ');
        }
        const changes = archive ? { archivedAt: reactivate ? null : updatedAt } : { stock: after };
        products = products.map((item: any) => String(item.id) === productId ? { ...item, ...changes } : item);
        await db.prepare('INSERT INTO pos_inventory_adjustments (business_id,request_id,product_id,product_name,kind,before_stock,after_stock,reason,actor_name,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(actor.businessId,requestId,productId,product.name,archive ? (reactivate ? 'Reactivación' : 'Archivado') : 'Ajuste',before,after,detail,actor.name,updatedAt).run();
        if (!archive) await notificationEvent(db,actor,'critical','Ajuste manual de existencias','Se ajustaron las existencias del producto.','producto',productId,'adjust:'+requestId).run();
        await db.prepare('UPDATE pos_business_state SET products=?,updated_at=? WHERE business_id=?').bind(JSON.stringify(products),updatedAt,actor.businessId).run();
      }
      return { products, sales: canReadSales(actor) ? JSON.parse(state.sales || '[]') : [], categories: JSON.parse(state.categories || '[]'), receiptSettings: receiptSettings(JSON.parse(state.receipt_settings || '{}')), updatedAt };
    });
    return result ? json(businessPayload({ businessState: result },actor)) : json({ error: 'El producto no admite el movimiento o todavía tiene existencias.' }, 409);
  }
  if (data.action === 'manage-inventory-categories' || data.action === 'archive-inventory-category') {
    const actor = await current(request);
    if (!actor || actor.role !== 'owner') return json({error:'Solo el propietario puede administrar categorías.'},403);
    const operation = data.action === 'archive-inventory-category' ? 'archive' : data.operation;
    const result = await env.DB.transaction(async db => {
      const state = await db.prepare('SELECT products,sales,categories,category_preferences,receipt_settings FROM pos_business_state WHERE business_id=? FOR UPDATE').bind(actor.businessId).first<any>();
      if (!state) return {error:'El inventario aún no está disponible.'};
      const products = JSON.parse(state.products || '[]');
      const names: string[] = [...JSON.parse(state.categories || '[]'),...products.map((product:any)=>product.category)];
      const directory=categoryDirectory(JSON.parse(state.category_preferences || '{}'),names);
      const archived=await db.prepare('SELECT DISTINCT name FROM pos_inventory_category_archive WHERE business_id=?').bind(actor.businessId).all<{name:string}>();
      for (const {name} of archived.results) if (!directory.categories.some(entry=>categoryKey(entry.name)===categoryKey(name))) {
        directory.categories.push({name,archived:true,order:directory.categories.length+1,icon:'',color:'',quick:false});
      }
      if (operation==='read') return {categoryPreferences:directory};
      let change;
      try { change=mutateCategory(directory,{...data,operation}); } catch(error) { return {error:error instanceof Error?error.message:'No fue posible guardar la categoría.'}; }
      if (change.rename) {
        const [before,after]=change.rename;
        for (const product of products) if(categoryKey(product.category)===categoryKey(before)) product.category=after;
      }
      const categories=change.catalog.categories.filter(entry=>!entry.archived).map(entry=>entry.name);
      const updatedAt=now();
      await db.prepare('UPDATE pos_business_state SET products=?,categories=?,category_preferences=?,category_catalog_version=1,updated_at=? WHERE business_id=?')
        .bind(JSON.stringify(products),JSON.stringify(categories),JSON.stringify(change.catalog),updatedAt,actor.businessId).run();
      return {businessState:{products,categories,categoryPreferences:change.catalog,sales:JSON.parse(state.sales || '[]'),receiptSettings:receiptSettings(JSON.parse(state.receipt_settings || '{}')),updatedAt}};
    });
    return 'error' in result ? json(result,409) : json(businessPayload(result,actor));
  }
  if (data.action === 'save-inventory-supplier') {
    const actor = await current(request);
    if (!actor || actor.role !== 'owner') return json({error:'Solo el propietario puede administrar proveedores.'},403);
    const name = String(data.name || '').trim();
    const contact = String(data.contact || '').trim();
    const id = Number(data.id || 0);
    if (!name || name.length > 150 || contact.length > 200 || !Number.isSafeInteger(id) || id < 0) return json({error:'Verifica el nombre y el contacto.'},400);
    const key = name.toLocaleLowerCase('es');
    let saved;
    if (id) saved = await env.DB.prepare('UPDATE pos_inventory_suppliers SET name=?,name_key=?,contact=?,archived=? WHERE business_id=? AND id=? AND NOT EXISTS (SELECT 1 FROM pos_inventory_suppliers WHERE business_id=? AND name_key=? AND id<>?) RETURNING id').bind(name,key,contact,data.archived === true,actor.businessId,id,actor.businessId,key,id).first();
    else saved = await env.DB.prepare('INSERT INTO pos_inventory_suppliers (business_id,name,name_key,contact,archived) VALUES (?,?,?,?,false) ON CONFLICT (business_id,name_key) DO NOTHING RETURNING id').bind(actor.businessId,name,key,contact).first();
    return saved ? json({ok:true}) : json({error:'El proveedor ya existe o ya no está disponible.'},409);
  }
  if (data.action === 'import-inventory') {
    const actor = await current(request);
    if (!actor || (actor.role !== 'owner' && (!actor.permissions?.includes('Inventario') || !actor.permissions?.includes('Importar inventario') || !actor.permissions?.includes('Editar costos y precios')))) return json({error:'No tienes permiso para importar productos y precios.'},403);
    const requestId = String(data.requestId || '');
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId) || !Array.isArray(data.rows) || data.rows.length > 501 || data.rows.some((row: any) => !Array.isArray(row))) return json({error:'El archivo no es válido.'},400);
    let rows;
    try { rows = prepareInventoryImport(data.rows); }
    catch (error) { return json({error:error instanceof Error ? error.message : 'Revisa el archivo.'},400); }
    const result = await env.DB.transaction(async db => {
      const state = await db.prepare('SELECT products,sales,categories,receipt_settings,updated_at FROM pos_business_state WHERE business_id=? FOR UPDATE').bind(actor.businessId).first<any>();
      if (!state) return null;
      let products = JSON.parse(state.products || '[]');
      let categories: string[] = JSON.parse(state.categories || '[]');
      const previous = await db.prepare('SELECT id FROM pos_inventory_imports WHERE business_id=? AND request_id=?').bind(actor.businessId,requestId).first();
      let updatedAt = state.updated_at;
      if (!previous) {
        const matches = (code: string) => products.filter((product: any) => [product.barcode, product.sku].some(value => String(value || '').trim().toUpperCase() === code.toUpperCase()));
        if (rows.some(row => row.action === 'crear' ? matches(row.code).length !== 0 : matches(row.code).length !== 1 || matches(row.code)[0].archivedAt)) return null;
        updatedAt = now();
        let nextId = products.reduce((highest: number, item: any) => Math.max(highest,Number(item.id) || 0), Date.now()) + 1;
        for (const row of rows) {
          const category = categories.find(value => value.toLocaleLowerCase('es') === row.category.toLocaleLowerCase('es')) || row.category || 'Sin categoría';
          if (row.category && !categories.includes(category)) categories = [...categories,category];
          const fields = {name:row.name,category,cost:row.cost,price:row.price,min:row.min};
          const old = matches(row.code)[0];
          if (old) products = products.map((product: any) => product.id === old.id ? {...product,...fields} : product);
          else {
            const product = {...fields,id:nextId++,barcode:row.code,sku:row.code,stock:0,image:''};
            products.push(product);
            await db.prepare('INSERT INTO pos_inventory_adjustments (business_id,request_id,product_id,product_name,kind,before_stock,after_stock,reason,actor_name,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(actor.businessId,'initial:'+product.id,String(product.id),product.name,'Existencia inicial',0,0,'Alta por importación',actor.name,updatedAt).run();
          }
        }
        await db.prepare('INSERT INTO pos_inventory_imports (business_id,request_id,actor_id,created_at) VALUES (?,?,?,?)').bind(actor.businessId,requestId,actor.id,updatedAt).run();
        await db.prepare('UPDATE pos_business_state SET products=?,categories=?,updated_at=? WHERE business_id=?').bind(JSON.stringify(products),JSON.stringify(categories),updatedAt,actor.businessId).run();
      }
      return {products,sales:canReadSales(actor)?JSON.parse(state.sales || '[]'):[],categories,receiptSettings:receiptSettings(JSON.parse(state.receipt_settings || '{}')),updatedAt};
    });
    return result ? json(businessPayload({businessState:result},actor)) : json({error:'El catálogo cambió, hay códigos ambiguos o la acción no coincide con el producto. No se importó el lote.'},409);
  }
  if (data.action === 'receive-inventory') {
    const actor = await current(request);
    if (!actor || (actor.role !== 'owner' && !actor.permissions?.includes('Recibir mercancía'))) return json({ error: 'No tienes permiso para recibir mercancía.' }, 403);
    const requestId = String(data.requestId || '');
    const supplier = String(data.supplier || '').trim();
    const reference = String(data.reference || '').trim();
    const notes = String(data.notes || '').trim();
    const items = Array.isArray(data.items) ? data.items.map((item: any) => ({ id: String(item.id), quantity: Number(item.quantity), cost: item.cost === '' || item.cost == null ? NaN : Number(item.cost), units: Array.isArray(item.units) ? item.units.map(normalizeUnitIdentifiers) : [] })) : [];
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId) || !items.length || items.length > 100 || new Set(items.map((item: any) => item.id)).size !== items.length || items.some((item: any) => !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 1000000 || !Number.isSafeInteger(item.cost) || item.cost < 0 || item.cost > 1000000000) || supplier.length > 150 || reference.length > 150 || notes.length > 500) return json({ error: 'Revisa los productos, cantidades, costos y datos de la recepción.' }, 400);
    const result = await env.DB.transaction(async db => {
      const state = await db.prepare('SELECT products,sales,categories,receipt_settings,updated_at FROM pos_business_state WHERE business_id=? FOR UPDATE').bind(actor.businessId).first<any>();
      if (!state) return null;
      let products = JSON.parse(state.products || '[]');
      const previous = await db.prepare('SELECT id FROM pos_inventory_receipts WHERE business_id=? AND request_id=?').bind(actor.businessId,requestId).first();
      let updatedAt = state.updated_at;
      if (!previous) {
        const indexed = new Map<string, any>(products.map((item: any) => [String(item.id), item]));
        if (items.some((item: any) => !indexed.has(item.id) || indexed.get(item.id).archivedAt)) return null;
        const unitRows: {productId: string; identifiers: string[]; cost: number}[] = [];
        for (const item of items) {
          const mode = indexed.get(item.id).serialized;
          if (!mode && item.units.length) return null;
          if (!mode) continue;
          if (item.quantity !== item.units.length || item.units.length > 100 || item.units.some((ids: string[]) => !validUnitIdentifiers(mode,ids))) return null;
          for (const identifiers of item.units) unitRows.push({productId:item.id,identifiers,cost:item.cost});
        }
        const identifiers = unitRows.flatMap(row => row.identifiers);
        if (new Set(identifiers).size !== identifiers.length) return null;
        if (identifiers.length) {
          const used = await db.prepare('SELECT id FROM pos_inventory_units WHERE business_id=? AND (identifier = ANY(?::text[]) OR secondary_identifier = ANY(?::text[])) LIMIT 1').bind(actor.businessId,identifiers,identifiers).first();
          if (used) return null;
        }
        const movements = items.map((item: any) => {
          const product = indexed.get(item.id);
          const before = Number(product.stock);
          const after = before + item.quantity;
          const previousCost = Number(product.cost ?? 0);
          const averageCost = Math.round(((before * previousCost + item.quantity * item.cost) / after) * 100) / 100;
          indexed.set(item.id, { ...product, stock: after, cost: averageCost });
          return { productId: item.id, name: product.name, before, quantity: item.quantity, after, unitCost: item.cost, previousCost, averageCost };
        });
        products = products.map((item: any) => indexed.get(String(item.id)));
        updatedAt = now();
        for (const unit of unitRows) await db.prepare('INSERT INTO pos_inventory_units (business_id,product_id,identifier,secondary_identifier,unit_cost,supplier,received_at) VALUES (?,?,?,?,?,?,?)').bind(actor.businessId,unit.productId,unit.identifiers[0],unit.identifiers[1] ?? null,unit.cost,supplier,updatedAt).run();
        const managedSupplier = supplier ? await db.prepare('SELECT id FROM pos_inventory_suppliers WHERE business_id=? AND name_key=? AND archived=false').bind(actor.businessId,supplier.toLocaleLowerCase('es')).first<any>() : null;
        await db.prepare('INSERT INTO pos_inventory_receipts (business_id,request_id,supplier,supplier_id,reference,notes,actor_id,actor_name,items,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(actor.businessId,requestId,supplier,managedSupplier?.id ?? null,reference,notes,actor.id,actor.name,JSON.stringify(movements),updatedAt).run();
        await notificationEvent(db,actor,'info','Recepción de mercancía','Se registró una entrada de mercancía.','recepción',requestId,'receipt:'+requestId).run();
        await db.prepare('UPDATE pos_business_state SET products=?,updated_at=? WHERE business_id=?').bind(JSON.stringify(products),updatedAt,actor.businessId).run();
      }
      return { products, sales: canReadSales(actor) ? JSON.parse(state.sales || '[]') : [], categories: JSON.parse(state.categories || '[]'), receiptSettings: receiptSettings(JSON.parse(state.receipt_settings || '{}')), updatedAt };
    });
    return result ? json(businessPayload({ businessState: result },actor)) : json({ error: 'Uno de los productos ya no está disponible para recibir mercancía.' }, 409);
  }
  if (data.action === 'save-business-state') {
    const actor = await current(request); if (!actor) return json({ error: 'Sesión requerida.' }, 401);
    if (actor.role!=='owner' && !actor.permissions?.includes('Inventario')) return json({error:'No tienes permiso para guardar el inventario.'},403);
    const products = Array.isArray(data.products) ? data.products.map(({valuationRef,...product}:any)=>product) : [];
    const categories = Array.isArray(data.categories) ? data.categories.map((item: unknown) => String(item).trim()).filter(Boolean) : [];
    const result = await env.DB.transaction(async db => {
      const savedState = await db.prepare('SELECT products, sales, categories, category_preferences, receipt_settings, updated_at FROM pos_business_state WHERE business_id=? FOR UPDATE').bind(actor.businessId).first<{ products: string; sales: string; categories: string; category_preferences: string; receipt_settings: string; updated_at: string }>();
      const baseUpdatedAt = String(data.baseUpdatedAt || '');
      if (baseUpdatedAt && savedState?.updated_at && savedState.updated_at !== baseUpdatedAt) {
        return { error: 'El negocio fue actualizado desde otra sesión. Recarga antes de continuar para proteger la información.', status: 409 };
      }
      const savedProducts = savedState ? JSON.parse(savedState.products || '[]') : [];
      const configured=categoryDirectory(JSON.parse(savedState?.category_preferences || '{}'),JSON.parse(savedState?.categories || '[]'));
      const previousCategory=new Map(savedProducts.map((item:any)=>[String(item.id),categoryKey(item.category)]));
      const names=new Set<string>();
      for (const name of categories) {
        const id=categoryKey(name);
        if (!id || name.length>80 || names.has(id))return {error:'Las categorías deben tener nombres válidos y únicos.',status:409};
        names.add(id);
      }
      for (const product of products) {
        const id=categoryKey(product.category);
        if (!id || id==='sin categoría' || previousCategory.get(String(product.id))===id) continue;
        const entry=configured.categories.find(category=>categoryKey(category.name)===id);
        if (entry?.archived || (actor.role!=='owner' && !entry)) return {error:'Selecciona una categoría activa del negocio.',status:409};
        if (entry) product.category=entry.name;
      }
      if (!maySeeCost(actor)) {
        const costs = new Map<string,unknown>(savedProducts.map((item:any)=>[String(item.id),item.cost]));
        for (const product of products) product.cost = costs.get(String(product.id));
      }
      const incoming = new Map<string, any>(products.map((item: any) => [String(item.id), item]));
      if (savedProducts.some((stored: any) => {
        const candidate = incoming.get(String(stored.id));
        const trackingChanged = (candidate?.serialized || null) !== (stored.serialized || null);
        return !candidate || (trackingChanged && Number(stored.stock) !== 0) || Number(candidate.stock) !== Number(stored.stock) || Boolean(candidate.archivedAt) !== Boolean(stored.archivedAt);
      })) return { error: 'Usa un movimiento de inventario para cambiar existencias o archivar productos.', status: 409 };
      for (const stored of savedProducts) {
        const candidate = incoming.get(String(stored.id));
        if ((stored.serialized || null) !== (candidate?.serialized || null) && await db.prepare('SELECT id FROM pos_inventory_units WHERE business_id=? AND product_id=? LIMIT 1').bind(actor.businessId,String(stored.id)).first()) return { error: 'El producto tiene unidades históricas. Usa una ficha nueva para cambiar su control individual.', status: 409 };
      }
      if (actor.role !== 'owner') {
        const storedById = new Map<string,any>(savedProducts.map((product: any) => [String(product.id),product]));
        const pricesChanged = products.some((product: any) => { const stored = storedById.get(String(product.id)); return !stored || Number(stored.price) !== Number(product.price) || Number(stored.cost ?? 0) !== Number(product.cost ?? 0); });
        const detailsChanged = products.some((product: any) => { const stored = storedById.get(String(product.id)); return !stored || ['name','sku','barcode','category','min','image','serialized','usage'].some(key => (stored[key] ?? '') !== (product[key] ?? '')); });
        if ((pricesChanged && !actor.permissions?.includes('Editar costos y precios')) || (detailsChanged && !actor.permissions?.includes('Editar productos'))) return {error:'No tienes permiso para editar esos datos de inventario.',status:403};
        if (JSON.stringify(categories.map(categoryKey).sort()) !== JSON.stringify(JSON.parse(savedState?.categories || '[]').map(categoryKey).sort())) return {error:'Solo el propietario puede administrar las categorías.',status:403};
      }
      const duplicateCode = newlyIntroducedDuplicate(savedProducts, products);
      if (duplicateCode) return { error: `El código “${duplicateCode}” ya está asignado a otro producto. Usa un código diferente.`, status: 409 };
      if (actor.role==='owner' && data.receiptSettings?.logo) {
        const logo = receiptSettings(data.receiptSettings).logo;
        const match = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(logo);
        const bytes = match ? Buffer.from(match[2],'base64') : Buffer.alloc(0);
        const valid = bytes.length <= 250000 && (match?.[1]==='png' ? bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a' :
          match?.[1]==='jpeg' ? bytes.subarray(0,3).toString('hex')==='ffd8ff' :
          match?.[1]==='webp' && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP');
        if(!valid) return {error:'El logotipo debe ser un PNG, JPG o WebP válido de hasta 250 KB.',status:400};
      }
      let savedReceiptSettings = receiptSettings(data.receiptSettings);
      if (actor.role === 'worker') {
        savedReceiptSettings = receiptSettings(JSON.parse(savedState?.receipt_settings || '{}'));
        const incomingIds = new Set(products.map((item: any) => String(item?.id)));
        if (savedProducts.some((item: any) => !incomingIds.has(String(item?.id)))) return { error: 'Los trabajadores no pueden borrar productos del inventario.', status: 403 };
      }
      const updatedAt = now();
      const initialProductId = String(data.initialProductId || '');
      const submittedUnits = Array.isArray(data.initialUnits) ? data.initialUnits.map(normalizeUnitIdentifiers) : [];
      const previousIds = new Set(savedProducts.map((product: any) => String(product.id)));
      const initialRecords: { productId: string; ids: string[]; cost: number }[] = [];
      for (const product of products) {
        if (product.usage && !['both','sale','repair'].includes(product.usage)) return { error: 'Uso de producto inválido.', status: 400 };
        if (product.serialized && !['imei','serial'].includes(product.serialized)) return { error: 'Tipo de control individual inválido.', status: 400 };
        if (previousIds.has(String(product.id))) continue;
        const stock = Number(product.stock);
        if (product.serialized && stock !== 0) {
          const unitCost = Number(product.cost ?? 0);
          if (String(product.id) !== initialProductId || stock > 100 || stock !== submittedUnits.length || submittedUnits.some((ids: string[]) => !validUnitIdentifiers(product.serialized,ids)) || !Number.isFinite(unitCost) || unitCost < 0 || unitCost > 1000000000) return {error:'Identifica cada unidad de la existencia inicial con un código válido.',status:400};
          for (const ids of submittedUnits) initialRecords.push({productId:String(product.id),ids,cost:unitCost});
        }
        if (!Number.isSafeInteger(stock) || stock < 0 || stock > 2147483647) return { error: 'La existencia inicial debe ser un entero válido.', status: 400 };
      }
      const unitCodes = initialRecords.flatMap(record => record.ids);
      if (initialRecords.length !== submittedUnits.length || new Set(unitCodes).size !== unitCodes.length) return {error:'Verifica que cada identificador sea único.',status:400};
      if (unitCodes.length && await db.prepare('SELECT id FROM pos_inventory_units WHERE business_id=? AND (identifier=ANY(?::text[]) OR secondary_identifier=ANY(?::text[])) LIMIT 1').bind(actor.businessId,unitCodes,unitCodes).first()) return {error:'Un identificador ya está registrado en este negocio.',status:409};
      for (const record of initialRecords) await db.prepare("INSERT INTO pos_inventory_units (business_id,product_id,identifier,secondary_identifier,unit_cost,supplier,received_at) VALUES (?,?,?,?,?,'',?)").bind(actor.businessId,record.productId,record.ids[0],record.ids[1] ?? null,record.cost,updatedAt).run();
      for (const product of products) {
        if (previousIds.has(String(product.id))) continue;
        await db.prepare('INSERT INTO pos_inventory_adjustments (business_id,request_id,product_id,product_name,kind,before_stock,after_stock,reason,actor_name,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(actor.businessId,'initial:'+product.id,String(product.id),product.name,'Existencia inicial',0,Number(product.stock),'Alta de producto',actor.name,updatedAt).run();
      }
      await db.prepare("INSERT INTO pos_business_state (id,business_id,products,sales,categories,receipt_settings,category_catalog_version,updated_at) VALUES (?,?,?,'[]',?,?,1,?) ON CONFLICT (id) DO UPDATE SET products=EXCLUDED.products,categories=EXCLUDED.categories,receipt_settings=EXCLUDED.receipt_settings,category_catalog_version=1,updated_at=EXCLUDED.updated_at")
        .bind(actor.businessId,actor.businessId,JSON.stringify(products),JSON.stringify(categories),JSON.stringify(savedReceiptSettings),updatedAt).run();
      const previousById = new Map<string,any>(savedProducts.map((product:any)=>[String(product.id),product]));
      for (const product of products) {
        const previous = previousById.get(String(product.id));
        if (previous && (Number(previous.price)!==Number(product.price) || Number(previous.cost||0)!==Number(product.cost||0))) {
          await notificationEvent(db,actor,'info','Precio o costo actualizado','Se actualizaron los valores del producto.','producto',String(product.id)).run();
        }
      }
      return { updatedAt, businessState: { products,categories,sales:initialProductId && canReadSales(actor)?JSON.parse(savedState?.sales || '[]'):[],receiptSettings:savedReceiptSettings,updatedAt } };
    });
    if ('error' in result) return json({ error: result.error }, result.status);
    return json(businessPayload({ ok: true, ...result },actor));
  }
  if (data.action === 'restore-backup') {
    return json({ error: 'La restauración global desde el POS está deshabilitada.' }, 410);
  }
  if (data.action === 'record-cash-movement' || data.action === 'reverse-cash-movement') {
    const actor = await current(request);
    if (!allowsOperation(actor,'Registrar movimientos de caja')) return json({error:'No tienes permiso para realizar esta operación.'},403);
    const reversal = data.action === 'reverse-cash-movement';
    if (!actor || !canUseCash(actor) || (reversal && actor.role !== 'owner')) return json({ error: 'No tienes permiso para realizar este movimiento.' }, 403);
    const requestId = String(data.requestId || '').trim();
    const reason = String(data.reason || '').trim();
    const requestedType = data.type === 'in' || data.type === 'out' ? data.type as 'in' | 'out' : null;
    const category = String(data.category || '');
    const requestedAmount = Number(data.amount);
    if (!requestId || requestId.length > 120 || reason.length > 240 || (reversal && !reason)) return json({ error: 'Verifica la identificación y el motivo del movimiento.' }, 400);
    if (!reversal && (!requestedType || !Number.isSafeInteger(requestedAmount) || requestedAmount <= 0 || requestedAmount > 2147483647 || !cashCategories[requestedType].some(item => item === category) || (category === 'Otro' && !reason))) return json({ error: 'Selecciona una categoría e ingresa un importe válido. Describe el motivo si eliges Otro.' }, 400);
    const result = await env.DB.transaction(async db => {
      const shift = await db.prepare("SELECT * FROM pos_cash_shifts WHERE business_id=? AND status='open' AND parked_at IS NULL AND reconciliation_started_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE").bind(actor.businessId).first<any>();
      const previous = await db.prepare('SELECT id FROM pos_cash_movements WHERE business_id=? AND request_id=?').bind(actor.businessId,requestId).first();
      if (previous) return null;
      if (!shift || Number(data.shiftId) !== Number(shift.id)) return { status: 409, error: 'Este turno ya no está abierto.' };
      const original = reversal ? await db.prepare('SELECT * FROM pos_cash_movements WHERE business_id=? AND shift_id=? AND id=? AND request_id IS NOT NULL AND reversal_of IS NULL').bind(actor.businessId,shift.id,Number(data.movementId) || 0).first<any>() : null;
      if (reversal && !original) return { status: 404, error: 'No encontramos un movimiento manual de este turno para revertir.' };
      if (original && await db.prepare('SELECT id FROM pos_cash_movements WHERE business_id=? AND reversal_of=?').bind(actor.businessId,original.id).first()) return { status: 409, error: 'El movimiento ya fue revertido.' };
      const type = original ? (original.type === 'in' ? 'out' : 'in') : requestedType;
      const amount = original ? Number(original.amount) : requestedAmount;
      if (type === 'out' && amount > expectedCash(shift)) return { status: 409, error: 'No hay efectivo disponible para registrar esa salida.' };
      const column = type === 'in' ? 'cash_entries' : 'cash_outs';
      const createdAt = now();
      const detail = reason || category;
      const movement = await db.prepare('INSERT INTO pos_cash_movements (business_id,shift_id,type,amount,reason,actor_name,created_at,category,request_id,reversal_of) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(actor.businessId,shift.id,type,amount,detail,actor.name,createdAt,reversal ? 'Reversión' : category,requestId,original?.id ?? null).run();
      await db.prepare(`UPDATE pos_cash_shifts SET ${column}=${column}+? WHERE business_id=? AND id=?`).bind(amount,actor.businessId,shift.id).run();
      if (reversal) await notificationEvent(db,actor,'critical','Reversión de caja','Se revirtió un movimiento de caja.','movimiento de caja',String(movement.meta.last_row_id)).run();
      return null;
    });
    if (result) return json({ error: result.error }, result.status);
    return json({ shift: await activeCashShift(actor) });
  }
  if (data.action === 'close-cash') {
    const actor = await current(request);
    if (!allowsOperation(actor,'Cerrar caja')) return json({error:'No tienes permiso para realizar esta operación.'},403);
    if (!actor || !canUseCash(actor)) return json({ error: 'No tienes permiso para cerrar la caja.' }, 403);
    const countedAmount = Number(data.countedAmount);
    const shiftId = Number(data.shiftId);
    const observation = String(data.observation || '').trim();
    if (!Number.isSafeInteger(shiftId) || shiftId < 1) return json({ error: 'Selecciona un turno válido.' }, 400);
    if (data.countedAmount == null || data.countedAmount === '' || !Number.isSafeInteger(countedAmount) || countedAmount < 0 || countedAmount > 2147483647 || observation.length > 500) return json({ error: 'Ingresa un conteo válido y una observación de hasta 500 caracteres.' }, 400);
    const visible = await canViewShift(actor);
    const result = await env.DB.transaction(async db => {
      const authorized = await current(request, db, true);
      if (!authorized || !canUseCash(authorized) || !allowsOperation(authorized,'Cerrar caja')) {
        return { status: 403, error: 'No tienes permiso para cerrar la caja.' } as const;
      }
      const shift = await db.prepare("SELECT * FROM pos_cash_shifts WHERE business_id=? AND id=? AND status IN ('open','parked') FOR UPDATE").bind(authorized.businessId,shiftId).first<any>();
      if (!shift) return { status: 409, error: 'Este turno ya no está abierto.' } as const;
      if (authorized.role !== 'owner' && (shift.parked_at || Number(shift.opened_by_user_id) !== Number(authorized.id))) return { status: 403, error: 'Solo quien abrió este turno o el propietario puede cerrarlo.' } as const;
      const reconciliation = await startCashReconciliation(db, authorized, shift);
      if (reconciliation.pendingReview) return { status: 409, code: 'OFFLINE_REVIEW_PENDING', error: 'Todavía hay operaciones pendientes de revisión.', reconciliation } as const;
      if (reconciliation.terminals.some(terminal => !terminal.reconciled)) return { status: 409, code: 'TERMINALS_PENDING', error: 'Todavía hay terminales sin conciliar.', reconciliation } as const;
      const expected = expectedCash(shift), difference = countedAmount - expected, closedAt = now();
      if ((!visible || difference !== 0) && !observation) return { status: 400, error: 'Ingresa una observación para cerrar el turno.' } as const;
      const movements = visible ? await db.prepare('SELECT id,type,amount,reason,actor_name,created_at,category,reversal_of FROM pos_cash_movements WHERE shift_id=? ORDER BY created_at,id').bind(shift.id).all<any>() : null;
      await db.prepare("UPDATE pos_cash_shifts SET status='closed',closed_by_user_id=?,closed_by_name=?,counted_amount=?,expected_amount=?,difference=?,closed_at=?,close_observation=? WHERE business_id=? AND id=?").bind(actor.id,actor.name,countedAmount,expected,difference,closedAt,observation,actor.businessId,shift.id).run();
      await notificationEvent(db,actor,difference<0?'critical':difference>0?'warning':'info',difference<0?'Faltante en caja':difference>0?'Sobrante en caja':'Cierre de caja',difference===0?'Se cerró el turno sin diferencias.':('Diferencia registrada: '+cop(difference)),'turno de caja',String(shift.id),'close:'+shift.id).run();
      return {
        summary: visible ? { actual: countedAmount, expected, diff: difference } : { recorded: true },
        receipt: visible ? { ...shift, counted_amount: countedAmount, expected_amount: expected, difference, closed_at: closedAt, closed_by_name: actor.name, close_observation: observation, movements: cashMovementVisibility(movements?.results || [],actor) } : null,
        cashShift: null,
      };
    });
    if ('error' in result) return json({ error: result.error, ...('code' in result ? { code: result.code, reconciliation: result.reconciliation } : {}) }, result.status);
    return json({ ...result, cashShift: await activeCashShift(actor) });
  }
  if (data.action === 'create-worker') {
    const owner = await current(request); if (!owner || owner.role !== 'owner') return json({ error: 'Solo el propietario puede crear usuarios.' }, 403);
    const submitted = data.permissions === undefined ? [] : data.permissions;
    if (!Array.isArray(submitted) || submitted.length>64 || submitted.some(right=>typeof right!=='string' || right.length>100) || submitted.some(right=>missingPermissionParent(right,submitted))) return json({error:'Revisa los permisos y sus módulos requeridos.'},400);
    const permissions=editablePermissions([...submitted,accessVersion]);
    const name=String(data.name || '').trim(), username=String(data.username || '').trim().toLowerCase();
    if (!name || name.length>160 || !username || username.length>80 || typeof data.password !== 'string' || data.password.length < 12 || data.password.length > 128) return json({error:'Completa los datos y usa una contraseña de 12 a 128 caracteres.'},400);
    const passwordHash=await hashPassword(data.password);
    try {
      const worker=await env.DB.transaction(async db=>{
        await keepAuthorized(request,db,owner);
        const stamp=now();
        const inserted=await db.prepare("INSERT INTO pos_users (business_id,name,username,password_hash,role,permissions,created_at) VALUES (?,?,?,?,'worker',?,?) RETURNING id").bind(owner.businessId,name,username,passwordHash,JSON.stringify(permissions),stamp).first<{id:number}>();
        if (!inserted) throw new Error('Cuenta no creada.');
        await db.prepare('INSERT INTO pos_admin_activity (business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,?,?)').bind(owner.businessId,owner.id,inserted.id,'create-worker',stamp).run();
        await notificationEvent(db,owner,'info','Trabajador creado','Se creó una cuenta de acceso.','trabajador',String(inserted.id),'worker:'+inserted.id).run();
        return {id:inserted.id,name,username,role:'worker',permissions};
      });
      return json({worker},201);
    } catch (error) {
      if ((error as {code?:string}).code==='23505') return json({error:'Ese nombre de usuario ya existe en tu negocio.'},409);
      throw error;
    }
  }
  if (data.action === 'update-worker') {
    const owner = await current(request); if (!owner || owner.role !== 'owner') return json({ error: 'Solo el propietario puede cambiar permisos.' }, 403);
    const submitted=data.permissions;
    if (submitted!==undefined && (!Array.isArray(submitted) || submitted.length>64 || submitted.some(right=>typeof right!=='string' || right.length>100) || submitted.some(right=>missingPermissionParent(right,submitted)))) return json({error:'Revisa los permisos y sus módulos requeridos.'},400);
    const target=Number(data.workerId), name=String(data.name || '').trim(), username=String(data.username || '').trim().toLowerCase();
    if (!Number.isSafeInteger(target) || target<1 || !name || name.length>160 || !username || username.length>80) return json({error:'Nombre, usuario y cuenta válidos son obligatorios.'},400);
    if (data.password && (typeof data.password!=='string' || data.password.length<12 || data.password.length>128)) return json({error:'La contraseña debe tener entre 12 y 128 caracteres.'},400);
    const passwordHash=data.password?await hashPassword(data.password):null;
    try {
      const updated=await env.DB.transaction(async db=>{
        await keepAuthorized(request,db,owner);
        const previous=await db.prepare("SELECT name,username,permissions FROM pos_users WHERE business_id=? AND id=? AND role='worker' FOR UPDATE").bind(owner.businessId,target).first<{name:string;username:string;permissions:string}>();
        if (!previous) return null;
        const original=JSON.parse(previous.permissions || '[]');
        const permissions=submitted===undefined?original:editablePermissions(submitted);
        const changed=JSON.stringify([...editablePermissions(original)].sort())!==JSON.stringify([...editablePermissions(permissions)].sort());
        await db.prepare("UPDATE pos_users SET name=?,username=?,permissions=?,password_hash=COALESCE(?,password_hash) WHERE business_id=? AND id=? AND role='worker'").bind(name,username,JSON.stringify(permissions),passwordHash,owner.businessId,target).run();
        if (changed || passwordHash || username!==previous.username) await db.prepare('DELETE FROM pos_sessions WHERE business_id=? AND user_id=?').bind(owner.businessId,target).run();
        if (changed || passwordHash || username!==previous.username || name!==previous.name) await db.prepare('INSERT INTO pos_admin_activity (business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,?,?)').bind(owner.businessId,owner.id,target,'update-worker-access',now()).run();
        if (changed) await notificationEvent(db,owner,'critical','Permisos de trabajador modificados','Se actualizaron los permisos de una cuenta de acceso.','trabajador',String(target)).run();
        return {id:target,name,username,permissions};
      });
      return updated?json({ok:true,worker:updated}):json({error:'No encontramos ese trabajador.'},404);
    } catch (error) {
      if ((error as {code?:string}).code==='23505') return json({error:'Ese nombre de usuario ya existe en tu negocio.'},409);
      throw error;
    }
  }
  if (data.action === 'protect-legacy-device-keys') {
    const actor=await current(request);
    if (actor?.role!=='owner') return json({error:'Se requiere una sesión de propietario.'},403);
    if (!/^[a-f0-9]{64}$/i.test(process.env.SERVICE_DEVICE_KEY?.trim() || '')) return json({error:'El cifrado de equipos requiere configuración.'},503);
    const changed=await env.DB.transaction(async db=>{
      const rows=await db.prepare("SELECT id,device_password FROM pos_service_orders WHERE business_id=? AND device_password<>'' AND device_password NOT LIKE 'ditapos-device:v1:%' ORDER BY id LIMIT 100 FOR UPDATE").bind(actor.businessId).all<{id:number;device_password:string}>();
      for(const row of rows.results) await db.prepare('UPDATE pos_service_orders SET device_password=? WHERE id=? AND business_id=?').bind(encryptDeviceKey(row.device_password,actor.businessId),row.id,actor.businessId).run();
      if(rows.results.length) await db.prepare('INSERT INTO pos_admin_activity (business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,?,?)').bind(actor.businessId,actor.id,actor.businessId,'protect-legacy-device-keys',now()).run();
      return rows.results.length;
    });
    return json({ok:true,changed});
  }
  if (data.action === 'revoke-session') {
    const actor=await current(request);
    if (actor?.role!=='owner') return json({error:'Se requiere una sesión de propietario.'},403);
    const sessions=await env.DB.prepare('SELECT id,user_id FROM pos_sessions WHERE business_id=? AND expires_at>?').bind(actor.businessId,now()).all<{id:string;user_id:number}>();
    const target=sessions.results.find(row=>sessionReference(row.id)===data.reference);
    if (!target || target.id===cookie(request)) return json({error:'Selecciona otra sesión activa.'},404);
    await env.DB.transaction(async db=>{
      await keepAuthorized(request,db,actor);
      const removed=await db.prepare('DELETE FROM pos_sessions WHERE id=? AND business_id=? RETURNING user_id').bind(target.id,actor.businessId).first<{user_id:number}>();
      if (removed) await db.prepare('INSERT INTO pos_admin_activity (business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,?,?)').bind(actor.businessId,actor.id,removed.user_id,'revoke-session',now()).run();
    });
    return json({ok:true});
  }
  if (data.action === 'update-owner' || data.action === 'change-owner-password') {
    const owner = await current(request); if (!owner || owner.role !== 'owner') return json({ error: 'Sesión de propietario requerida.' }, 403);
    if (owner.demo) return json({error:'La cuenta de demostración utiliza datos de acceso ficticios.'},403);
    const passwordChange=data.action==='change-owner-password';
    if ((!passwordChange && (!data.name?.trim() || !data.username?.trim())) || !data.currentPassword) return json({ error: 'Nombre, usuario y contraseña actual son obligatorios.' }, 400);
    const saved = await env.DB.prepare("SELECT password_hash FROM pos_users WHERE id=? AND business_id=? AND role='owner'").bind(owner.id,owner.businessId).first<{ password_hash: string }>();
    if (!saved || !(await validPassword(String(data.currentPassword), saved.password_hash))) return json({ error: 'La contraseña actual no es correcta.' }, 401);
    if (data.newPassword && (typeof data.newPassword !== 'string' || data.newPassword.length < 12 || data.newPassword.length > 128 || data.newPassword !== data.confirmPassword)) return json({ error: 'Usa entre 12 y 128 caracteres y confirma la nueva contraseña.' }, 400);
    if (passwordChange && !data.newPassword) return json({error:'Ingresa la nueva contraseña.'},400);
    try {
      const passwordHash=passwordChange?await hashPassword(data.newPassword):null;
      const updated=await env.DB.transaction(async db=>{
        const locked=await db.prepare("SELECT id FROM pos_users WHERE id=? AND business_id=? AND role='owner' AND password_hash=? FOR UPDATE").bind(owner.id,owner.businessId,saved.password_hash).first();
        if (!locked) return false;
        await keepAuthorized(request,db,owner);
        const stamp=now();
        if (passwordChange) await db.batch([
          db.prepare("UPDATE pos_users SET password_hash=? WHERE id=? AND business_id=? AND role='owner'").bind(passwordHash,owner.id,owner.businessId),
          db.prepare('DELETE FROM pos_sessions WHERE business_id=? AND user_id=? AND id<>?').bind(owner.businessId,owner.id,cookie(request)),
          db.prepare('UPDATE pos_password_reset_tokens SET used_at=? WHERE business_id=? AND user_id=? AND used_at IS NULL').bind(stamp,owner.businessId,owner.id),
          notificationEvent(db,owner,'critical','Contraseña del propietario actualizada','Se cambió la contraseña de la cuenta propietaria.','cuenta',String(owner.id)),
        ]);
        else await db.prepare("UPDATE pos_users SET name=?,username=? WHERE id=? AND business_id=? AND role='owner'").bind(data.name.trim(),data.username.trim().toLowerCase(),owner.id,owner.businessId).run();
        await db.prepare('INSERT INTO pos_admin_activity (business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,?,?)').bind(owner.businessId,owner.id,owner.id,data.action,stamp).run();
        return true;
      });
      if (!updated) return json({error:'La contraseña actual ya cambió. Vuelve a iniciar sesión.'},409);
      if (passwordChange) return json({ok:true});
      return json({user:{name:data.name.trim(),username:data.username.trim().toLowerCase()}});
    } catch (error) {
      if ((error as {code?:string}).code==='23505') return json({error:'El nombre de usuario ya existe en tu negocio.'},409);
      throw error;
    }
  }
  if (['delete-worker','reactivate-worker','link-worker','revoke-worker-sessions'].includes(data.action)) {
    const actor = await current(request);
    if (actor?.role !== 'owner') return json({error:'Se requiere una sesión de propietario.'},403);
    const target = Number(data.workerId);
    if (!Number.isSafeInteger(target) || target < 1) return json({error:'Cuenta inválida.'},400);
    const stamp=now();
    try {
      const applied=await env.DB.transaction(async db=>{
        await keepAuthorized(request,db,actor);
        const employeeId=data.action==='link-worker' && data.employeeId != null ? Number(data.employeeId) : null;
        if (employeeId!==null && (!Number.isSafeInteger(employeeId) || employeeId<1 || !await db.prepare('SELECT id FROM pos_employees WHERE business_id=? AND id=? AND active=1 FOR SHARE').bind(actor.businessId,employeeId).first())) return null;
        const worker=await db.prepare("SELECT id,disabled_at,employee_id FROM pos_users WHERE business_id=? AND id=? AND role='worker' FOR UPDATE").bind(actor.businessId,target).first<{id:number;disabled_at:string|null;employee_id:number|null}>();
        if (!worker) return null;
        if (data.action==='link-worker') {
          if (Number(worker.employee_id)===Number(employeeId)) return {disabledAt:worker.disabled_at};
          await db.prepare("UPDATE pos_users SET employee_id=? WHERE business_id=? AND id=? AND role='worker'").bind(employeeId,actor.businessId,target).run();
        } else {
          if (data.action==='reactivate-worker' && worker.employee_id && !await db.prepare('SELECT id FROM pos_employees WHERE business_id=? AND id=? AND active=1').bind(actor.businessId,worker.employee_id).first()) return null;
          if (data.action==='delete-worker' && worker.disabled_at) return {disabledAt:worker.disabled_at};
          if (data.action==='reactivate-worker' && !worker.disabled_at) return {disabledAt:null};
          if (data.action!=='revoke-worker-sessions') await db.prepare("UPDATE pos_users SET disabled_at=? WHERE business_id=? AND id=? AND role='worker'").bind(data.action==='delete-worker'?stamp:null,actor.businessId,target).run();
          const sessions=await db.prepare('DELETE FROM pos_sessions WHERE business_id=? AND user_id=? RETURNING user_id').bind(actor.businessId,target).all();
          if (data.action==='revoke-worker-sessions' && sessions.results.length===0) return {disabledAt:worker.disabled_at};
        }
        await db.prepare('INSERT INTO pos_admin_activity (business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,?,?)').bind(actor.businessId,actor.id,target,data.action==='delete-worker'?'disable-worker':data.action,stamp).run();
        if (data.action==='delete-worker' && !worker.disabled_at) await notificationEvent(db,actor,'info','Trabajador desactivado','Se desactivó una cuenta de acceso.','trabajador',String(target)).run();
        return {disabledAt:data.action==='delete-worker'?stamp:data.action==='reactivate-worker'?null:worker.disabled_at};
      });
      return applied ? json({ok:true,...applied}) : json({error:'Cuenta o trabajador activo no disponible en este negocio.'},404);
    } catch (error) {
      if ((error as {code?:string}).code==='23505') return json({error:'El trabajador ya está vinculado a otra cuenta.'},409);
      throw error;
    }
  }
  if (['save-notification-preferences','mark-notifications-read','archive-notification','delete-notification'].includes(data.action)) {
    const owner = await current(request);
    if (owner?.role !== 'owner') return json({error:'Solo el propietario puede gestionar las notificaciones.'},403);
    if (data.action === 'save-notification-preferences') {
      const preferences = notificationPreferences(data.preferences);
      if (Object.keys(preferences).some(key => preferences[key as keyof typeof preferences] !== data.preferences?.[key])) return json({error:'Configura un porcentaje de 0 a 100 y un plazo de 1 a 365 días.'},400);
      await env.DB.prepare('UPDATE pos_businesses SET notification_preferences=? WHERE id=?').bind(JSON.stringify(preferences),owner.businessId).run();
      return json({preferences});
    }
    if (data.action === 'mark-notifications-read') {
      if (data.ids === undefined) await env.DB.prepare('UPDATE pos_notifications SET read_at=? WHERE business_id=? AND archived_at IS NULL AND read_at IS NULL').bind(now(),owner.businessId).run();
      else {
        const ids = Array.isArray(data.ids) ? (data.ids as unknown[]).map(Number).filter(id=>Number.isSafeInteger(id)&&id>0).slice(0,100) : [];
        if (!ids.length) return json({error:'Selecciona notificaciones válidas.'},400);
        await env.DB.prepare(`UPDATE pos_notifications SET read_at=? WHERE business_id=? AND archived_at IS NULL AND read_at IS NULL AND id IN (${ids.map(()=>'?').join(',')})`).bind(now(),owner.businessId,...ids).run();
      }
    } else {
      const id = Number(data.id);
      if (!Number.isSafeInteger(id)||id<1) return json({error:'Notificación no válida.'},400);
      await env.DB.prepare('UPDATE pos_notifications SET archived_at=? WHERE business_id=? AND id=? AND archived_at IS NULL').bind(now(),owner.businessId,id).run();
    }
    return json({counts:await notificationCounts(owner.businessId)});
  }
  if (data.action === 'logout') { const id = cookie(request); if (id) await env.DB.prepare('DELETE FROM pos_sessions WHERE id=?').bind(id).run(); return json({ ok: true }, 200, { 'Set-Cookie': `${SESSION}=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0` }); }
  return json({ error: 'Acción no válida.' }, 400);
  } catch (error) {
    if (error instanceof SessionAccessChanged) return json({error:'Tu sesión o tus permisos cambiaron. Vuelve a iniciar sesión.'},403);
    return json({ error: "No fue posible completar la operación." }, 500);
  }
}
