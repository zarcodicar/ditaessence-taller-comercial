"use client";

import { isTechDemoDocument } from './demo-privacy';
import { TECH_DEMO_STAMP } from './demo-catalog';
import { useRef, useState } from 'react';
import Papa from 'papaparse';
import readExcel from 'read-excel-file';
import JsBarcode from 'jsbarcode';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { importColumns, prepareInventoryImport, type ImportRow } from './inventory-import';

export function InventoryImport({ products, onSaved, onClose }: { products: { barcode?: string; sku?: string; archivedAt?: string }[]; onSaved: (state: unknown) => void; onClose: () => void }) {
  const [rows, setRows] = useState<unknown[][]>([]);
  const [preview, setPreview] = useState<ImportRow[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const requestId = useRef('');
  async function select(file?: File) {
    setRows([]); setPreview([]); setError('');
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > 2_000_000) throw new Error('El archivo debe pesar menos de 2 MB.');
      let table: unknown[][];
      if (/\.xlsx$/i.test(file.name)) table = await readExcel(file);
      else if (/\.csv$/i.test(file.name)) {
        const parsed = Papa.parse<string[]>(await file.text(), { skipEmptyLines: 'greedy' });
        if (parsed.errors.length) throw new Error('El CSV tiene separadores o comillas inválidos.');
        table = parsed.data;
      } else throw new Error('Selecciona un archivo CSV o Excel .xlsx.');
      const items = prepareInventoryImport(table);
      const catalog = new Map<string, Set<object>>();
      for (const product of products) for (const value of [product.barcode,product.sku]) {
        const code = value?.trim().toUpperCase();
        if (!code) continue;
        const found = catalog.get(code) ?? new Set<object>();
        found.add(product); catalog.set(code,found);
      }
      const conflict = items.find(item => {
        const matches = [...(catalog.get(item.code.toUpperCase()) ?? [])] as typeof products;
        return item.action === 'crear' ? matches.length > 0 : matches.length !== 1 || Boolean(matches[0].archivedAt);
      });
      if (conflict) throw new Error('El código ' + conflict.code + ' no admite la acción ' + conflict.action + '.');
      requestId.current = crypto.randomUUID();
      setRows(table); setPreview(items);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No fue posible leer el archivo.');
    } finally { setBusy(false); }
  }
  async function save() {
    if (inFlight.current || !preview.length) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      const response = await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'import-inventory',requestId:requestId.current,rows})});
      const data = await response.json() as {businessState?:unknown;error?:string};
      if (!response.ok || !data.businessState) throw new Error(data.error || 'No pudo importarse el inventario.');
      onSaved(data.businessState); onClose();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'No pudo importarse el inventario.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  function template() {
    const url = URL.createObjectURL(new Blob([importColumns.join(',') + '\r\ncrear,DTCEJEMPLO,Producto ejemplo,,10000,15000,2\r\n'],{type:'text/csv;charset=utf-8'}));
    const link = document.createElement('a'); link.href=url; link.download='plantilla-inventario.csv'; link.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <div className="inventory-modal-backdrop"><section className="inventory-modal inventory-reception" role="dialog" aria-modal="true" aria-label="Importar inventario">
    <div className="inventory-modal-heading"><div><h3>Importar inventario</h3><p>Usa CSV o Excel .xlsx. Conserva los códigos como texto y escribe el costo y el precio en pesos enteros. Las existencias se registran mediante movimientos.</p></div><Button variant="outline" disabled={busy} onClick={onClose}>Cerrar</Button></div>
    <div className="inventory-reception-matches"><Button variant="outline" onClick={template}>Plantilla CSV</Button><a className="inventory-file-link" href="/plantilla-inventario.xlsx" download>Plantilla Excel</a></div>
    <label>Archivo de inventario<input type="file" accept=".csv,.xlsx" disabled={busy} onChange={event => void select(event.target.files?.[0])} /></label>
    {error && <p role="alert">{error}</p>}
    {preview.length > 0 && <section><h4>Vista previa · {preview.length} {preview.length === 1 ? "producto" : "productos"}</h4><p>{preview.filter(item=>item.action==="crear").length} para crear · {preview.filter(item=>item.action==="actualizar").length} para actualizar</p><ul>{preview.slice(0,15).map(item=><li key={item.code}>{item.action === 'crear' ? 'Crear' : 'Actualizar'} · {item.code} · {item.name}</li>)}</ul>{preview.length > 15 && <small>Mostrando los primeros 15 del lote.</small>}</section>}
    <div className="inventory-reception-actions"><Button disabled={busy || !preview.length} onClick={() => void save()}>Confirmar importación</Button></div>
  </section></div>;
}

