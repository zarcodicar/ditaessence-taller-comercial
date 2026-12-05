'use client';

import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Barcode,
  ChevronDown,
  Download,
  ImagePlus,
  LockKeyhole,
  PackagePlus,
  Pencil,
  PlusCircle,
  Search,
  Tags,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

const money = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
});
const UNCATEGORIZED = 'Sin categoría';
import { InventoryImport, InventoryLabel } from './InventoryFiles';
import { InventorySuppliers } from './InventorySuppliers';
import { InventoryHistory } from './InventoryHistory';
import { InventoryReception } from './InventoryReception';

const blank = (category = UNCATEGORIZED) => ({
  name: '',
  barcode: '',
  cost: '',
  price: '',
  stock: '',
  min: '',
  category,
  image: '',
  serialized: '',
  usage: 'both',
});
const codeKey = (product: any) => {
  const code = String(product?.barcode || product?.sku || '').trim().toLocaleUpperCase('es');
  return code && code !== 'SIN-CÓDIGO' ? code : '';
};

export function InventoryControl({
  initialProduct,
  products,
  openOnEntry = false,
  categories = [],
  addCategory,
  renameCategory,

  onNotice,
  add,
  update,
  onInventoryChange,
  canAdjust = false,
  canSeeHistory = false,
  canImport = false,
  canExport = false,
  canEditPrices = false,
  canSeeCosts = true,
  canSeeFinancials = true,
  canManage = true,
  canReceive = false,
  onReceived,
  canDelete = true,
  canEditCategories = true,
  canDeleteCategories = true,
}: any) {
  const [suppliersOpen, setSuppliersOpen] = useState(false);
  const [unitList, setUnitList] = useState<string | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [labelProduct, setLabelProduct] = useState<any>(null);
  const [movement, setMovement] = useState<any>(null);
  const [movementError, setMovementError] = useState('');
  const movementBusy = useRef(false);
  const [receiving, setReceiving] = useState(false);
  const [filter, setFilter] = useState('Todos');
  const [categoryFilter, setCategoryFilter] = useState('Todas');
  const [query, setQuery] = useState(() => products.find((item:any)=>String(item.id)===initialProduct)?.name || '');
  const [form, setForm] = useState(blank());
  const [initialUnits,setInitialUnits] = useState<string[]>([]);
  const savingProduct = useRef(false);
  const [saving,setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [editing, setEditing] = useState<any>(() => openOnEntry && canManage ? 'new' : null);
  const productActionRef = useRef<HTMLElement | null>(null);
  const productNameRef = useRef<HTMLInputElement>(null);
  const editorOpen = Boolean(editing && canManage);
  useEffect(() => {
    if (editorOpen) productNameRef.current?.focus();
  }, [editorOpen]);
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [categoryQuery,setCategoryQuery] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [page, setPage] = useState(0);
  const [order, setOrder] = useState('name');
  const list = useMemo(() => products.filter((p: any) => {
    const code = p.barcode || p.sku || '';
    const match =
      p.name.toLowerCase().includes(query.toLowerCase()) ||
      code.includes(query);
    const statusMatch = p.archivedAt ? filter === 'Archivados' : filter !== 'Archivados' && (
      filter === 'Todos' ||
      (filter === 'Bajo stock' && p.stock > 0 && p.stock <= p.min) ||
      (filter === 'Agotados' && p.stock === 0));
    const categoryMatch =
      categoryFilter === 'Todas' || p.category === categoryFilter;
    return match && statusMatch && categoryMatch;
  }).sort((a: any, b: any) => order === "stock" ? a.stock - b.stock || a.name.localeCompare(b.name, "es") : a.name.localeCompare(b.name, "es")), [products, query, filter, categoryFilter, order]);
  useEffect(() => setPage(0), [query, filter, categoryFilter, order]);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(list.length / 30) - 1));
  const visibleProducts = list.slice(currentPage * 30, (currentPage + 1) * 30);
  const value = useMemo(
    () =>
      products.reduce(
        (sum: number, p: any) => p.archivedAt ? sum : sum + (p.cost ?? 0) * p.stock,
        0,
      ),
    [products],
  );
  const low = products.filter(
    (p: any) => !p.archivedAt && p.stock > 0 && p.stock <= p.min,
  ).length;
  const depleted = products.filter((p: any) => !p.archivedAt && p.stock === 0).length;
  const duplicateCodeGroups = useMemo(() => {
    const grouped = new Map<string, any[]>();
    products.forEach((product: any) => {
      const code = codeKey(product);
      if (!code) return;
      grouped.set(code, [...(grouped.get(code) || []), product]);
    });
    return [...grouped.entries()]
      .filter(([, matchingProducts]) => matchingProducts.length > 1)
      .map(([code, matchingProducts]) => ({ code, products: matchingProducts }));
  }, [products]);
  const healthy = products.length > 0 && low === 0 && depleted === 0;
  const close = () => {
    setEditing(null);
    setForm(blank());
    setFormError('');
    requestAnimationFrame(() => {
      const trigger = productActionRef.current;
      if (trigger?.isConnected) trigger.focus();
      else document.querySelector<HTMLButtonElement>('.inventory-title-actions .inventory-primary')?.focus();
    });
  };
  const openNew = () => {
    setInitialUnits([]);
    if (!canManage) return;
    productActionRef.current = document.activeElement as HTMLElement | null;
    setEditing('new');
    setForm(blank());
    setFormError('');
  };
  const openEdit = (product: any) => {
    if (!canManage) return;
    productActionRef.current = document.activeElement as HTMLElement | null;
    setEditing(product);
    setFormError('');
    setForm({
      name: product.name,
      barcode: product.barcode || product.sku || '',
      cost: String(product.cost ?? ''),
      price: String(product.price),
      stock: String(product.stock),
      min: String(product.min),
      category: categories.includes(product.category) ? product.category : UNCATEGORIZED,
      image: product.image || '',
      serialized: product.serialized || '',
      usage: product.usage || 'both',
    });
  };
  const save = async () => {
    if (savingProduct.current) return;
    const requestedCategory = form.category.trim();
    const category =
      categories.find(
        (item: string) =>
          item.toLocaleLowerCase('es') ===
          requestedCategory.toLocaleLowerCase('es'),
      ) || (requestedCategory || UNCATEGORIZED);
    if (
      !canManage ||
      !form.name.trim() ||
      !form.price ||
      form.stock === ''
    )
      return;
    const barcode = form.barcode.trim();
    const normalizedBarcode = codeKey({ barcode });
    const repeated = normalizedBarcode
      ? products.find((item: any) => item.id !== (editing === 'new' ? null : editing.id) && codeKey(item) === normalizedBarcode)
      : null;
    if (repeated) {
      const message = `No se puede guardar: el código “${barcode}” ya pertenece a “${repeated.name}”. Escribe o escanea un código diferente.`;
      setFormError(message);
      onNotice?.(message);
      return;
    }
    const product = {
      id: editing === 'new' ? Date.now() : editing.id,
      name: form.name.trim(),
      barcode,
      sku: barcode || 'SIN-CÓDIGO',
      cost: Number(form.cost) || 0,
      price: Number(form.price),
      stock: Number(form.stock),
      min: Number(form.min) || 0,
      image: form.image,
      serialized: form.serialized || null,
      usage: form.usage,
      category,
    };
    const count = Number(form.stock);
    const units = form.serialized && editing === 'new' && count > 0 ? Array.from({length:Math.min(count,100)}, (_, index) => (initialUnits[index] || '').trim()) : [];
    if (form.serialized && editing === 'new' && (!Number.isSafeInteger(count) || count < 0 || count > 100 || units.some(value => !value))) { setFormError('Identifica cada unidad inicial. Se permiten hasta 100 unidades por alta.'); return; }
    savingProduct.current = true; setSaving(true);
    try {
      if (editing === 'new') await add(product,units); else update(product);
      close();
    } catch (failure) { setFormError(failure instanceof Error ? failure.message : 'No fue posible guardar el producto.'); }
    finally { savingProduct.current = false; setSaving(false); }
  };
  const createCategory = () => {
    const name = newCategory.trim();
    if (!canManage || !name) return;
    const existing = categories.find(
      (item: string) =>
        item.toLocaleLowerCase('es') === name.toLocaleLowerCase('es'),
    );
    const savedName = existing || name;
    if (!existing) addCategory?.(savedName);
    setForm((old) => ({ ...old, category: savedName }));
    setCategoryFilter(savedName);
    setNewCategory('');
    setCreatingCategory(false);
  };
  const saveCategoryName = () => {
    const oldName = editingCategory;
    const name = newCategory.trim();
    if (!canEditCategories || !oldName || !name) return;
    const duplicate = categories.some(
      (item: string) =>
        item !== oldName &&
        item.toLocaleLowerCase('es') === name.toLocaleLowerCase('es'),
    );
    if (duplicate) return;
    renameCategory?.(oldName, name);
    onNotice?.(`Categoría “${oldName}” actualizada a “${name}”.`);
    setCategoryFilter(name);
    setForm((old) => ({
      ...old,
      category: old.category === oldName ? name : old.category,
    }));
    setEditingCategory(null);
    setNewCategory('');
  };
  const archiveCategory = async (category = categoryFilter) => {
    if (
      !canDeleteCategories ||
      category === 'Todas' ||
      !window.confirm(
        `¿Archivar la categoría “${category}”? Los productos que la usan quedarán como “Sin categoría”, pero no serán eliminados.`,
      )
    )
      return;
    try {
      await onInventoryChange({action:"archive-inventory-category",category});
      setCategoryFilter("Todas");
    } catch (failure) { onNotice?.(failure instanceof Error ? failure.message : "No se pudo archivar la categoría."); }
  };
  const upload = (event: ChangeEvent<HTMLInputElement>) => {
    if (!canManage) return;
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () =>
      setForm((old) => ({ ...old, image: String(reader.result) }));
    reader.readAsDataURL(file);
  };
  const exportCsv = () => {
    if (!canExport) return;
    const head = [
      'Producto',
      'Categoría',
      'Código de barras',
      ...(canSeeCosts ? ['Costo'] : []),
      'Precio de venta',
      'Stock',
      'Stock mínimo',
      'Estado',
    ];
    const rows = products.map((p: any) => [
      p.name,
      categories.includes(p.category) ? p.category : '',
      p.barcode || p.sku,
      ...(canSeeCosts ? [p.cost || 0] : []),
      p.price,
      p.stock,
      p.min,
      p.archivedAt ? 'Archivado' : p.stock === 0
        ? 'Agotado'
        : p.stock <= p.min
          ? 'Bajo stock'
          : 'Disponible',
    ]);
    const csv = [head, ...rows]
      .map((row) =>
        row.map((value) => { const item = typeof value === 'string' && /^[\s\uFEFF]*[=+\-@\t\r\n]/u.test(value) ? "'" + value : value; return `"${String(item).replaceAll('"', '""')}"`; }).join(','),
      )
      .join('\n');
    const url = URL.createObjectURL(
      new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'inventario-ditaessencepos.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  };
  async function registerMovement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!movement || movementBusy.current) return;
    movementBusy.current = true;
    setMovementError('');
    try {
      await onInventoryChange({ ...movement,quantity:(movement.direction === "decrease" ? -1 : 1) * Number(movement.quantity),units:movement.identifiers.split(/\r?\n/).map((value: string)=>value.trim()).filter(Boolean) });
      setMovement(null);
    } catch (error) { setMovementError(error instanceof Error ? error.message : 'No fue posible registrar el movimiento.'); }
    finally { movementBusy.current = false; }
  }
  function askMovement(product: any, action: string) {
    setMovementError('');
    setMovement({ productId: product.id, name: product.name, action, reactivate: Boolean(product.archivedAt), stock:Number(product.stock), serialized:product.serialized, direction:"increase", identifiers:"", quantity: '', reason: '', requestId: crypto.randomUUID() });
  }
  return (
    <section className="inventory-view">
      <div className="inventory-titlebar">
        <div>
          <h2>Inventario</h2>
          <p className="inventory-search-help">
            Busca, filtra por categoría o escanea un código con el lector.
          </p>
        </div>
        <div className="inventory-title-actions">
          <label className="inventory-search">
            <Search />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoComplete="off"
              name="inventory-product-search"
              placeholder="Buscar producto o código de barras..."
            />
          </label>
          {canManage ? (
            <Button onClick={openNew} className="inventory-primary">
              <PackagePlus />
              Nuevo producto
            </Button>
          ) : (
            <span className="inventory-readonly">
              <LockKeyhole />
              Solo consulta
            </span>
          )}
        </div>
      </div>
      <div className="inventory-stats">
        {canSeeFinancials && (
          <Stat
            icon={<Archive />}
            color="blue"
            label="Capital en mercancía"
            value={money.format(value)}
            note="Valor al costo"
          />
        )}
        <Stat
          icon={<TriangleAlert />}
          color="amber"
          label="Alertas stock bajo"
          value={`${low} ${low === 1 ? "producto" : "productos"}`}
          note="Revisar reposición"
        />
        <Stat
          icon={<Barcode />}
          color="cyan"
          label="Productos activos"
          value={String(products.filter((product: any) => !product.archivedAt).length)}
          note="Referencias en inventario"
        />
        <Stat icon={<Archive />} color="amber" label="Productos agotados" value={String(depleted)} note="Sin existencias" />
      </div>
      {duplicateCodeGroups.length > 0 && (
        <div className="inventory-duplicate-alert" role="alert">
          <TriangleAlert />
          <div>
            <b>{duplicateCodeGroups.length} código{duplicateCodeGroups.length === 1 ? '' : 's'} duplicado{duplicateCodeGroups.length === 1 ? '' : 's'} detectado{duplicateCodeGroups.length === 1 ? '' : 's'}</b>
            <p>Corrige cada producto con el botón de editar antes de venderlos con lector.</p>
            <ul>
              {duplicateCodeGroups.map((group) => (
                <li key={group.code}>
                  <button type="button" onClick={() => { setQuery(group.code); setFilter('Todos'); setCategoryFilter('Todas'); }}>
                    Código {group.code}
                  </button>
                  <span>{group.products.map((product: any) => product.name).join(' · ')}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <div className="inventory-category-bar">
        <label>
          <Tags />
          <span>Categoría</span>
          <select
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
          >
            <option value="Todas">Todas las categorías</option>
            {categories.map((category: string) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </label>
        {canManage && (
          <div className="inventory-category-actions">
            <Button variant="outline" onClick={() => setCreatingCategory(true)}>
              <PlusCircle />
              Gestionar categorías
            </Button>
            {canEditCategories && categoryFilter !== 'Todas' && (
              <Button
                variant="outline"
                onClick={() => {
                  setEditingCategory(categoryFilter);
                  setNewCategory(categoryFilter);
                }}
              >
                <Pencil />
                Editar categoría
              </Button>
            )}
            {canDeleteCategories && categoryFilter !== 'Todas' && (
              <Button variant="destructive" onClick={() => void archiveCategory()}>
                <Archive />
                Archivar categoría
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="inventory-toolbar">
        <div className="inventory-tabs">
          {['Todos', 'Bajo stock', 'Agotados', 'Archivados'].map((x) => (
            <button
              key={x}
              onClick={() => setFilter(x)}
              className={filter === x ? 'is-active' : ''}
            >
              {x}
            </button>
          ))}
        </div>
        <div className="inventory-actions">
          <label>Orden <select value={order} onChange={event => setOrder(event.target.value)}><option value="name">Nombre</option><option value="stock">Menor existencia</option></select></label>
          {canExport && (
            <>
              <Button variant="outline" onClick={exportCsv}>
                <Download />
                Exportar
              </Button>
            </>
          )}
          {(canEditCategories || canImport || canSeeHistory) && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger render={<Button variant="outline" />}>Más herramientas <ChevronDown /></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="inventory-action-popup">
                {canEditCategories && <DropdownMenuItem onClick={() => setSuppliersOpen(true)}>Proveedores</DropdownMenuItem>}
                {canImport && <DropdownMenuItem onClick={() => setImportOpen(true)}>Importar CSV o Excel</DropdownMenuItem>}
                {canSeeHistory && <DropdownMenuItem onClick={() => setHistory('')}>Movimientos</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {canReceive && <Button variant="outline" onClick={() => setReceiving(true)}><Barcode />Entrada rápida</Button>}
        </div>
      </div>
      {products.length > 0 && <div className={`inventory-banner ${healthy ? 'healthy' : 'warning'}`}>
        <b>{healthy ? 'Inventario sano' : 'Revisa el inventario'}</b>
        <span>
          {query
            ? `${list.length} producto${list.length === 1 ? '' : 's'} encontrado${list.length === 1 ? '' : 's'} para “${query}”.`
            : healthy
              ? 'No hay productos bajos ni agotados.'
              : `${low + depleted} productos requieren tu atención.`}
        </span>
      </div>}
      <div className="inventory-table-wrap">
        <table
          className={`inventory-table ${canSeeCosts ? '' : 'inventory-worker-table'} ${canManage ? '' : 'inventory-readonly-table'}`}
        >
          <thead>
            <tr>
              <th>Producto</th>
              <th>Categoría</th>
              <th>Código de barras</th>
              {canSeeCosts && <th>Costo</th>}
              <th>P. venta</th>
              {canSeeCosts && <th>Margen bruto</th>}
              <th>Stock</th>
              <th>Min. stock</th>
              <th>Estado</th>
              {(canManage || canSeeHistory) && <th>Acciones</th>}
            </tr>
          </thead>
          <tbody>
            {visibleProducts.map((p: any) => {
              const margin = p.price > 0 && p.cost != null
                ? Math.round(((p.price - p.cost) / p.price) * 100)
                : null;
              const state = p.archivedAt ? "Archivado" :
                p.stock === 0
                  ? 'Agotado'
                  : p.stock <= p.min
                    ? 'Bajo stock'
                    : 'Disponible';
              return (
                <tr key={p.id}>
                  <td data-label="Producto">
                    <div className="product-cell">
                      {p.image ? (
                        <img
                          className="product-thumb product-photo"
                          src={p.image}
                          loading="lazy"
                          decoding="async"
                          alt={p.name}
                        />
                      ) : (
                        <div className="product-thumb">
                          {p.name.slice(0, 1)}
                        </div>
                      )}
                      <div>
                        <b>{p.name}</b>
                      </div>
                    </div>
                  </td>
                  <td data-label="Categoría">
                    {categories.includes(p.category)
                      ? p.category
                      : 'Sin categoría'}
                  </td>
                  <td data-label="Código">
                    {p.barcode || p.sku || 'Sin código'}
                  </td>
                  {canSeeCosts && (
                    <td data-label="Costo">{money.format(p.cost || 0)}</td>
                  )}
                  <td data-label="Precio" className="sale-price">
                    {money.format(p.price)}
                  </td>
                  {canSeeCosts && (
                    <td data-label="Margen bruto" className="margin">
                      {margin === null ? '—' : `${margin}%`}
                    </td>
                  )}
                  <td data-label="Stock">
                    <b>{p.stock}</b> <small>uds</small>
                  </td>
                  <td data-label="Mínimo">{p.min}</td>
                  <td data-label="Estado">
                    <span
                      className={`product-status ${state === 'Disponible' ? 'available' : state === 'Bajo stock' ? 'low' : 'empty'}`}
                    >
                      {state}
                    </span>
                  </td>
                  {(canManage || canSeeHistory) && (
                    <td data-label="Acciones">
                      <div className="row-actions">
                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>Acciones <ChevronDown /></DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="inventory-action-popup">
                            {(p.barcode || (p.sku && p.sku !== "SIN-CÓDIGO")) && <DropdownMenuItem onClick={() => setLabelProduct(p)}>Etiqueta</DropdownMenuItem>}
                            {canSeeHistory && <DropdownMenuItem onClick={() => setHistory(String(p.id))}>Movimientos</DropdownMenuItem>}
                            {canSeeHistory && p.serialized && <DropdownMenuItem onClick={() => setUnitList(String(p.id))}>Unidades</DropdownMenuItem>}
                            {canManage && <DropdownMenuItem aria-label={`Editar ${p.name}`} onClick={() => openEdit(p)}><Pencil />Editar</DropdownMenuItem>}
                            {canAdjust && !p.archivedAt && <DropdownMenuItem onClick={() => askMovement(p, "adjust-inventory")}>Ajustar</DropdownMenuItem>}
                            {canDelete && <DropdownMenuItem variant={p.archivedAt ? "default" : "destructive"} onClick={() => askMovement(p, "archive-inventory")}>{p.archivedAt ? "Reactivar" : "Archivar"}</DropdownMenuItem>}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        {list.length > 30 && <nav className="inventory-pagination" aria-label="Paginación de inventario"><Button variant="outline" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Anterior</Button><span>Página {currentPage + 1} de {Math.ceil(list.length / 30)}</span><Button variant="outline" disabled={(currentPage + 1) * 30 >= list.length} onClick={() => setPage(currentPage + 1)}>Siguiente</Button></nav>}
        {list.length === 0 && (
          <div className="inventory-empty workflow-state">
            <p>{products.length ? "No encontramos productos con esos criterios." : "Aún no tienes productos en el inventario."}</p>
            {!products.length && canManage && <Button onClick={openNew}>Agregar primer producto</Button>}
          </div>
        )}
      </div>
      {suppliersOpen && <InventorySuppliers onClose={() => setSuppliersOpen(false)} />}
      {importOpen && <InventoryImport products={products} onSaved={onReceived} onClose={() => setImportOpen(false)} />}
      {labelProduct && <InventoryLabel product={labelProduct} onClose={() => setLabelProduct(null)} />}
      {unitList !== null && <InventoryHistory productId={unitList} showUnits onClose={() => setUnitList(null)} />}
      {history !== null && <InventoryHistory productId={history} productName={products.find(product => String(product.id) === history)?.name} onClose={() => setHistory(null)} />}
      {movement && <div className="inventory-modal-backdrop"><form className="inventory-modal inventory-reception" role="dialog" aria-modal="true" aria-label="Movimiento de inventario" onSubmit={registerMovement}>
        <h3>{movement.action === "adjust-inventory" ? "Ajustar existencias" : movement.reactivate ? "Reactivar producto" : "Archivar producto"} · {movement.name}</h3>
        {movement.action === "adjust-inventory" && <fieldset>
          <div className="inventory-adjustment-summary"><span>Existencia actual <b>{movement.stock}</b></span><span>Existencia resultante <b>{movement.stock + (movement.direction === "decrease" ? -1 : 1) * Number(movement.quantity || 0)}</b></span></div>
          <label>Tipo de ajuste<select value={movement.direction} onChange={event=>setMovement({...movement,direction:event.target.value,identifiers:"",requestId:crypto.randomUUID()})}><option value="increase">Aumentar existencias</option><option value="decrease">Disminuir existencias</option></select></label>
          <label>Cantidad<input type="number" step="1" min="1" max={movement.direction === "decrease" ? movement.stock : movement.serialized ? 100 : 1000000} required value={movement.quantity} onChange={event => setMovement({ ...movement, quantity: event.target.value, requestId: crypto.randomUUID() })} /></label>
          {movement.serialized && <label>Unidades afectadas<textarea required value={movement.identifiers} placeholder={movement.direction === "decrease" ? "Escanea o escribe un identificador disponible por línea" : "Una unidad por línea. Para Dual SIM, separa los IMEI con /"} onChange={event=>setMovement({...movement,identifiers:event.target.value,requestId:crypto.randomUUID()})}/></label>}
          <label>Motivo<input required maxLength={500} value={movement.reason} onChange={event => setMovement({ ...movement, reason: event.target.value, requestId: crypto.randomUUID() })} /></label>
        </fieldset>}
        {movement.action === "archive-inventory" && <p>{movement.reactivate ? "El producto volverá a estar disponible según sus permisos de uso. Su historial se conserva." : movement.stock > 0 ? "Este producto aún tiene existencias. Registra los movimientos correspondientes antes de archivarlo." : "El producto dejará de aparecer en el catálogo activo. Su historial se conserva y puedes reactivarlo cuando quieras."}</p>}
        {movementError && <p role="alert">{movementError}</p>}
        <div className="inventory-reception-actions"><Button type="button" variant="outline" onClick={() => { if (!movementBusy.current) setMovement(null); }}>Cancelar</Button><Button type="submit" variant={movement.action === "archive-inventory" && !movement.reactivate ? "destructive" : "default"} disabled={movement.action === "archive-inventory" && !movement.reactivate && movement.stock > 0}>Confirmar</Button></div>
      </form></div>}
      {canReceive && receiving && <InventoryReception products={products} onSaved={onReceived} onClose={() => setReceiving(false)} />}
      {canManage && editing && (
        <div className="inventory-modal-backdrop">
            <div className="inventory-modal inventory-product-modal" role="dialog" aria-modal="true" aria-labelledby="inventory-editor-title" onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault();
                close();
              }
              if (event.key !== 'Tab') return;
              const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href]'))
                .filter(control => !control.matches(':disabled') && control.tabIndex >= 0 && control.getClientRects().length);
              const first = controls[0];
              const last = controls.at(-1);
              if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
                event.preventDefault();
                (event.shiftKey ? last : first)?.focus();
              }
            }}>
            <div className="inventory-modal-heading">
              <div>
                <h3 id="inventory-editor-title">
                  {editing === 'new'
                    ? 'Agregar producto'
                    : 'Editar producto'}
                </h3>
                <p>
                  {editing === 'new'
                    ? 'Registra costos, precio, categoría opcional y existencias del producto.'
                    : 'Actualiza la ficha del producto. Las existencias cambian mediante movimientos.'}
                </p>
              </div>
              <button aria-label="Cerrar" onClick={close}>
                <X />
              </button>
            </div>
            <div className="inventory-product-modal-content">
              {formError && <div className="inventory-form-error" role="alert"><TriangleAlert /><span>{formError}</span></div>}
              <div className="inventory-form">
                <label className="inventory-field-wide">Nombre del producto *<input ref={productNameRef} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="Ej. Cargador rápido 25 W" /></label>
                <label className="inventory-field-wide" htmlFor="inventory-barcode">Código de barras</label>
                <div className="inventory-field-wide inventory-code-field">
                  <input id="inventory-barcode" value={form.barcode} onChange={event => { setForm({ ...form, barcode: event.target.value }); setFormError(""); }} placeholder="Escribe o escanea el código" />
                  <Button variant="outline" type="button" disabled={Boolean(form.barcode.trim() && form.barcode !== "SIN-CÓDIGO")} onClick={() => setForm(current => ({ ...current, barcode: "DTC" + crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase() }))}>Generar código interno</Button>
                  <small>Para generar otro código, borra primero el actual.</small>
                </div>
                <label>
                  Categoría <small>(opcional)</small>
                  <select
                    value={form.category}
                    onChange={(event) =>
                      setForm({ ...form, category: event.target.value })
                    }
                  >
                    <option value={UNCATEGORIZED}>Sin categoría</option>
                    {categories.map((category: string) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </label>
                <label>Uso del producto<select value={form.usage} onChange={event => setForm({ ...form, usage: event.target.value })}><option value="both">Venta y reparaciones</option><option value="sale">Solo venta</option><option value="repair">Solo reparaciones</option></select><small>{form.usage === "sale" ? "Disponible en Punto de venta." : form.usage === "repair" ? "Disponible como repuesto en órdenes de servicio." : "Disponible en Punto de venta y en órdenes de servicio."}</small></label>
                <label>Tipo de control de inventario<select disabled={editing !== "new" && Number(form.stock) !== 0} value={form.serialized} onChange={event => setForm({ ...form, serialized: event.target.value })}>
                  <option value="">Por cantidad</option><option value="imei">Por IMEI</option><option value="serial">Por número de serie</option>
                </select><small>{form.serialized === "imei" ? "Identifica cada equipo por IMEI y permite un segundo IMEI en Dual SIM." : form.serialized === "serial" ? "Identifica cada unidad con su número de serie." : "Controla las existencias contando unidades, sin identificadores individuales."}</small></label>
                {[
                  ['cost', 'Costo de compra *', '0'],
                  ['price', 'Precio de venta *', '0'],
                  ['stock', editing === 'new' ? 'Existencia inicial *' : 'Existencia actual', '0'],
                  ['min', 'Stock mínimo', '0'],
                ]
                  .filter(([key]) => canSeeCosts || key !== 'cost')
                  .map(([key, label, placeholder]) => (
                    <label key={key}>
                      {label}
                      <input
                        type={key === "cost" || key === "price" ? "text" : "number"}
                        inputMode="numeric"
                        min="0"
                        readOnly={(key === "stock" && editing !== "new") || (!canEditPrices && (key === "price" || key === "cost"))}
                        value={(key === "cost" || key === "price") && (form as any)[key] !== "" ? money.format(Number((form as any)[key])) : (form as any)[key]}
                        onChange={(e) => {
                          setForm({ ...form, [key]: key === "cost" || key === "price" ? e.target.value.replace(/\D/g, "").slice(0, 10) : e.target.value });
                          if (key === 'barcode') setFormError('');
                        }}
                        placeholder={placeholder}
                      />
                    </label>
                  ))}
              </div>
              {editing === 'new' && form.serialized && Number(form.stock) > 0 && <fieldset className="inventory-initial-units">
                <legend>Unidades iniciales</legend>
                <p>{form.serialized === 'imei' ? 'Escanea o escribe un IMEI por unidad. Para Dual SIM, separa ambos con /. La cantidad debe coincidir.' : 'Escanea o escribe un número de serie por unidad.'}</p>
                {Array.from({length:Math.min(Number(form.stock),100)}, (_, index) => <label key={index}>Unidad {index + 1}<input value={initialUnits[index] || ''} onChange={event => setInitialUnits(previous => { const next = [...previous]; next[index] = event.target.value; return next; })} onKeyDown={event => { if(event.key === 'Enter') { event.preventDefault(); (event.currentTarget.parentElement?.nextElementSibling?.querySelector('input') as HTMLInputElement | null)?.focus(); } }} /></label>)}
              </fieldset>}
              <p className="inventory-cost-help">
  {canSeeCosts && form.price !== "" && <>Ganancia bruta unitaria {money.format(Number(form.price) - Number(form.cost))} · Margen bruto {Number(form.price) > 0 ? (((Number(form.price) - Number(form.cost)) / Number(form.price)) * 100).toFixed(1) + "%" : "—"} · Rentabilidad sobre costo {Number(form.cost) > 0 ? (((Number(form.price) - Number(form.cost)) / Number(form.cost)) * 100).toFixed(1) + "%" : "—"}{Number(form.price) < Number(form.cost) && <strong> · Precio inferior al costo</strong>}</>}
              </p>
              <div className="image-upload">
                <div>
                  <b>Foto del producto</b>
                  <span>Opcional. JPG, PNG o WEBP.</span>
                </div>
                <label className="upload-button">
                  <ImagePlus />
                  {form.image ? 'Cambiar imagen' : 'Subir imagen'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={upload}
                  />
                </label>
                {form.image && (
                  <div className="image-preview">
                    <img src={form.image} alt="Vista previa" />
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, image: '' })}
                    >
                      Quitar imagen
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="inventory-modal-actions">
              <Button variant="outline" onClick={close}>
                Cancelar
              </Button>
              <Button
                disabled={
                  saving || !form.name.trim() ||
                  !form.price ||
                  form.stock === ''
                }
                className="inventory-primary"
                onClick={save}
              >
                {editing === 'new' ? 'Guardar producto' : 'Guardar cambios'}
              </Button>
            </div>
          </div>
        </div>
      )}
      {canManage && creatingCategory && (
        <div className="inventory-modal-backdrop">
          <form
            className="category-modal"
            onSubmit={(event) => {
              event.preventDefault();
              createCategory();
            }}
          >
            <div className="inventory-modal-heading">
              <div>
                <h3>Gestionar categorías</h3>
                <p>
                  Crea categorías como Audífonos, Cargadores, Fundas o las que
                  necesite el negocio.
                </p>
              </div>
              <button
                type="button"
                aria-label="Cerrar"
                onClick={() => {
                  setCreatingCategory(false);
                  setNewCategory('');
                }}
              >
                <X />
              </button>
            </div>
            <label>Buscar categoría<input value={categoryQuery} onChange={event=>setCategoryQuery(event.target.value)} placeholder="Escribe un nombre" /></label>
            <div className="inventory-category-directory">
              {categories.filter((item: string)=>item.toLocaleLowerCase("es").includes(categoryQuery.trim().toLocaleLowerCase("es"))).map((item: string)=><div key={item}>
                <span>{item}</span>
                <Button type="button" variant="outline" size="sm" onClick={()=>{setCreatingCategory(false);setEditingCategory(item);setNewCategory(item);}}>Editar</Button>
                <Button type="button" variant="destructive" size="sm" onClick={()=>void archiveCategory(item)}>Archivar</Button>
              </div>)}
            </div>
            <label>
              Nombre de la nueva categoría
              <input
                value={newCategory}
                onChange={(event) => setNewCategory(event.target.value)}
                placeholder="Ej. Audífonos"
              />
            </label>
            <div className="inventory-modal-actions">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setCreatingCategory(false);
                  setNewCategory('');
                }}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={!newCategory.trim()}
                className="inventory-primary"
              >
                Guardar categoría
              </Button>
            </div>
          </form>
        </div>
      )}
      {canManage && canEditCategories && editingCategory && (
        <div className="inventory-modal-backdrop">
          <form
            className="category-modal"
            onSubmit={(event) => {
              event.preventDefault();
              saveCategoryName();
            }}
          >
            <div className="inventory-modal-heading">
              <div>
                <h3>Editar categoría</h3>
                <p>
                  El nuevo nombre se actualizará también en todos los productos
                  de esta categoría.
                </p>
              </div>
              <button
                type="button"
                aria-label="Cerrar"
                onClick={() => {
                  setEditingCategory(null);
                  setNewCategory('');
                }}
              >
                <X />
              </button>
            </div>
            <label>
              Nombre de la categoría
              <input
                autoFocus
                value={newCategory}
                onChange={(event) => setNewCategory(event.target.value)}
                placeholder="Nombre de la categoría"
              />
            </label>
            {categories.some(
              (category: string) =>
                category !== editingCategory &&
                category.toLocaleLowerCase('es') ===
                  newCategory.trim().toLocaleLowerCase('es'),
            ) && (
              <p role="alert">Ya existe una categoría con ese nombre.</p>
            )}
            <div className="inventory-modal-actions">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEditingCategory(null);
                  setNewCategory('');
                }}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={
                  !newCategory.trim() ||
                  categories.some(
                    (category: string) =>
                      category !== editingCategory &&
                      category.toLocaleLowerCase('es') ===
                        newCategory.trim().toLocaleLowerCase('es'),
                  )
                }
                className="inventory-primary"
              >
                Guardar cambios
              </Button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
function Stat({ icon, color, label, value, note }: any) {
  return (
    <article className="inventory-stat">
      <div className={`stat-icon ${color}`}>{icon}</div>
      <div>
        <p>{label}</p>
        <strong>{value}</strong>
        <small>{note}</small>
      </div>
    </article>
  );
}
