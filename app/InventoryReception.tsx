"use client";

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';

type Item = { id: string; quantity: string; cost: string; identifiers: string };
type Product = { id: number; name: string; barcode?: string; sku?: string; stock: number; serialized?: 'imei' | 'serial' };
const money = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });

export function InventoryReception({ products, onSaved, onClose }: { products: Product[]; onSaved: (state: any) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [supplierNames,setSupplierNames] = useState<string[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/auth?resource=inventory-suppliers', { signal:controller.signal }).then(async response => {
      if (!response.ok) return;
      const data = await response.json() as {suppliers: {name:string;archived:boolean}[]};
      setSupplierNames(data.suppliers.filter(item=>!item.archived).map(item=>item.name));
    }).catch(() => {});
    return () => controller.abort();
  }, []);
  const [supplier, setSupplier] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const attempt = useRef<{ body: string; id: string } | null>(null);
  const term = query.trim().toLocaleLowerCase('es');
  const matches = term ? products.filter(product => [product.name, product.sku, product.barcode].some(value => value?.toLocaleLowerCase('es').includes(term))) : [];
  const receiptTotal = items.reduce((sum,item)=>sum+Number(item.quantity)*Number(item.cost),0);
  const add = (product: Product) => {
    const id = String(product.id);
    setItems(current => current.some(item => item.id === id) ? current : [...current, { id, quantity: '1', cost: '', identifiers: '' }]);
    setQuery('');
  };
  const update = (id: string, field: 'quantity' | 'cost' | 'identifiers', value: string) => setItems(current => current.map(row => row.id === id ? { ...row, [field]: value } : row));
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current || !items.length) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    const payload = { items: items.map(({ identifiers, ...item }) => ({ ...item, units: identifiers.split(/\r?\n/).map(value => value.trim()).filter(Boolean) })), supplier, reference, notes };
    const body = JSON.stringify(payload);
    if (attempt.current?.body !== body) attempt.current = { body, id: crypto.randomUUID() };
    try {
      const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'receive-inventory', requestId: attempt.current.id, ...payload }) });
      const result = await response.json() as { error?: string; businessState?: unknown };
      if (!response.ok || !result.businessState) throw new Error(result.error || 'No se pudo registrar la recepción.');
      onSaved(result.businessState);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo registrar la recepción.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return <div className="inventory-modal-backdrop">
    <form className="inventory-modal inventory-reception" role="dialog" aria-modal="true" aria-labelledby="reception-title" onSubmit={submit}>
      <div className="inventory-modal-heading"><div><h3 id="reception-title">Entrada rápida de mercancía</h3><p>Busca o escanea productos existentes para registrar una recepción.</p></div><button type="button" aria-label="Cerrar" disabled={busy} onClick={onClose}>×</button></div>
      <fieldset disabled={busy}>
        <label>Producto o código de barras<input autoFocus value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          const exact = matches.filter(product => [product.barcode, product.sku === 'SIN-CÓDIGO' ? '' : product.sku].some(code => code?.toLocaleLowerCase('es') === term));
          if (exact.length === 1) add(exact[0]);
        }} /></label>
        {term && <div className="inventory-reception-matches">{matches.length ? matches.slice(0, 10).map(product => <Button type="button" key={product.id} variant="outline" onClick={() => add(product)}>{product.name} · {product.stock} disponibles</Button>) : <p>No se encontraron productos.</p>}</div>}
        {items.map(item => {
          const product = products.find(value => String(value.id) === item.id);
          return <section className="inventory-reception-line inventory-reception-item" key={item.id}>
            <h4>{product?.name ?? 'Producto'}</h4>
            <p>Existencia {product?.stock ?? '—'} · Después de recibir {product ? product.stock + Number(item.quantity) : '—'}</p>
            <label>Cantidad<input required type="number" min="1" max="1000000" step="1" value={item.quantity} onChange={event => update(item.id, 'quantity', event.target.value)} /></label>
            <label>Costo unitario<input required inputMode="numeric" value={item.cost ? money.format(Number(item.cost)) : ''} onChange={event => update(item.id, 'cost', event.target.value.replace(/\D/g, '').slice(0, 10))} /></label>
            {product?.serialized && <label>{product.serialized === "imei" ? "IMEI por unidad (segundo IMEI opcional separado por /)" : "Número de serie por unidad"}<textarea required value={item.identifiers} onChange={event => update(item.id, "identifiers", event.target.value)} placeholder="Una unidad por línea" /></label>}
            <Button type="button" variant="outline" onClick={() => setItems(current => current.filter(row => row.id !== item.id))}>Quitar de la recepción</Button>
          </section>;
        })}
        <label>Proveedor (opcional)<input list="inventory-reception-suppliers" maxLength={150} value={supplier} onChange={event => setSupplier(event.target.value)} /></label>
        <datalist id="inventory-reception-suppliers">{supplierNames.map(name=><option key={name} value={name}/>)}</datalist>
        <label>Referencia de compra (opcional)<input maxLength={150} value={reference} onChange={event => setReference(event.target.value)} /></label>
        <label>Observaciones (opcional)<input maxLength={500} value={notes} onChange={event => setNotes(event.target.value)} /></label>
      </fieldset>
      {items.length > 0 && <p className="inventory-reception-total"><span>Costo total de la recepción</span><strong>{money.format(receiptTotal)}</strong></p>}
      {error && <p role="alert">{error}</p>}
      <div className="inventory-reception-actions"><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button><Button type="submit" disabled={busy || !items.length}>{busy ? 'Registrando…' : 'Registrar recepción'}</Button></div>
    </form>
  </div>;
}
