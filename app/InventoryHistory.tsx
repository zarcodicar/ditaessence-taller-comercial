"use client";

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

type Movement = { id: string; product_name: string; kind: string; before_stock: number; after_stock: number; reason: string; actor_name: string; created_at: string };

export function InventoryHistory({ productId, showUnits = false, onClose }: { productId: string; showUnits?: boolean; onClose: () => void }) {
  const [units, setUnits] = useState<{ id: string; identifier: string; secondary_identifier?: string; status: string; supplier?: string; received_at: string; sale_number?: string }[]>([]);
  const [rows, setRows] = useState<Movement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/auth?resource=' + (showUnits ? 'inventory-units' : 'inventory-movements') + '&productId=' + encodeURIComponent(productId), { signal: controller.signal }).then(async response => {
      const data = await response.json() as { movements?: Movement[]; units?: typeof units; error?: string };
      if (!response.ok) throw new Error(data.error || 'No fue posible cargar el historial.');
      setRows(data.movements || []);
      setUnits(data.units || []);
    }).catch(reason => { if (!controller.signal.aborted) setError(reason.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [productId, showUnits]);
  return <div className="inventory-modal-backdrop"><section className="inventory-modal inventory-reception" role="dialog" aria-modal="true" aria-labelledby="inventory-history-title">
    <div className="inventory-modal-heading"><div><h3 id="inventory-history-title">{showUnits ? "Unidades identificadas" : "Historial de inventario"}</h3><p>{showUnits ? "Hasta 200 unidades recientes." : "Hasta 200 movimientos registrados."}</p></div><Button type="button" variant="outline" onClick={onClose}>Cerrar</Button></div>
    {loading && <p role="status">Cargando movimientos…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && !(showUnits ? units.length : rows.length) && <p>No hay registros para esta selección.</p>}
    {units.map(unit => <article className="inventory-reception-line" key={unit.id}>
      <strong>{unit.identifier}{unit.secondary_identifier ? " / " + unit.secondary_identifier : ""}</strong>
      <span>{unit.status === "available" ? "Disponible" : unit.status === "sold" ? "Vendida" : "Devuelta fuera de stock"}{unit.sale_number ? " · " + unit.sale_number : ""}</span>
      <small>{new Date(unit.received_at).toLocaleString("es-CO")}{unit.supplier ? " · " + unit.supplier : ""}</small>
    </article>)}
    {rows.map(row => <article className="inventory-reception-line" key={row.id}>
      <strong>{row.product_name} · {row.kind}</strong>
      <span>Existencia {row.before_stock} → {row.after_stock} ({Number(row.after_stock) - Number(row.before_stock)})</span>
      <small>{row.actor_name} · {new Date(row.created_at).toLocaleString('es-CO')}</small>
      {row.reason && <span>{row.reason}</span>}
    </article>)}
  </section></div>;
}
