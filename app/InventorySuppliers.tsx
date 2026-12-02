"use client";

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

type Supplier = { id: number; name: string; contact: string; archived: boolean };
type Receipt = {id: number; reference: string; notes: string; actor_name: string; created_at: string};
const emptySupplier = { id:0,name:'',contact:'',archived:false };

export function InventorySuppliers({ onClose }: { onClose: () => void }) {
  const [suppliers,setSuppliers] = useState<Supplier[]>([]);
  const [receipts,setReceipts] = useState<Receipt[]>([]);
  const [query,setQuery] = useState('');
  const [selected,setSelected] = useState('');
  const [form,setForm] = useState<Supplier>(emptySupplier);
  const [error,setError] = useState('');
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [revision,setRevision] = useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);
    setError("");
    fetch('/api/auth?resource=inventory-suppliers&supplier='+encodeURIComponent(selected),{signal:controller.signal}).then(async response=>{
      const result=await response.json() as {suppliers:Supplier[];receipts:Receipt[];error?:string};
      if(!response.ok) throw new Error(result.error);
      setSuppliers(result.suppliers); setReceipts(result.receipts);
    }).catch(reason=>{if(!controller.signal.aborted)setError(reason.message)}).finally(()=>{if(!controller.signal.aborted)setLoading(false)});
    return ()=>controller.abort();
  },[selected,revision]);
  const term = query.trim().toLocaleLowerCase("es");
  const visibleSuppliers = suppliers.filter(item => [item.name, item.contact].join(" ").toLocaleLowerCase("es").includes(term));
  return <div className="inventory-modal-backdrop"><section className="inventory-modal inventory-reception" role="dialog" aria-modal="true" aria-label="Proveedores">
    <div className="inventory-modal-heading"><h3>Proveedores</h3><Button variant="outline" onClick={onClose}>Cerrar</Button></div>
    <form onSubmit={async event=>{
      event.preventDefault(); if(busy)return; setBusy(true);setError('');
      try{
        const response=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'save-inventory-supplier',...form})});
        const result=await response.json() as {error?:string};
        if(!response.ok)throw new Error(result.error);
        setForm(emptySupplier);setRevision(value=>value+1);
      }catch(reason){setError(reason instanceof Error?reason.message:'No se pudo guardar.')}finally{setBusy(false);}
    }}>
      <fieldset disabled={busy}>
        <label>Nombre del proveedor<input required maxLength={150} value={form.name} onChange={event=>setForm({...form,name:event.target.value})}/></label>
        <label>Contacto opcional<input maxLength={200} value={form.contact} onChange={event=>setForm({...form,contact:event.target.value})}/></label>
        {Boolean(form.id)&&<label><input type="checkbox" checked={form.archived} onChange={event=>setForm({...form,archived:event.target.checked})}/> Archivar proveedor</label>}
        <div className="inventory-reception-actions"><Button type="submit">Guardar proveedor</Button>{Boolean(form.id)&&<Button type="button" variant="outline" onClick={()=>setForm(emptySupplier)}>Nuevo proveedor</Button>}</div>
      </fieldset>
    </form>
    {error&&<p role="alert">{error}</p>}
    <label>Buscar proveedor<input value={query} onChange={event=>setQuery(event.target.value)} /></label>
    {loading && <p role="status">Cargando proveedores…</p>}
    {!loading && !error && !visibleSuppliers.length && <div className="inventory-dialog-empty" role="status">
      <strong>{query.trim() ? "No se encontraron proveedores" : "Aún no hay proveedores registrados"}</strong>
      <p>{query.trim() ? "Prueba con otro nombre o dato de contacto." : "Agrega un proveedor para asociarlo a las próximas entradas de mercancía."}</p>
    </div>}
    {visibleSuppliers.map(item=><article className="inventory-reception-line" key={item.id}><b>{item.name}{item.archived?' · Archivado':''}</b>{item.contact&&<span>{item.contact}</span>}<div className="inventory-reception-matches"><Button variant="outline" onClick={()=>setForm(item)}>Editar</Button><Button variant="outline" onClick={()=>setSelected(item.name)}>Ver recepciones</Button></div></article>)}
    {selected && !loading && !error && <section><h4>Recepciones de {selected}</h4>{receipts.length?receipts.map(item=><p key={item.id}>{item.reference||'Sin referencia'} · {item.actor_name} · {new Date(item.created_at).toLocaleString('es-CO')}</p>):<p>Sin recepciones registradas.</p>}</section>}
  </section></div>;
}
