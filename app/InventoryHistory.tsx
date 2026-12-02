"use client";

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

type Movement = { id: string; product_name: string; kind: string; before_stock: number; after_stock: number; reason: string; actor_name: string; created_at: string };
type Unit = { id: string; identifier: string; secondary_identifier?: string; status: string; unit_cost?: string | number; supplier?: string; received_at: string; sale_number?: string };
const money = new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP'});
const kinds = ['Existencia inicial','Recepción','Venta','Devolución','Anulación','Consumo de repuesto','Retorno de repuesto','Ajuste','Archivado','Reactivación'];
const statuses: Record<string,string> = {available:'Disponible',sold:'Vendida',returned:'Devuelta fuera de stock',adjusted_out:'Retirada por ajuste'};
const emptyFilters = { query:'', status:'', kind:'', actor:'', from:'', to:'' };

export function InventoryHistory({ productId, productName, showUnits = false, onClose }: { productId: string; productName?: string; showUnits?: boolean; onClose: () => void }) {
  const [units,setUnits] = useState<Unit[]>([]);
  const [rows,setRows] = useState<Movement[]>([]);
  const [filters,setFilters] = useState(emptyFilters);
  const [page,setPage] = useState(0);
  const [hasMore,setHasMore] = useState(false);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({resource:showUnits?'inventory-units':'inventory-movements',productId,page:String(page),...filters});
    setLoading(true); setError('');
    const timer = window.setTimeout(() => {
      fetch('/api/auth?' + params,{signal:controller.signal}).then(async response => {
        const data = await response.json() as { movements?: Movement[]; units?: Unit[]; hasMore?: boolean; error?: string };
        if (!response.ok) throw new Error(data.error || 'No fue posible cargar el historial.');
        setRows(data.movements || []); setUnits(data.units || []); setHasMore(Boolean(data.hasMore));
      }).catch(reason => { if (!controller.signal.aborted) setError(reason.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    },180);
    return () => {window.clearTimeout(timer); controller.abort();};
  }, [productId,showUnits,filters,page]);
  const change = (key: keyof typeof emptyFilters, value:string) => { setPage(0); setFilters(current=>({...current,[key]:value})); };
  return <div className="inventory-modal-backdrop"><section className="inventory-modal inventory-reception inventory-history-dialog" role="dialog" aria-modal="true" aria-labelledby="inventory-history-title">
    <div className="inventory-modal-heading"><div><h3 id="inventory-history-title">{showUnits ? 'Unidades identificadas' : 'Historial de inventario'}</h3>{productName && <p>Producto: {productName}</p>}</div><Button type="button" variant="outline" onClick={onClose}>Cerrar</Button></div>
    <div className="inventory-history-filters">
      {(!productId || showUnits) && <label>{showUnits?'IMEI o número de serie':'Producto'}<input value={filters.query} onChange={event=>change('query',event.target.value)} /></label>}
      {showUnits ? <label>Estado<select value={filters.status} onChange={event=>change('status',event.target.value)}><option value="">Todos</option>{Object.entries(statuses).map(([value,text])=><option key={value} value={value}>{text}</option>)}</select></label> : <>
        <label>Tipo de movimiento<select value={filters.kind} onChange={event=>change('kind',event.target.value)}><option value="">Todos</option>{kinds.map(kind=><option key={kind}>{kind}</option>)}</select></label>
        <label>Responsable<input value={filters.actor} onChange={event=>change('actor',event.target.value)}/></label>
        <label>Desde<input type="date" value={filters.from} onChange={event=>change('from',event.target.value)}/></label>
        <label>Hasta<input type="date" value={filters.to} min={filters.from || undefined} onChange={event=>change('to',event.target.value)}/></label>
      </>}
      <Button variant="outline" onClick={()=>{setPage(0);setFilters(emptyFilters);}}>Limpiar filtros</Button>
    </div>
    {loading && <p role="status">Cargando…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && !(showUnits ? units.length : rows.length) && <div className="inventory-dialog-empty" role="status">
      <strong>{showUnits ? "No se encontraron unidades" : "No se encontraron movimientos"}</strong>
      <p>{Object.values(filters).some(Boolean) ? "Ajusta los filtros o límpialos para ampliar la búsqueda." : showUnits ? "Las unidades aparecerán aquí cuando se registren en inventario." : "Las entradas, ventas y ajustes aparecerán aquí cuando se registren."}</p>
    </div>}
    {!loading && !error && units.map(unit => <article className="inventory-reception-line" key={unit.id}>
      <strong>{unit.identifier}{unit.secondary_identifier ? ' / ' + unit.secondary_identifier : ''}</strong>
      <span>{statuses[unit.status] || unit.status}{unit.sale_number ? ' · ' + unit.sale_number : ''}</span>
      <span>Ingreso {new Date(unit.received_at).toLocaleString('es-CO')} · {unit.supplier || 'Sin proveedor registrado'}</span>
      {unit.unit_cost != null && <span>Costo de adquisición {money.format(Number(unit.unit_cost))}</span>}
    </article>)}
    {!loading && !error && rows.map(row => <article className="inventory-reception-line" key={row.id}>
      <strong>{row.product_name} · {row.kind}</strong>
      <span>Antes {row.before_stock} · Después {row.after_stock} · Cambio {Number(row.after_stock) - Number(row.before_stock)}</span>
      <small>{row.actor_name} · {new Date(row.created_at).toLocaleString('es-CO')}</small>
      {row.reason && <span>{row.reason}</span>}
    </article>)}
    <nav className="inventory-pagination" aria-label="Paginación de historial"><Button variant="outline" disabled={loading || page===0} onClick={()=>setPage(page-1)}>Anterior</Button><span>Página {page+1}</span><Button variant="outline" disabled={loading || !hasMore} onClick={()=>setPage(page+1)}>Siguiente</Button></nav>
  </section></div>;
}
