"use client";

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

type Product = { id: number; name: string; barcode?: string; sku?: string; stock: number; archivedAt?: string; usage?: string };
type Movement = { id: number; source_id?: number; product_name: string; quantity: number; reason: string };

export function ServiceInventoryParts({ order, products, onSaved, onClose }: { order: { id: number; status: string; stock_movements?: Movement[]; partsCost?: number }; products: Product[]; onSaved: (state: unknown, movements: Movement[], partsCost: number) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [product, setProduct] = useState<Product | null>(null);
  const [movements, setMovements] = useState(order.stock_movements || []);
  const [returning, setReturning] = useState<Movement | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const closed = ['Entregado', 'Cancelado', 'Sin reparación'].includes(order.status);
  const term = query.trim().toLocaleLowerCase('es');
  const matches = term ? products.filter(item => !item.archivedAt && item.usage !== "sale" && [item.name, item.barcode, item.sku].some(value => value?.toLocaleLowerCase('es').includes(term))) : [];
  const remaining = (source: Movement) => Number(source.quantity) - movements.filter(item => Number(item.source_id) === Number(source.id)).reduce((total, item) => total + Number(item.quantity), 0);
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current || (!returning && (!product || closed))) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    const payload = { orderId: Number(order.id), productId: product?.id, movementId: returning?.id, quantity, reason, returnedPhysically: confirmed };
    const key = JSON.stringify(payload);
    try {
      if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
      const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'service-inventory-part', requestId: attempt.current.id, ...payload }) });
      const result = await response.json() as { error?: string; businessState?: unknown; movements?: Movement[]; partsCost?: number };
      if (!response.ok || !result.movements) throw new Error(result.error || 'No fue posible registrar el movimiento.');
      onSaved(result.businessState, result.movements, Number(result.partsCost ?? 0));
      setMovements(result.movements);
      attempt.current = null;
      setReturning(null);
      setProduct(null);
      setConfirmed(false);
      setReason('');
      setQuery('');
      setQuantity('1');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No fue posible registrar el movimiento.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return <div className="inventory-modal-backdrop service-stock-parts-backdrop">
    <form className="inventory-modal inventory-reception" role="dialog" aria-modal="true" aria-labelledby="service-stock-title" onSubmit={save}>
      <div className="inventory-modal-heading"><div><h3 id="service-stock-title">Repuestos de inventario</h3><p>Registra consumos y retornos físicos vinculados a esta orden.</p></div><button type="button" aria-label="Cerrar" disabled={busy} onClick={onClose}>×</button></div>
      <fieldset disabled={busy}>
        {movements.map(item => <div className="inventory-reception-line" key={item.id}>
          <b>{item.product_name} × {item.quantity} · {item.source_id ? 'Retorno físico' : 'Consumo'}</b>
          {item.reason && <span>{item.reason}</span>}
          {!item.source_id && remaining(item) > 0 && <Button variant="outline" type="button" onClick={() => { setReturning(item); setQuantity('1'); setConfirmed(false); setReason(''); }}>Registrar retorno físico</Button>}
        </div>)}
        {!closed && !returning && <><label>Buscar o escanear repuesto<input value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          const exact = matches.filter(item => [item.barcode, item.sku].some(value => value?.toLocaleLowerCase('es') === term));
          if (exact.length === 1) { setProduct(exact[0]); setQuery(''); }
        }} /></label>
        {matches.slice(0, 10).map(item => <Button key={item.id} variant="outline" type="button" onClick={() => { setProduct(item); setQuery(''); }}>{item.name} · {item.stock} disponibles</Button>)}</>}
        {(returning || (!closed && product)) && <>
          <b>{returning ? 'Retorno de ' + returning.product_name : product?.name}</b>
          <label>Cantidad<input type="number" required min="1" max={returning ? remaining(returning) : products.find(item => item.id === product?.id)?.stock} value={quantity} onChange={event => setQuantity(event.target.value)} /></label>
          {returning && <label><input type="checkbox" checked={confirmed} required onChange={event => setConfirmed(event.target.checked)} /> El repuesto regresó físicamente al inventario</label>}
          <label>Motivo<input value={reason} required={Boolean(returning)} maxLength={500} onChange={event => setReason(event.target.value)} /></label>
          <Button type="submit">{returning ? 'Confirmar retorno' : 'Registrar consumo'}</Button>
          {returning && <Button variant="outline" type="button" onClick={() => { setReturning(null); setConfirmed(false); setReason(''); }}>Cancelar retorno</Button>}
        </>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  </div>;
}
