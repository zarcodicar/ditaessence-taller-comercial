'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { type CategoryDirectory, type CategoryEntry, key } from './category-preferences';

const iconOptions = {'':'Sin icono',box:'📦 Caja',tag:'🏷 Etiqueta',shirt:'👕 Ropa',wrench:'🔧 Herramienta',smartphone:'📱 Tecnología','shopping-basket':'🛒 Compras',leaf:'🌿 Frescos',dog:'🐾 Mascotas','book-open':'📚 Papelería'};
const colors = {'':'Sin color',slate:'Gris',blue:'Azul',lime:'Verde',violet:'Violeta',amber:'Ámbar',rose:'Rosa'};
const empty = {name:'',icon:'',color:'',order:1,quick:false,archived:false};

export function CategoryManager({ products, close, submit, onCreated }: {products:any[];close:()=>void;submit:(input:any)=>Promise<CategoryDirectory>;onCreated?:(name:string)=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  const [directory,setDirectory]=useState<CategoryDirectory>({showQuick:true,categories:[]});
  const [search,setSearch]=useState('');
  const [draft,setDraft]=useState<CategoryEntry>(empty);
  const [original,setOriginal]=useState('');
  const [target,setTarget]=useState('');
  const [reassigning,setReassigning]=useState(false);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(true);
  useEffect(()=>{
    ref.current?.showModal();
    void submit({operation:'read'}).then(setDirectory).catch(e=>setError(e.message)).finally(()=>setBusy(false));
  },[]);
  const save=async (input:any)=>{
    setReassigning(false);setBusy(true);setError('');
    try {
      const next=await submit(input);
      setDirectory(next);
      if(input.operation==='create' && onCreated) onCreated(next.categories.find(entry=>key(entry.name)===key(input.name))?.name || input.name.trim());
      if (input.operation==='create'||input.operation==='edit'||input.operation==='reassign') {
        setOriginal('');setTarget('');setDraft({...empty,order:next.categories.length+1});
      }
    } catch(e) {setError(e instanceof Error?e.message:'No fue posible guardar la categoría.');}
    finally {setBusy(false);}
  };
  const matches=directory.categories.filter(entry=>key(entry.name).includes(key(search)));
  return <dialog ref={ref} className="category-admin" aria-labelledby="category-admin-title" onCancel={event=>{event.preventDefault();close();}}>
    <header><div><h2 id="category-admin-title">Gestionar categorías</h2><p>Organiza los productos y los accesos rápidos del punto de venta.</p></div><Button variant="outline" onClick={close}>Cerrar</Button></header>
    <div className="category-admin-body">
      <label className="category-admin-switch">Mostrar accesos rápidos en el punto de venta <Switch checked={directory.showQuick} disabled={busy} onCheckedChange={showQuick=>void save({operation:'settings',showQuick})}/></label>
      <label>Buscar categorías<input value={search} onChange={event=>setSearch(event.target.value)} placeholder="Nombre de la categoría"/></label>
      <ul className="category-admin-list">
        {matches.map(entry=>{
          const count=products.filter(product=>key(product.category)===key(entry.name)).length;
          return <li key={entry.name}><span><b>{entry.name}</b><small>{count} {count===1?'producto':'productos'} · {entry.archived?'Archivada':entry.quick?'Acceso rápido':'Activa'}</small></span><Button variant="outline" disabled={busy} onClick={()=>{setDraft(entry);setOriginal(entry.name);setTarget('');setReassigning(false);}}>Editar</Button><Button variant="outline" disabled={busy} onClick={()=>void save({operation:entry.archived?'activate':'archive',category:entry.name})}>{entry.archived?'Reactivar':'Archivar'}</Button></li>;
        })}
      </ul>
      {!matches.length && <p>{busy?'Cargando categorías…': search?'No hay coincidencias.':'Crea la primera categoría del negocio.'}</p>}
      <form onSubmit={event=>{event.preventDefault();void save({...draft,category:original,operation:original?'edit':'create'});}}>
        <h3>{original?'Editar categoría':'Nueva categoría'}</h3>
        <div className="category-admin-fields">
          <label>Nombre<input value={draft.name} maxLength={80} required onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
          <label>Orden<input type="number" min={1} max={99999} value={draft.order} required onChange={e=>setDraft({...draft,order:Number(e.target.value)})}/></label>
          <label>Icono<select value={draft.icon} onChange={e=>setDraft({...draft,icon:e.target.value})}>{Object.entries(iconOptions).map(([value,name])=><option key={value} value={value}>{name}</option>)}</select></label>
          <label>Color<select value={draft.color} onChange={e=>setDraft({...draft,color:e.target.value})}>{Object.entries(colors).map(([value,name])=><option key={value} value={value}>{name}</option>)}</select></label>
        </div>
        <label className="category-admin-switch">Incluir en accesos rápidos <Switch checked={draft.quick} onCheckedChange={quick=>setDraft({...draft,quick})}/></label>
        <Button className="inventory-primary" type="submit" disabled={busy}>Guardar categoría</Button>
        {original && <Button variant="outline" type="button" onClick={()=>{setOriginal('');setDraft({...empty,order:directory.categories.length+1});}}>Nueva categoría</Button>}
      </form>
      {original && <section className="category-admin-reassign">
        <label>Reasignar todos los productos a<select value={target} onChange={event=>{setTarget(event.target.value);setReassigning(false);}}>
          <option value="">Selecciona una categoría</option>{directory.categories.filter(entry=>!entry.archived && key(entry.name)!==key(original)).map(entry=><option key={entry.name}>{entry.name}</option>)}
        </select></label>
        {reassigning ? <div role="status"><p>Todos los productos de {original} pasarán a {target}.</p>
          <Button variant="outline" type="button" disabled={busy} onClick={()=>setReassigning(false)}>Cancelar</Button>
          <Button className="inventory-primary" type="button" disabled={!target || busy} onClick={()=>void save({operation:'reassign',category:original,target})}>Confirmar reasignación</Button>
        </div> : <Button variant="outline" type="button" disabled={!target || busy} onClick={()=>setReassigning(true)}>Reasignar productos</Button>}
      </section>}
      {error && <p className="workflow-error" role="alert">{error}</p>}
    </div>
  </dialog>;
}

export const categoryIcon = (icon:string) => (iconOptions as Record<string,string>)[icon]?.split(" ")[0] || "";
