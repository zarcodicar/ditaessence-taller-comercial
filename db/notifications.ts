import { env } from './railway';
import { notificationPreferences } from '../app/notification-preferences';

type Database = Pick<typeof env.DB, 'prepare'>;
type Actor = { businessId: number; name: string };

export function notificationEvent(db: Database, actor: Actor, severity: 'critical' | 'warning' | 'info', type: string, message: string, entity: string, reference: string, key: string | null = null) {
  return db.prepare(`INSERT INTO pos_notifications (business_id,severity,type,message,actor_name,entity_type,entity_id,created_at,event_key)
    SELECT id,?,?,?,?,?,?,?,? FROM pos_businesses WHERE id=?
    AND (?='critical' OR COALESCE((notification_preferences::jsonb->>?)::boolean,true))
    ON CONFLICT (business_id,event_key) DO NOTHING`)
    .bind(severity,type,message,actor.name,entity,reference,new Date().toISOString(),key,actor.businessId,severity,severity==='warning'?'warnings':'info');
}

export async function notificationSettings(db: Database, businessId: number) {
  const row = await db.prepare('SELECT notification_preferences FROM pos_businesses WHERE id=?').bind(businessId).first<{notification_preferences:string}>();
  return notificationPreferences(JSON.parse(row?.notification_preferences || '{}'));
}

export async function scanNotificationIncidents(businessId: number) {
  const at = new Date();
  await env.DB.transaction(async db => {
    const claimed = await db.prepare("UPDATE pos_businesses SET notification_scan_at=? WHERE id=? AND (notification_scan_at IS NULL OR notification_scan_at<?) RETURNING id")
      .bind(at.toISOString(),businessId,new Date(at.getTime()-60000).toISOString()).first();
    if (!claimed || !(await notificationSettings(db,businessId)).warnings) return;
    const preferences = await notificationSettings(db,businessId);
    const actor = {businessId,name:'Sistema'};
    const state = await db.prepare('SELECT products FROM pos_business_state WHERE business_id=?').bind(businessId).first<{products:string}>();
    const products = JSON.parse(state?.products || '[]');
    const orders = await db.prepare("SELECT order_number,status,estimated_delivery_at,repair_completed_at FROM pos_service_orders WHERE business_id=? AND status NOT IN ('Entregado','Cancelado','Sin reparación') AND (estimated_delivery_at IS NOT NULL OR repair_completed_at IS NOT NULL)").bind(businessId).all<{order_number:string;status:string;estimated_delivery_at:string|null;repair_completed_at:string|null}>();
    const incidents = new Map<string,{title:string;message:string;entity:string;reference:string}>();
    for (const product of products) {
      if (product.archived || product.archivedAt || Number(product.stock)>Number(product.min||0)) continue;
      const reference = String(product.id);
      const empty = Number(product.stock)===0;
      const key = 'incident:'+(empty?'empty:':'low:')+reference;
      incidents.set(key,{title:empty?'Producto agotado':'Existencias bajas',message:String(product.name),entity:'producto',reference});
    }
    for (const order of orders.results) {
      const ready = order.status==='Reparado / listo para entregar';
      const promised = order.estimated_delivery_at || '';
      const missed = promised && Date.parse(promised.length<=16 ? promised+'-05:00' : promised)<at.getTime();
      const waiting = order.repair_completed_at && Date.parse(order.repair_completed_at) <= at.getTime()-preferences.deliveryDays*86400000;
      if (ready ? !waiting : !missed) continue;
      const reference = order.order_number;
      const key = 'incident:'+(ready?'delivery:':'overdue:')+reference;
      incidents.set(key,{title:ready?'Equipo pendiente de entrega':'Reparación atrasada',message:'Revisa la orden '+reference+'.',entity:'orden de servicio',reference});
    }
    const existing = await db.prepare("SELECT id,event_key FROM pos_notifications WHERE business_id=? AND event_key LIKE 'incident:%'").bind(businessId).all<{id:number;event_key:string}>();
    for (const row of existing.results) {
      if (!incidents.delete(row.event_key)) await db.prepare('UPDATE pos_notifications SET event_key=NULL WHERE business_id=? AND id=?').bind(businessId,row.id).run();
    }
    for (const [key,item] of incidents) await notificationEvent(db,actor,'warning',item.title,item.message,item.entity,item.reference,key).run();
  });
}
