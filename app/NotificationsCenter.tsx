'use client';

import { Archive, Bell, Check, CheckCheck, CircleAlert, Info, Settings, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { notificationDefaults, type NotificationPreferences } from './notification-preferences';

export type NotificationCounts = { unread: number; critical: number; warning: number };
export type PosNotification = {
  id: number;
  type: string;
  severity: 'info' | 'warning' | 'critical';
  message: string;
  actor_name: string;
  entity_type?: string;
  entity_id?: string;
  created_at: string;
  read_at?: string;
};
const filters = [
  ['all','Todas','Todavía no hay notificaciones.'],
  ['unread','Sin leer','Estás al día.'],
  ['critical','Críticas','No hay avisos críticos.'],
  ['warning','Advertencias','No hay advertencias.'],
  ['info','Informativas','No hay avisos informativos.'],
  ['archived','Archivadas','Todavía no hay avisos archivados.'],
] as const;
const linkedEntities = new Set(["venta","orden de servicio","devolución","devolución de reparación","devolución de mercancía","producto","recepción","turno de caja","movimiento de caja","equipo","trabajador","cuenta","liquidación"]);
const priorities = {
  critical: { label:'Crítica', Icon:ShieldAlert },
  warning: { label:'Advertencia', Icon:CircleAlert },
  info: { label:'Informativa', Icon:Info },
};

async function notifyRequest<T>(action: string, data: object) {
  const response = await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...data})});
  if (!response.ok) throw new Error('No se pudo guardar el cambio. Intenta de nuevo.');
  return await response.json() as T;
}

export function NotificationBell({ pending, onOpen }: {pending:number;onOpen:()=>void}) {
  return <button aria-label={`Abrir centro de notificaciones · ${pending} sin leer`} className="notification-bell" onClick={onOpen}><Bell />{pending>0 && <i>{pending>99?'99+':pending}</i>}</button>;
}

