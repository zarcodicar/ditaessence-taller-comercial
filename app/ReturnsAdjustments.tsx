'use client';

import { recordedRefund, refundMethods } from './refund-payments';
import { serviceDay } from './service-time';
import { useEffect, useRef, useState } from 'react';
import { demoDocumentPhone } from './demo-privacy';
import { AlertTriangle, PackageCheck, Printer, RotateCcw, Search, Smartphone, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

const money = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const dateTime = (value?: string) => {
  const instant = value ? new Date(value) : null;
  return instant && Number.isFinite(instant.getTime()) ? new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' }).format(instant) : '—';
};

type ReturnLine = { id: number | string; name: string; qty: number; price: number; units?: { id: number | string; identifier: string }[] };
type ReturnSale = { number: string; clientId?: string; total: number; date?: string; createdAt?: string; items: ReturnLine[] };
type SaleReturnContext = { refunded: number; quantities: Record<string, number>; unitIds: string[] };
type ReturnRecord = {
  id: number | string; created_at: string; source_type: string; source_id: string; source_number: string;
  amount: number; actor_name: string; reason: string; return_type: string; payment_method: string;
  payment_breakdown?: string | null; compensates_id?: number | string; compensated?: boolean; items: ReturnLine[];
};

function refundMethodLabel(record: ReturnRecord) {
  const breakdown = recordedRefund(record);
  if (!breakdown) return record.payment_method;
  return refundMethods.filter(method => breakdown[method] > 0).map(method => method + ' ' + money.format(breakdown[method])).join(' · ');
}

function ReceiptCopy({ receipt, settings, copy }: any) {
  const compensation = Boolean(receipt.compensates_id);
  const service = receipt.source_type === 'service_order' || receipt.return_type === 'service_refund';
  return <article className="returns-receipt-copy">
    <header>{copy && <span className="returns-copy-label">{copy}</span>}<b>{settings?.businessName || 'DitaPOS Tech'}</b><small>{settings?.address || ''}{settings?.phone ? ` · Tel. ${demoDocumentPhone(settings.phone)}` : ''}</small><h3>{compensation ? "COMPROBANTE DE COMPENSACIÓN" : "COMPROBANTE DE DEVOLUCIÓN"}</h3><strong>{service ? `ORDEN DE SERVICIO ${receipt.source_number}` : `VENTA ${receipt.source_number}`}</strong></header>
    <div className="returns-receipt-meta">
      <p><span>Comprobante</span><b>#{receipt.id}</b></p>{compensation && <p><span>Devolución original</span><b>#{receipt.compensates_id}</b></p>}
      <p><span>Fecha y hora</span><b>{dateTime(receipt.created_at)}</b></p><p><span>Responsable</span><b>{receipt.actor_name}</b></p><p><span>{compensation ? "Medio compensado" : "Medio de devolución"}</span><b>{refundMethodLabel(receipt)}</b></p>
      {receipt.customer && <p><span>Cliente</span><b>{receipt.customer}</b></p>}{receipt.phone && <p><span>Teléfono</span><b>{demoDocumentPhone(receipt.phone)}</b></p>}{receipt.device && <p><span>Equipo</span><b>{receipt.device}</b></p>}
      {typeof receipt.received === 'number' && <p><span>Abonos recibidos</span><b>{money.format(receipt.received)}</b></p>}{typeof receipt.previousReturns === 'number' && receipt.previousReturns > 0 && <p><span>Devuelto anteriormente</span><b>{money.format(receipt.previousReturns)}</b></p>}
      {receipt.items?.map((item: any) => <p key={item.id}><span>{item.name} × {item.qty}</span><b>{money.format(Number(item.price || 0) * Number(item.qty || 0))}</b></p>)}
    </div>
    <p className="returns-receipt-reason"><b>Motivo:</b> {receipt.reason}</p><div className="returns-receipt-total"><span>{compensation ? "VALOR COMPENSADO" : "VALOR DEVUELTO"}</span><b>{money.format(Number(receipt.amount))}</b></div>
    {service && receipt.status && <p className="returns-receipt-status">Estado de la orden: <b>{receipt.status}</b></p>}<p className="returns-receipt-note">{compensation ? "La devolución original y su compensación quedan registradas en el sistema." : "El pago original y esta devolución quedan registrados en el sistema."}</p><footer><span>Firma de quien recibe</span><span>Firma del responsable</span></footer>
  </article>;
}

function ReturnDetail({ item, onClose, onPrint, onCompensate }: any) {
  const items = typeof item.items === 'string' ? JSON.parse(item.items || '[]') : item.items || [];
  return <div className="returns-receipt-backdrop"><section className="returns-detail-modal"><header><div><span>DEVOLUCIÓN REGISTRADA</span><h3>{item.compensates_id ? 'Compensación #' + item.id + ' de devolución #' + item.compensates_id : item.return_type === 'service_refund' ? 'Devolución de reparación' : 'Devolución de mercancía'} · {item.source_number}</h3><p>Consulta completa del movimiento, conservado sin borrar el pago original.</p></div><div><Button variant="outline" onClick={onClose}>Cerrar</Button><Button variant="outline" onClick={onPrint}>Reimprimir</Button>{onCompensate && <Button variant="outline" onClick={onCompensate}>Compensar</Button>}</div></header><div className="returns-detail-grid"><p><span>Fecha y hora</span><b>{dateTime(item.created_at)}</b></p><p><span>Responsable</span><b>{item.actor_name}</b></p><p><span>Medio</span><b>{refundMethodLabel(item)}</b></p><p><span>Tipo</span><b>{item.return_type === 'service_refund' ? 'Reparación' : 'Mercancía'}</b></p><p><span>Referencia</span><b>{item.source_number}</b></p><p><span>Movimiento de caja</span><b>{item.shift_id ? `Caja #${item.shift_id}` : 'Sin movimiento de efectivo'}</b></p></div><div className="returns-detail-reason"><span>Motivo informado</span><p>{item.reason}</p></div>{items.length > 0 && <div className="returns-detail-items"><b>Productos devueltos</b>{items.map((line: any) => <p key={line.id}><span>{line.name} × {line.qty}</span><strong>{money.format(Number(line.price || 0) * Number(line.qty || 0))}</strong></p>)}</div>}<div className="returns-detail-total"><span>Valor devuelto</span><b>{money.format(Number(item.amount))}</b></div></section></div>;
}

export function ReturnsAdjustments({ initialReturnId, receiptSettings, onNotice, onCashShift, onBusinessState, canRegister, isOwner }: any) {
  const [saleContext, setSaleContext] = useState<SaleReturnContext | null>(null);
  const [contextStatus, setContextStatus] = useState('');
  const contextRequest = useRef<AbortController | null>(null);
  useEffect(() => () => contextRequest.current?.abort(), []);
  const [returnUnits, setReturnUnits] = useState<Record<string, string[]>>({});
  const [tab, setTab] = useState<'repair' | 'sale' | 'history'>(initialReturnId?'history':'repair');
  const [data, setData] = useState<{ serviceOrders: any[]; sales: ReturnSale[]; returns: ReturnRecord[] }>({ serviceOrders: [], sales: [], returns: [] });
  const [query, setQuery] = useState(''); const [repair, setRepair] = useState<any>(null); const [sale, setSale] = useState<ReturnSale | null>(null); const [reason, setReason] = useState(''); const [amount, setAmount] = useState(''); const [method, setMethod] = useState('Efectivo'); const [split, setSplit] = useState<Record<string,string>>({}); const [methodReason,setMethodReason] = useState(''); const inFlight = useRef(false); const request = useRef<{key:string;id:string} | null>(null); const [destinations, setDestinations] = useState<Record<string,string>>({}); const [quantities, setQuantities] = useState<Record<string, number>>({}); const [busy, setBusy] = useState(false); const [receipt, setReceipt] = useState<any>(null); const [formError, setFormError] = useState(''); const [detail, setDetail] = useState<any>(null);
  const pendingReference = useRef(initialReturnId);
  useEffect(()=>{
    if (!pendingReference.current) return;
    const record=data.returns.find((item:any)=>String(item.id)===pendingReference.current);
    if (record){pendingReference.current=undefined;setDetail(record);}
  },[data.returns]);
  const load = async () => { const response = await fetch('/api/auth?resource=returns-dashboard', { cache: 'no-store' }); const result = await response.json(); if (!response.ok) throw new Error(result.error || 'No se pudo cargar el módulo.'); setData(result); };
  useEffect(() => { void load().catch((error: any) => onNotice(error.message)); }, []);
  const [correction,setCorrection] = useState<{item:any;reason:string;confirmed:boolean} | null>(null);
  const [saleDate, setSaleDate] = useState('');
  const [filters, setFilters] = useState({from:'',to:'',type:'',actor:'',method:'',reference:''});
  const filteredReturns = (data.returns || []).filter((item:any) => {
    const day = serviceDay(item.created_at);
    return (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to)
      && (!filters.type || item.source_type === filters.type) && (!filters.method || Boolean(recordedRefund(item)?.[filters.method as typeof refundMethods[number]]))
      && String(item.actor_name || '').toLowerCase().includes(filters.actor.trim().toLowerCase())
      && [item.id,item.source_number].some(value=>String(value).toLowerCase().includes(filters.reference.trim().toLowerCase()));
  });
  const normalized = query.trim().toLowerCase();
  const repairs = (data.serviceOrders || []).filter((order: any) => `${order.order_number} ${order.customer_name} ${order.customer_phone} ${order.device_brand} ${order.device_model}`.toLowerCase().includes(normalized));
  const sales = (data.sales || []).filter((item: any) => item.status !== 'voided' && (!saleDate || serviceDay(item.createdAt) === saleDate) && `${item.number} ${(item.items || []).map((line: any) => [line.name,line.barcode,line.sku].filter(Boolean).join(' ')).join(' ')}`.toLowerCase().includes(normalized));
  const previousAmount = saleContext?.refunded || 0;
  const priorQuantity = (id: string | number) => saleContext?.quantities[String(id)] || 0;
  const returnedUnits = new Set(saleContext?.unitIds || []);
  const selectedItems = (sale ? (sale.items || []).map(item => ({ ...item, qty: Math.max(0, Math.min(Math.max(0,Number(item.qty || 0)-priorQuantity(item.id)), Number(item.units?.length ? returnUnits[String(item.id)]?.length || 0 : quantities[String(item.id)] || 0))) })).filter((item: any) => item.qty > 0) : []);
  const selectRepair = (order: any) => { contextRequest.current?.abort(); setRepair(order); setSale(null); setFormError(''); setReason(''); setMethodReason(''); setAmount(String(Math.max(0, Number(order.paid_total) - Number(order.returned_total)))); setMethod('Efectivo'); setSplit({}); };
  const selectSale = async (item: ReturnSale) => {
    contextRequest.current?.abort();
    const controller = new AbortController();
    contextRequest.current = controller;
    setSale(item); setRepair(null); setFormError(''); setReason(''); setMethodReason('');
    setMethod('Efectivo'); setSplit({}); setDestinations({}); setQuantities({}); setReturnUnits({}); setAmount('');
    setSaleContext(null); setContextStatus('');
    try {
      const query = new URLSearchParams({ resource:'sale-return-context', number:item.number });
      const response = await fetch('/api/auth?' + query, { cache:'no-store', signal:controller.signal });
      if (!response.ok) throw Error('No se pudo consultar el saldo de la venta.');
      const context = await response.json() as SaleReturnContext;
      if (!controller.signal.aborted) setSaleContext(context);
    } catch {
      if (!controller.signal.aborted) setContextStatus('No se pudo consultar el saldo de la venta.');
    }
  };
  const breakdown = method === 'Mixto' ? Object.fromEntries(refundMethods.map(key=>[key,Number(split[key] || 0)])) : undefined;
  const refundTotal = sale ? selectedItems.reduce((sum:number,item:any)=>sum+Number(item.price)*Number(item.qty),0) : Number(amount);
  const validSplit = !breakdown || (Object.values(breakdown).filter(value=>value>0).length>=2 && Object.values(breakdown).reduce((sum,value)=>sum+value,0)===refundTotal);
  const save = async (payload: any, after: (result: any) => void) => { if (inFlight.current || !canRegister) return; const key=JSON.stringify(payload); if(request.current?.key!==key)request.current={key,id:crypto.randomUUID()}; inFlight.current=true; setBusy(true); setFormError(''); try { const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({...payload,requestId:request.current.id}) }); const result = await response.json().catch(() => ({})); if (!response.ok) throw new Error(result.error || `No se pudo guardar la devolución (código ${response.status}).`); after(result); request.current=null; onCashShift(result.cashShift || null); await load(); onNotice(payload.action === 'compensate-return' ? 'Compensación registrada. El original sigue disponible en el historial.' : 'Devolución registrada. Revisa e imprime las dos copias del comprobante.'); } catch (error: any) { const message = error.message || 'No se pudo registrar la devolución.'; setFormError(message); onNotice(message); } finally { inFlight.current=false; setBusy(false); } };
  const submitRepair = () => repair && save({ action: 'create-service-refund', orderId: repair.id, amount: Number(amount), paymentMethod: method, paymentBreakdown: breakdown, reason, methodReason }, result => { setReceipt({ ...result.record, customer: repair.customer_name, phone: repair.customer_phone, device: `${repair.device_brand || ''} ${repair.device_model || ''}`.trim(), received: Number(repair.paid_total), previousReturns: Number(repair.returned_total), status: repair.status, items: [] }); setRepair(null); });
  const submitSale = () => sale && saleContext && save({ action: 'create-sale-return', saleNumber: sale.number, items: selectedItems.map((item: any) => ({ id: item.id, qty: item.qty, destination: destinations[String(item.id)] || 'available', unitIds: returnUnits[String(item.id)] || [] })), amount: selectedItems.reduce((sum,item)=>sum+Number(item.price)*Number(item.qty),0), paymentMethod: method, paymentBreakdown: breakdown, reason, methodReason }, result => { setReceipt({ ...result.record }); onBusinessState?.(result.businessState); setSale(null); });
  const form = (action: () => void, extra: any) => <aside className="returns-form"><h3>Registrar devolución</h3><p>Al guardar se registrará el reintegro y podrás imprimir las dos copias del comprobante.</p>{extra}<label>Valor a devolver<input type="number" min="1" readOnly={!!sale} value={sale ? selectedItems.reduce((sum,item)=>sum+Number(item.price)*Number(item.qty),0) : amount} onChange={event => setAmount(event.target.value)} placeholder="0" /></label><label>Medio de devolución<select value={method} onChange={event => setMethod(event.target.value)}><option>Efectivo</option><option>Tarjeta</option><option>Transferencia</option><option>Mixto</option></select></label>{method === 'Mixto' && <div className="returns-history-filters">{refundMethods.map(key=><label key={key}>{key}<input type="number" min="0" step="1" value={split[key] || ''} onChange={event=>setSplit(old=>({...old,[key]:event.target.value}))}/></label>)}{!validSplit && <p>Distribuye el importe completo entre al menos dos medios.</p>}</div>}{method !== 'Efectivo' && <p>Registro administrativo. Realiza la transferencia o reversión bancaria por separado.</p>}{isOwner && <label>Justificación si cambia el medio original<input value={methodReason} maxLength={500} onChange={event=>setMethodReason(event.target.value)}/></label>}<label>Motivo de la devolución<textarea value={reason} onChange={event => setReason(event.target.value)} placeholder="Ej. Equipo sin reparación, producto defectuoso…" /></label>{formError && <p className="returns-form-error" role="alert">{formError}</p>}<Button disabled={!canRegister || busy || !validSplit || !(sale ? selectedItems.some(item=>Number(item.price)>0) : Number(amount)) || !reason.trim()} onClick={action}><RotateCcw />{busy ? 'Guardando…' : 'Guardar devolución y abrir recibos'}</Button></aside>;
  const historyControls = <div className="returns-history-toolbar">
    <div className="returns-history-filters">
      <label>Desde<input type="date" value={filters.from} onChange={event=>setFilters({...filters,from:event.target.value})}/></label>
      <label>Hasta<input type="date" value={filters.to} onChange={event=>setFilters({...filters,to:event.target.value})}/></label>
      <label>Tipo<select value={filters.type} onChange={event=>setFilters({...filters,type:event.target.value})}><option value="">Todos</option><option value="sale">Mercancía</option><option value="service_order">Reparación</option></select></label>
      <label>Medio<select value={filters.method} onChange={event=>setFilters({...filters,method:event.target.value})}><option value="">Todos</option><option>Efectivo</option><option>Tarjeta</option><option>Transferencia</option></select></label>
      <label>Responsable<input value={filters.actor} onChange={event=>setFilters({...filters,actor:event.target.value})}/></label>
      <label>Referencia<input value={filters.reference} onChange={event=>setFilters({...filters,reference:event.target.value})}/></label>
    </div>
    <div className="returns-history-totals">
      <span>{filteredReturns.length} operaciones</span>
      <span>Total devuelto {money.format(filteredReturns.reduce((sum:number,item:any)=>sum+(item.compensates_id ? -1 : 1)*Number(item.amount),0))}</span>
      <span>Efectivo {money.format(filteredReturns.reduce((sum:number,item:any)=>sum+(item.compensates_id ? -1 : 1)*(recordedRefund(item)?.Efectivo || 0),0))}</span>
    </div>
  </div>;
  return <section className="returns-view"><header className="returns-heading"><div><span><Undo2 /> CONTROL OPERATIVO</span><h2>Devoluciones y ajustes</h2><p>Registra devoluciones sin borrar la historia: se conserva el pago original, se descuenta de caja cuando aplica y se imprimen dos comprobantes.</p></div></header><div className="returns-tabs"><button className={tab === 'repair' ? 'active' : ''} onClick={() => setTab('repair')}><Smartphone /> Reparaciones</button><button className={tab === 'sale' ? 'active' : ''} onClick={() => setTab('sale')}><PackageCheck /> Mercancía</button><button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}><RotateCcw /> Historial</button></div>{tab !== 'history' && <label className="returns-search"><Search /><input value={query} onChange={event => setQuery(event.target.value)} placeholder={tab === 'repair' ? 'Busca por orden, cliente, teléfono o equipo' : 'Busca por número de venta o producto'} /></label>}{tab === 'repair' && <div className="returns-layout"><div className="returns-list">{repairs.map((order: any) => <button key={order.id} className={repair?.id === order.id ? 'selected' : ''} onClick={() => selectRepair(order)}><div><b>Orden {order.order_number} · {order.device_brand} {order.device_model}</b><small>{order.customer_name} · {order.customer_phone} · {order.status}</small></div><strong>{money.format(Math.max(0, Number(order.paid_total) - Number(order.returned_total)))}</strong></button>)}{!repairs.length && <p className="returns-empty">No hay reparaciones con pagos disponibles para devolver.</p>}</div>{repair ? form(submitRepair, <><div className="returns-selected"><b>Orden {repair.order_number}</b><span>Recibido: {money.format(Number(repair.paid_total))} · Devuelto antes: {money.format(Number(repair.returned_total))}</span><strong>Máximo por devolver: {money.format(Math.max(0, Number(repair.paid_total) - Number(repair.returned_total)))}</strong></div></>) : <div className="returns-placeholder"><AlertTriangle /><b>Selecciona una reparación</b><p>El reintegro conserva el estado y los pagos originales de la orden.</p></div>}</div>}{tab === 'sale' && <label className="returns-sale-date">Fecha de venta<input type="date" value={saleDate} onChange={event=>setSaleDate(event.target.value)}/></label>}{tab === 'sale' && <div className="returns-layout"><div className="returns-list">{sales.map((item: any) => <button key={item.number} className={sale?.number === item.number ? 'selected' : ''} onClick={() => selectSale(item)}><div><b>Venta {item.number}</b><small>{dateTime(item.createdAt)} · {(item.items || []).map((line: any) => line.name).join(', ')}</small></div><strong>{money.format(Number(item.total || 0))}</strong></button>)}{!sales.length && <p className="returns-empty">No hay ventas que coincidan.</p>}</div>{sale && !saleContext ? <aside className="returns-form">{contextStatus ? <><p role="alert">{contextStatus}</p><Button variant="outline" onClick={()=>void selectSale(sale)}>Reintentar</Button></> : <p role="status">Consultando saldo y unidades disponibles…</p>}</aside> : sale ? form(submitSale, <><div className="returns-selected"><b>Venta {sale.number}</b><span>{dateTime(sale.createdAt)} · Total original: {money.format(Number(sale.total || 0))}</span><span>Devuelto: {money.format(previousAmount)} · Disponible: {money.format(Math.max(0,Number(sale.total || 0)-previousAmount))}</span></div><div className="returns-items">{(sale.items || []).map((item: any) => <label key={item.id}><span><b>{item.name}</b><small>{money.format(Number(item.price || 0))} c/u · Vendidos: {item.qty} · Devueltos: {priorQuantity(item.id)} · Disponibles: {Math.max(0,Number(item.qty)-priorQuantity(item.id))}</small></span>{item.units?.length ? <select multiple aria-label={"Unidades de " + item.name} value={returnUnits[String(item.id)] || []} onChange={event => setReturnUnits(old => ({ ...old, [String(item.id)]: Array.from(event.target.selectedOptions, option => option.value) }))}>{item.units.filter((unit: { id: string | number }) => !returnedUnits.has(String(unit.id))).map((unit: { id: string | number; identifier: string }) => <option key={String(unit.id)} value={String(unit.id)}>{unit.identifier}</option>)}</select> : <input type="number" min="0" max={Math.max(0,Number(item.qty)-priorQuantity(item.id))} value={quantities[String(item.id)] || ''} onChange={event => setQuantities(old => ({ ...old, [String(item.id)]: Math.max(0, Number(event.target.value)) }))} placeholder="0" />}</label>)}</div>{selectedItems.length > 0 && <div className="returns-items">{selectedItems.map(item => <label key={item.id}>Destino de {item.name}<select value={destinations[String(item.id)] || 'available'} onChange={event=>setDestinations(old=>({...old,[String(item.id)]:event.target.value}))}><option value="available">Disponible para venta</option><option value="defective">Defectuoso o no apto</option><option value="no_return">Sin retorno físico</option></select></label>)}</div>}</>) : <div className="returns-placeholder"><PackageCheck /><b>Selecciona una venta</b><p>Elige productos y cantidades antes de registrar el reintegro.</p></div>}</div>}{tab === 'history' && <div className="returns-history">{historyControls}{filteredReturns.map((item: any) => <button key={item.id} className="returns-history-row" onClick={() => setDetail(item)}><div><b>{item.compensates_id ? 'Compensación #' + item.id + ' de devolución #' + item.compensates_id : item.return_type === 'service_refund' ? 'Devolución de reparación' : 'Devolución de mercancía'} · {item.source_number}</b><small>{dateTime(item.created_at)} · {item.actor_name} · {item.payment_method}</small><span>{item.reason}</span></div><strong>{money.format(Number(item.amount))}</strong></button>)}{!filteredReturns.length && <p className="returns-empty">No hay devoluciones que coincidan con los filtros.</p>}</div>}{receipt && <div className="returns-receipt-backdrop"><section className="returns-receipt-modal"><div className="returns-receipt-intro"><div><b>Vista previa del comprobante</b><span>Al imprimir se generan dos recibos separados: primero el del cliente y después el del negocio.</span></div></div><div className="returns-receipt-sheet"><ReceiptCopy receipt={receipt} settings={receiptSettings} copy="" /><div className="returns-print-second"><ReceiptCopy receipt={receipt} settings={receiptSettings} copy="COPIA DEL NEGOCIO" /></div></div><div className="returns-receipt-actions"><Button variant="outline" onClick={() => setReceipt(null)}>Cerrar</Button><Button onClick={() => window.print()}><Printer /> Imprimir 2 recibos</Button></div></section></div>}{detail && <ReturnDetail item={detail} onClose={() => setDetail(null)} onPrint={() => {setReceipt(detail);setDetail(null);}} onCompensate={isOwner && !detail.compensates_id && !detail.compensated ? () => {setFormError('');setCorrection({item:detail,reason:'',confirmed:false});setDetail(null);} : undefined} />}{correction && <div className="returns-receipt-backdrop"><section className="returns-detail-modal returns-compensation" role="dialog" aria-modal="true" aria-label="Compensar devolución">
    <h3>Compensar devolución #{correction.item.id}</h3>
    <p>{refundMethodLabel(correction.item)} · Se conservará el registro original.</p>
    <label>Motivo<textarea maxLength={500} value={correction.reason} onChange={event=>setCorrection({...correction,reason:event.target.value})}/></label>
    <label className="returns-check"><input type="checkbox" checked={correction.confirmed} onChange={event=>setCorrection({...correction,confirmed:event.target.checked})}/>Ya corregí el reembolso por los medios indicados.</label>
    {formError && <p role="alert">{formError}</p>}
    <div className="returns-receipt-actions"><Button variant="outline" disabled={busy} onClick={()=>{setCorrection(null);setFormError('');}}>Cancelar</Button>
    <Button disabled={busy || !correction.confirmed || correction.reason.trim().length<10} onClick={()=>void save({action:'compensate-return',returnId:correction.item.id,confirmed:correction.confirmed,reason:correction.reason},()=>{setCorrection(null);})}>Registrar compensación</Button></div>
  </section></div>}</section>;
}