export function InventoryLabel({ product, onClose }: { product: { name: string; barcode?: string; sku?: string; price?: number }; onClose: () => void }) {
  const code = product.barcode || product.sku || '';
  const [quantity,setQuantity] = useState(1);
  const [width,setWidth] = useState(55);
  const [height,setHeight] = useState(30);
  const [showName,setShowName] = useState(true);
  const [showPrice,setShowPrice] = useState(false);
  const demoLabel = isTechDemoDocument();
  const textHeight = (showName ? 6 : 0) + (showPrice ? 5 : 0) + (demoLabel ? 3 : 0);
  const validSize = Number.isFinite(width) && width >= 25 && width <= 150 && Number.isFinite(height) && height >= 15 && height <= 100 && height - textHeight - 3 >= 8;
  const price = new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(Number(product.price || 0));
  const [error,setError] = useState('');
  let barcode = '';
  try { if (code && code !== 'SIN-CÓDIGO') { const canvas=document.createElement('canvas'); JsBarcode(canvas,code,{format:'CODE128',width:2,height:42,margin:10}); barcode=canvas.toDataURL(); } } catch {}
  function print() {
    if (!barcode || !validSize || !Number.isInteger(quantity) || quantity < 1 || quantity > 100) return;
    const popup=window.open('','_blank','popup,width=700,height=650');
    if (!popup) { setError('El navegador bloqueó la ventana de impresión.'); return; }
    popup.opener=null;
    popup.document.title='Etiquetas de inventario';
    const style=popup.document.createElement('style'); style.textContent='@page{margin:4mm} body{display:flex;flex-wrap:wrap;gap:3mm;font:11px sans-serif;margin:0}article{box-sizing:border-box;width:'+width+'mm;height:'+height+'mm;text-align:center;break-inside:avoid;display:grid;place-content:center;padding:1.5mm}small{font-size:6pt;line-height:1.1;font-weight:700}strong{overflow-wrap:anywhere}img{display:block;max-width:100%;max-height:'+(height-textHeight-3)+'mm;object-fit:contain;margin:auto}'; popup.document.head.append(style);
    const images: Promise<void>[]=[];
    for(let index=0;index<quantity;index++){
      const article=popup.document.createElement('article'); const name=popup.document.createElement('strong');name.textContent=product.name;
      const image=popup.document.createElement('img');images.push(new Promise(resolve=>{image.onload=()=>resolve();image.onerror=()=>resolve()})); image.src=barcode;
      if (demoLabel) { const stamp=popup.document.createElement('small'); stamp.textContent=TECH_DEMO_STAMP; article.append(stamp); }
      if (showName) article.append(name);
      article.append(image);
      if (showPrice) { const value=popup.document.createElement("span"); value.textContent=price; article.append(value); }
      popup.document.body.append(article);
    }
    void Promise.all(images).then(()=>{ if(!popup.closed){popup.focus();popup.print();} });
  }
  return <div className="inventory-modal-backdrop"><section className="inventory-modal inventory-reception" role="dialog" aria-modal="true" aria-label="Etiqueta de producto">
    <div className="inventory-modal-heading"><h3>{product.name}</h3><Button variant="outline" onClick={onClose}>Cerrar</Button></div>
    {barcode ? <div className="inventory-label-preview" style={{ width: validSize ? "min(100%, " + width + "mm)" : undefined, minHeight: validSize ? height + "mm" : undefined }}>{demoLabel && <small className="tech-demo-stamp">{TECH_DEMO_STAMP}</small>}{showName && <strong>{product.name}</strong>}<img src={barcode} alt={code} />{showPrice && <span>{price}</span>}</div> : <p>Guarda un código compatible con Code 128 para imprimir la etiqueta.</p>}
    <div className="inventory-history-filters">
    <label>Ancho (mm)<input type="number" min="25" max="150" value={width} onChange={event=>setWidth(Number(event.target.value))}/></label>
    <label>Alto (mm)<input type="number" min="15" max="100" value={height} onChange={event=>setHeight(Number(event.target.value))}/></label>
    <label>Cantidad de etiquetas<input type="number" min="1" max="100" step="1" value={quantity} onChange={event=>setQuantity(Number(event.target.value))} /></label></div>
    <div className="inventory-label-options">
      <label><span>Incluir nombre</span><Switch checked={showName} onCheckedChange={setShowName} /></label>
      <label><span>Incluir precio</span><Switch checked={showPrice} onCheckedChange={setShowPrice} /></label>
    </div>
    {error && <p role="alert">{error}</p>}
    <Button disabled={!barcode || !validSize || quantity<1 || quantity>100 || !Number.isInteger(quantity)} onClick={print}>Imprimir etiquetas</Button>
  </section></div>;
}