export function NotificationsCenter({ counts, onCounts, onPreferences, onSource }: {
  counts: NotificationCounts; onCounts:(counts:NotificationCounts)=>void; onPreferences:()=>void;
  onSource:(item:PosNotification)=>void;
}) {
  const [filter,setFilter] = useState<typeof filters[number][0]>('all');
  const [day,setDay] = useState('');
  const [page,setPage] = useState(1);
  const [revision,setRevision] = useState(0);
  const [items,setItems] = useState<PosNotification[]>([]);
  const [total,setTotal] = useState(0);
  const [loading,setLoading] = useState(true);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  useEffect(()=>{
    const controller = new AbortController();
    let active = true;
    const refresh = async (initial = false) => {
      if (!initial && document.visibilityState!=='visible') return;
      try {
        const response = await fetch('/api/auth?'+new URLSearchParams({view:'notifications',filter,day,page:String(page)}),{signal:controller.signal});
        if(!response.ok) throw new Error('No se pudieron cargar las notificaciones.');
        const data = await response.json() as {items:PosNotification[];total:number;counts:NotificationCounts};
        if(active){setItems(data.items);setTotal(data.total);onCounts(data.counts);setError('');}
      } catch { if(active) setError('No se pudieron cargar las notificaciones.'); }
      finally {if(active) setLoading(false);}
    };
    setLoading(true);
    void refresh(true);
    const timer = window.setInterval(()=>void refresh(),30000);
    return ()=>{active=false;controller.abort();window.clearInterval(timer);};
  },[filter,day,page,revision,onCounts]);
  const mutate = async (action:string,data:object) => {
    setSaving(true);
    try {
      const result=await notifyRequest<{counts:NotificationCounts}>(action,data);
      onCounts(result.counts);
      if(items.length===1 && page>1 && (action==='archive-notification'||filter==='unread'))setPage(page-1);
      setRevision(value=>value+1);
    } catch { setError('No se pudo actualizar el aviso. Intenta de nuevo.'); }
    finally {setSaving(false);}
  };
  return <section className="notifications-view notification-center">
    <div className="notifications-heading"><div><h2>Notificaciones</h2><p>Revisa los eventos que necesitan seguimiento en tu negocio.</p></div><div className="notification-actions"><button className="notifications-read-all" onClick={onPreferences}><Settings/> Preferencias</button><button className="notifications-read-all" disabled={!counts.unread||saving} onClick={()=>void mutate('mark-notifications-read',{})}><CheckCheck/> Marcar todas como leídas</button></div></div>
    <div className="notification-indicators">
      <span><Bell/><b>{counts.unread}</b> Sin leer</span><span><ShieldAlert/><b>{counts.critical}</b> {counts.critical===1?'crítica':'críticas'}</span><span><CircleAlert/><b>{counts.warning}</b> {counts.warning===1?'advertencia':'advertencias'}</span>
    </div>
    <div className="notification-toolbar">
      <div className="notification-filters" aria-label="Filtrar notificaciones">{filters.map(([value,label])=><button key={value} className={filter===value?'active':''} aria-pressed={filter===value} onClick={()=>{setFilter(value);setPage(1);}}>{label}</button>)}</div>
      <label>Fecha <input type="date" value={day} onChange={event=>{setDay(event.target.value);setPage(1);}}/></label>
    </div>
    {error && <p role="alert" className="notification-feedback">{error} <button onClick={()=>setRevision(value=>value+1)}>Reintentar</button></p>}
    <div className="notification-list" aria-busy={loading}>
      {loading ? <p className="notification-empty" role="status">Cargando avisos…</p> : items.length ? items.map(item=>{
        const priority=priorities[item.severity]||priorities.info;
        return <article className={`notification-record ${item.severity} ${item.read_at?'':'unread'}`} key={item.id}>
          <span className={`notification-detail-icon ${item.severity}`}><priority.Icon/></span>
          <div><h3>{item.type} <small>{priority.label}</small></h3><p>{item.message}</p><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('es-CO',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Bogota'})}</time>{item.actor_name && <span> · {item.actor_name}</span>}</div>
          <div className="notification-actions">
            {item.entity_id && linkedEntities.has(item.entity_type || '') && <button className="notifications-read-all" onClick={()=>onSource(item)}>Ver registro · {item.entity_id}</button>}
            {filter!=='archived' && <>{!item.read_at && <button className="notifications-read-all" disabled={saving} onClick={()=>void mutate('mark-notifications-read',{ids:[item.id]})}><Check/> Marcar leída</button>}<button className="notifications-read-all" disabled={saving} onClick={()=>void mutate('archive-notification',{id:item.id})}><Archive/> Archivar</button></>}
          </div>
        </article>;
      }) : !error && <div className="notification-empty"><Bell/><b>{day?'No hay avisos para la fecha seleccionada.':filters.find(([value])=>value===filter)?.[2]}</b></div>}
    </div>
    {total>20 && <nav className="notification-actions notification-pages" aria-label="Páginas de notificaciones"><button className="notifications-read-all" disabled={page===1||loading} onClick={()=>setPage(page-1)}>Anterior</button><span>Página {page} de {Math.ceil(total/20)}</span><button className="notifications-read-all" disabled={page*20>=total||loading} onClick={()=>setPage(page+1)}>Siguiente</button></nav>}
  </section>;
}

export function NotificationSettings() {
  const [form,setForm] = useState(notificationDefaults);
  const [loaded,setLoaded] = useState(false);
  const [saving,setSaving] = useState(false);
  const [status,setStatus] = useState('');
  useEffect(()=>{
    const controller=new AbortController();
    void fetch('/api/auth?view=notifications',{signal:controller.signal}).then(async response=>{
      if(!response.ok) throw new Error();
      setForm((await response.json() as {preferences:NotificationPreferences}).preferences);
      setLoaded(true);
    }).catch(()=>{if(!controller.signal.aborted)setStatus('No se pudieron cargar las preferencias. Vuelve a abrir este apartado.');});
    return ()=>controller.abort();
  },[]);
  const save=async (event:React.FormEvent)=>{
    event.preventDefault();setSaving(true);setStatus('');
    try{const data=await notifyRequest<{preferences:NotificationPreferences}>('save-notification-preferences',{preferences:form});setForm(data.preferences);setStatus('Preferencias guardadas.');}
    catch{setStatus('No se guardaron las preferencias. Revisa los valores e intenta de nuevo.');}
    finally{setSaving(false);}
  };
  return <form className="notification-preferences settings-form" onSubmit={save}>
    <h3>Preferencias de notificaciones</h3><p className="settings-help">Las notificaciones críticas permanecen habilitadas.</p>
    <fieldset disabled={!loaded||saving} className="settings-price-options">
      {(['warnings','info'] as const).map(key=><label className="pos-setting-row" key={key}><span><b>{key==='warnings'?'Advertencias':'Avisos informativos'}</b><small>{key==='warnings'?'Informa sobre situaciones que requieren seguimiento, como existencias bajas o productos agotados.':'Informa sobre operaciones relevantes del negocio.'}</small></span><Switch checked={form[key]} onCheckedChange={checked=>setForm({...form,[key]:checked})}/></label>)}
      <label className="pos-setting-row"><span><b>Umbral de descuentos (%)</b><small>Genera una alerta cuando un descuento supera el porcentaje establecido.</small></span><input required type="number" min={0} max={100} value={Number.isNaN(form.discountPercent)?'':form.discountPercent} onChange={event=>setForm({...form,discountPercent:event.target.valueAsNumber})}/></label>
      <label className="pos-setting-row"><span><b>Equipos pendientes de entrega (días)</b><small>Genera una alerta cuando un equipo listo permanece sin entregar durante el plazo configurado.</small></span><input required type="number" min={1} max={365} value={Number.isNaN(form.deliveryDays)?'':form.deliveryDays} onChange={event=>setForm({...form,deliveryDays:event.target.valueAsNumber})}/></label>
      <button className="notifications-read-all notification-preferences-save" type="submit">{saving?'Guardando…':'Guardar preferencias'}</button>
    </fieldset>
    <p role="status">{status || (!loaded?'Cargando preferencias…':'')}</p>
  </form>;
}
