"use client";

import { useEffect, useRef, useState } from "react";
import { Barcode, ChevronDown, CreditCard, FileText, Gift, Minus, Pencil, Plus, ReceiptText, Search, ShoppingCart, Tag, Trash2, WalletCards, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { DEFAULT_RECEIPT_SETTINGS, receiptSettings as normalizeReceiptSettings } from "./receipt-settings";
import { ServiceOrderExit } from "./ServiceOrders";
import { categoryIcon } from "./CategoryManager";
import { type CategoryDirectory } from "./category-preferences";
import { demoDocumentEmail, demoDocumentPhone } from "./demo-privacy";

const money = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
});
const CATALOG_PAGE_SIZE = 18;
const EMPTY_SPLIT = { Efectivo: '', Tarjeta: '', Transferencia: '' };
const moneyInput = (value: string | number) => { const digits = String(value ?? '').replace(/\D/g, ''); return digits ? `$ ${Number(digits).toLocaleString('es-CO')}` : ''; };

export function PointOfSale({ categoryPrefs, cashOpen, canSeeCosts, canAdjustPrice = true, canCheckout = true, offlineCheckout = false, checkoutMessage, canDeliverService, canTakeServicePayment, products, cart, cartPrices = {}, setCartPrice, total, search, setSearch, add, setQty, checkout, receiptSettings = DEFAULT_RECEIPT_SETTINGS, onNotice, onCashShift, onFirstProduct, onOpenCash }: any) {
  const receipt = normalizeReceiptSettings(receiptSettings);
  const scanRef = useRef<HTMLInputElement>(null);
  const cartRef = useRef<HTMLElement>(null);
  const [cartInView, setCartInView] = useState(false);
  useEffect(() => {
    const cartPanel = cartRef.current;
    if (!cartPanel || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(([entry]) => setCartInView(entry.isIntersecting), {
      rootMargin: '0px 0px 72px 0px',
    });
    observer.observe(cartPanel);
    return () => observer.disconnect();
  }, []);
  const receiptOpenedAt = useRef(0);
  const [filter, setFilter] = useState("Todos");
  const [category, setCategory] = useState("");
  const categoryMenu = useRef<HTMLDetailsElement>(null);
  const [catalogLimit, setCatalogLimit] = useState(CATALOG_PAGE_SIZE);
  const directory=categoryPrefs as CategoryDirectory;
  const categories=directory.categories.filter(entry=>!entry.archived);
  const selectedCategory=categories.some(entry=>entry.name===category)?category:"";
  const selectCategory=(name:string)=>{setCategory(name);setCatalogLimit(CATALOG_PAGE_SIZE);};
  const [payment, setPayment] = useState("Efectivo");
  const [paymentMode, setPaymentMode] = useState<'single' | 'split'>('single');
  const [splitPayments, setSplitPayments] = useState<Record<string, string>>(EMPTY_SPLIT);
  const [autoPrint, setAutoPrint] = useState(false);
  const [manualPaymentConfirmed, setManualPaymentConfirmed] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<any>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const inFlight = useRef(false);
  const [serialInputs, setSerialInputs] = useState<Record<number, string>>({});
  const [cashTendered, setCashTendered] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingPriceFor, setEditingPriceFor] = useState<number | null>(null);
  const [editingPrice, setEditingPrice] = useState("");
  useEffect(() => {
    scanRef.current?.focus();
  }, []);
  const closeReceipt = () => {
    setReceiptOpen(false);
    requestAnimationFrame(() => scanRef.current?.focus({ preventScroll: true }));
  };
  const printReceipt = () => {
    setReceiptOpen(true);
    window.setTimeout(() => window.print(), 180);
  };
  useEffect(() => {
    if (!receiptOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeReceipt();
      if (event.key === "Enter" && !event.repeat && Date.now() - receiptOpenedAt.current > 450) {
        event.preventDefault();
        printReceipt();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [receiptOpen]);
  const addFromCard = (productId: number) => {
    add(productId);
    setSearch("");
    window.requestAnimationFrame(() => scanRef.current?.focus());
  };
  const list = products.filter((p: any) => {
    const code = p.barcode || p.sku || "";
    const term = search.trim().toLowerCase();
    const matches = p.name.toLowerCase().includes(term) || String(code).toLowerCase().includes(term);
    return matches && (!selectedCategory || p.category === selectedCategory) && (filter === "Todos" || (filter === "Bajo stock" && p.stock > 0 && p.stock <= p.min) || (filter === "Agotados" && p.stock === 0));
  });
  const available = list.filter((product: any) => product.stock > 0).length;
  const lines = products.filter((p: any) => cart[p.id]);
  const splitTotal = Object.values(splitPayments).reduce((sum, value) => sum + (Number(String(value).replace(/\D/g, '')) || 0), 0);
  const splitRemaining = total - splitTotal;
  const missingUnit = lines.some((product: any) => product.serialized && (serialInputs[product.id] || "").split(/\r?\n/).filter(value => value.trim()).length !== cart[product.id]);
  const linePrice = (product: any) => Number(cartPrices[product.id] ?? product.price);
  const originalTotal = lines.reduce((sum: number, product: any) => sum + product.price * cart[product.id], 0);
  const cashRequired = receipt.cashCalculator && paymentMode === 'single' && payment === 'Efectivo' && total > 0;
  const cashDifference = Number(cashTendered) - total;
  const cashMissing = cashRequired ? Math.max(0, -cashDifference) : 0;
  const suggestions = [...new Set([1000, 5000, 10000, 20000, 50000, 100000].map(step => Math.ceil(total / step) * step))]
    .filter(value => value > total).sort((a, b) => a - b).slice(0, 3);
  const invalidSplit = paymentMode === 'split' && splitRemaining !== 0;
  const openPriceEditor = (product: any) => {
    if (!canAdjustPrice) return;
    setEditingPriceFor(product.id);
    setEditingPrice(String(linePrice(product)));
  };
  const savePrice = (product: any) => {
    const next = Math.max(0, Math.min(Number(product.price) || 0, Math.round(Number(editingPrice) || 0)));
    setCartPrice(product.id, next);
    setEditingPriceFor(null);
  };
  const scan = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.repeat || inFlight.current || receiptOpen) return;
    const code = search.trim();
    const matchingProducts = products.filter((p: any) => String(p.barcode || p.sku || '').trim().toLocaleUpperCase('es') === code.toLocaleUpperCase('es'));
    if (matchingProducts.length > 1) {
      event.preventDefault();
      onNotice?.(`No se puede agregar “${code}”: ese código está repetido en ${matchingProducts.length} productos. Corrígelo en Inventario antes de vender.`);
      return;
    }
    const product = matchingProducts[0];
    if (product && product.stock > 0) {
      event.preventDefault();
      add(product.id);
      setSearch("");
    } else if (!code && lines.length) {
      event.preventDefault();
      void complete();
    }
  };
  const requiresManualConfirmation = offlineCheckout && (paymentMode === 'split'
    ? Number(splitPayments.Tarjeta) > 0 || Number(splitPayments.Transferencia) > 0
    : payment !== 'Efectivo' && total > 0);
  const paymentEvidenceKey = JSON.stringify([offlineCheckout, paymentMode, payment, splitPayments, cart, cartPrices, total]);
  useEffect(() => { setManualPaymentConfirmed(false); }, [paymentEvidenceKey]);
  const complete = async () => {
    if (!cashOpen || !lines.length || inFlight.current || receiptOpen) return;
    if (!canCheckout) { onNotice?.(checkoutMessage); return; }
    if (missingUnit) { onNotice?.("Identifica cada unidad antes de cobrar."); return; }
    if (requiresManualConfirmation && !manualPaymentConfirmed) { onNotice?.("Confirma el pago externo antes de registrarlo manualmente."); return; }
    if (cashMissing > 0) {
      document.getElementById('pos-cash-tendered')?.focus();
      return;
    }
    const paymentBreakdown = paymentMode === 'split'
      ? Object.fromEntries(Object.entries(splitPayments).map(([method, value]) => [method, Number(String(value).replace(/\D/g, '')) || 0] as const).filter(([, amount]) => amount > 0))
      : { [payment]: total };
    if (paymentMode === 'split' && invalidSplit) {
      onNotice?.(splitRemaining > 0 ? `Faltan ${money.format(splitRemaining)} por asignar entre los medios de pago.` : `Los medios de pago superan el total por ${money.format(Math.abs(splitRemaining))}.`);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    const saleDate = new Date();
    const soldItems = lines.map((p: any) => ({
      id: p.id,
      name: p.name,
      sku: p.sku,
      barcode: p.barcode,
      unitIdentifiers: p.serialized ? (serialInputs[p.id] || "").split(/\r?\n/).map(value => value.trim()).filter(Boolean) : [],
      qty: cart[p.id],
      price: linePrice(p),
      originalPrice: p.price,
      discount: Math.max(0, p.price - linePrice(p)),
      isGift: linePrice(p) === 0,
      valuationRef: p.valuationRef,
    }));
    try {
      const paymentName = paymentMode === 'split' ? 'Pago dividido' : payment;
      const cashExchange = cashRequired ? { cashTendered: Number(cashTendered), change: cashDifference } : undefined;
      const saved = await checkout(paymentName, soldItems, paymentBreakdown, cashExchange, manualPaymentConfirmed);
      if (saved === false) return;
      setSplitPayments(EMPTY_SPLIT);
      setPaymentMode("single");
      setPayment("Efectivo");
      setCashTendered("");
      setSerialInputs({});
      setEditingPriceFor(null);
      if (saved?.pending) return;
      const savedSale = typeof saved === "object" ? saved : null;
      setLastReceipt({
        number: savedSale?.number || "",
        lines: savedSale?.items || soldItems,
        total: savedSale?.total ?? total,
        payment: savedSale?.payment || paymentName,
        paymentBreakdown: savedSale?.paymentBreakdown || paymentBreakdown,
        date: new Date(savedSale?.createdAt || saleDate),
      });
      if (autoPrint) printReceipt();
      else {
        receiptOpenedAt.current = Date.now();
        setReceiptOpen(true);
      }
    } catch {
      onNotice?.("No se pudo registrar la venta. Revisa la conexión y vuelve a intentar.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const receiptDiscount = lastReceipt?.lines.reduce((sum: number, line: any) => sum + (line.discount || 0) * line.qty, 0) ?? 0;
  return (
    <div className="pos-layout">
      <section className="pos-products">
        {!canCheckout && <div className="pos-cash-required workflow-inline" role="status">{checkoutMessage}</div>}
        {!cashOpen && products.length > 0 && <div className="pos-cash-required workflow-inline"><span>La caja está cerrada. Abre un turno para cobrar.</span>{onOpenCash && <Button variant="outline" onClick={onOpenCash}>Abrir caja</Button>}</div>}
        <div className="pos-search-row">
          <label className="pos-search">
            <Search />
            <input ref={scanRef} value={search} onChange={(e) => {setSearch(e.target.value);setCatalogLimit(CATALOG_PAGE_SIZE);}} onKeyDown={scan} autoComplete="off" aria-label="Buscar producto por nombre o código" placeholder="Nombre o código" />
            <span>
              <Barcode /> Lector listo
            </span>
          </label>
          <div className="pos-filters">
            {["Todos", "Inventario", "Bajo stock", "Agotados"].map((item) => (
              <button key={item} className={filter === item ? "active" : ""} onClick={() => {setFilter(item === "Inventario" ? "Todos" : item);setCatalogLimit(CATALOG_PAGE_SIZE);}}>
                {item}
              </button>
            ))}
          </div>
        </div>
        <div className="pos-category-bar">
          {categories.length > 0 && <details className="pos-category-menu" ref={categoryMenu} onKeyDown={event => {
            if (event.key !== "Escape") return;
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }}>
            <summary>Categorías <span>{selectedCategory || "Todas"}</span><ChevronDown aria-hidden="true" /></summary>
            <div className="pos-category-options" role="group" aria-label="Categorías del catálogo">
              {[{name:"",icon:"",color:""}, ...categories].map(({name,icon,color}) => <button key={name} data-color={color} type="button" aria-pressed={selectedCategory === name} onClick={() => {
                selectCategory(name);
                if (categoryMenu.current) categoryMenu.current.open = false;
                categoryMenu.current?.querySelector("summary")?.focus({preventScroll:true});
              }}>{icon && <span aria-hidden="true">{categoryIcon(icon)} </span>}{name || "Todas las categorías"}</button>)}
            </div>
          </details>}
          <div className="pos-availability">
          <b>{available} {available === 1 ? 'disponible' : 'disponibles'}</b>
          <span>Escanea + Enter para agregar. Con el campo vacío, Enter cobra la venta.</span>
          </div>
        </div>
        {directory.showQuick && categories.some(entry=>entry.quick) && <div className="pos-category-shortcuts" aria-label="Accesos rápidos de categorías">{categories.filter(entry=>entry.quick).slice(0,6).map(entry=><button key={entry.name} type="button" data-color={entry.color} aria-pressed={selectedCategory===entry.name} onClick={()=>selectCategory(selectedCategory===entry.name?"":entry.name)}>{entry.icon&&<span aria-hidden="true">{categoryIcon(entry.icon)} </span>}{entry.name}</button>)}</div>}
        <div className="pos-grid">
          {list.slice(0,catalogLimit).map((p: any) => (
            <article key={p.id} className="pos-card pos-card-clickable" onClick={() => p.stock && addFromCard(p.id)}>
              {p.image ? <img src={p.image} alt="" loading="lazy" decoding="async" /> : <div className="pos-card-image">{p.name.slice(0, 1)}</div>}
              <h3>{p.name}</h3>
              <p>{p.barcode || p.sku || "Sin código"}</p>
              <div className="pos-card-price">
                <small>Stock: {p.stock}</small>
                <strong>{money.format(p.price)}</strong>
              </div>
              <Button
                onClick={(e) => {
                  e.stopPropagation();
                  addFromCard(p.id);
                }}
                disabled={busy || !p.stock}
                className="pos-add"
              >
                <Plus />
                Agregar
              </Button>
            </article>
          ))}
        </div>
        {list.length > catalogLimit && <Button variant="outline" className="pos-more-products" onClick={() => setCatalogLimit(current => current + CATALOG_PAGE_SIZE)}>Ver más productos ({list.length - catalogLimit})</Button>}
        {!list.length && <div className="pos-no-results workflow-state">{products.length ? <p>{search.trim() ? "No encontramos productos con esa búsqueda." : "No hay productos para este filtro."}</p> : <><p>Agrega un producto con precio y existencias para empezar.</p>{onFirstProduct && <Button onClick={onFirstProduct}>Agregar primer producto</Button>}</>}</div>}
      </section>
      <aside ref={cartRef} id="pos-cart" className="pos-cart" aria-label="Carrito de venta" tabIndex={-1}>
        <div className="pos-cart-title">
          <div>
            <ShoppingCart />
            <div>
              <b>Carrito de venta</b>
              <small>{lines.length ? `${lines.length} ${lines.length === 1 ? "producto agregado" : "productos agregados"}` : "Listo para escanear"}</small>
            </div>
          </div>
          <Button variant="destructive" size="sm" disabled={busy} onClick={() => Object.keys(cart).forEach((id) => setQty(Number(id), 0))}>
            <Trash2 />
            Vaciar
          </Button>
        </div>
        <div className="pos-cart-content" inert={busy}>
          {canDeliverService && canCheckout && !offlineCheckout && <ServiceOrderExit receiptSettings={receipt} onNotice={onNotice} onCashShift={onCashShift || (() => {})} canTakePayment={canTakeServicePayment} />}
          <div className="pos-lines">
            {lines.length ? (
              lines.map((p: any) => (
                <div className="pos-line" key={p.id}>
                  {p.image ? <img src={p.image} alt="" /> : <div>{p.name.slice(0, 1)}</div>}
                  <section>
                    <b>{p.name}</b>
                    <small>{linePrice(p) === 0 ? "Obsequio" : linePrice(p) < p.price ? `${money.format(linePrice(p))} · antes ${money.format(p.price)}` : money.format(p.price)}</small>
                    {p.serialized && <label>Identificadores de las unidades<textarea rows={2} value={serialInputs[p.id] || ""} onChange={event => setSerialInputs(current => ({ ...current, [p.id]: event.target.value }))} placeholder="Escanea o escribe uno por línea" /></label>}
                    <div className="pos-quantity">
                      <button aria-label={`Restar ${p.name}`} onClick={() => setQty(p.id, cart[p.id] - 1)}>
                        <Minus />
                      </button>
                      <span>{cart[p.id]}</span>
                      <button aria-label={`Sumar ${p.name}`} onClick={() => setQty(p.id, cart[p.id] + 1)}>
                        <Plus />
                      </button>
                    </div>
                  </section>
                  <div className="pos-line-price">
                    <strong>{money.format(linePrice(p) * cart[p.id])}</strong>
                    {canAdjustPrice && <button className="pos-edit-price" onClick={() => openPriceEditor(p)} aria-label={`Editar precio de ${p.name}`}><Pencil /></button>}
                  </div>
                  {editingPriceFor === p.id && (
                    <div className="pos-price-editor">
                      <label>Precio final por unidad
                        <input inputMode="numeric" value={moneyInput(editingPrice)} onChange={(event) => setEditingPrice(event.target.value.replace(/\D/g, ""))} placeholder="$ 0" autoFocus />
                      </label>
                      {canSeeCosts && Number(editingPrice) < Number(p.cost) && <small className="pos-below-cost">Precio por debajo del costo.</small>}
                      <div>
                        <Button size="sm" variant="outline" onClick={() => setEditingPriceFor(null)}>Cancelar</Button>
                        <Button size="sm" onClick={() => savePrice(p)}><Tag />Guardar</Button>
                        <Button size="sm" className="pos-gift" onClick={() => { setCartPrice(p.id, 0); setEditingPriceFor(null); }}><Gift />Obsequio</Button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            ) : (
              <div className="pos-empty">
                <Barcode />
                <p>{products.length ? "Escanea o agrega un producto para iniciar la venta." : "Aquí aparecerán los productos de la venta."}</p>
              </div>
            )}
          </div>
          <div className="pos-summary">
            <label className="pos-invoice">
              <Switch checked={autoPrint} onCheckedChange={setAutoPrint} />
              <FileText />
              Imprimir recibo automáticamente
            </label>
            {lastReceipt && (
              <Button variant="outline" className="pos-print" onClick={printReceipt}>
                <FileText />
                Imprimir último recibo
              </Button>
            )}
            <div>
              <span>{originalTotal > total ? "Subtotal original" : "Subtotal"}</span>
              <b>{money.format(originalTotal)}</b>
            </div>
            {originalTotal > total && <div><span>Descuento aplicado</span><b>−{money.format(originalTotal - total)}</b></div>}
            <div>
              <span>Productos</span>
              <b>{lines.reduce((sum: number, p: any) => sum + cart[p.id], 0)} uds</b>
            </div>
            <div className="pos-payments">
              {[
                ["Efectivo", WalletCards],
                ["Tarjeta", CreditCard],
                ["Transferencia", ReceiptText],
              ].map(([name, Icon]: any) => (
                <button key={name} className={paymentMode === 'single' && payment === name ? "active" : ""} onClick={() => { setPaymentMode('single'); setPayment(name); }}>
                  <Icon />
                  {name}
                </button>
              ))}
            </div>
            <button className={`pos-split-toggle ${paymentMode === 'split' ? 'active' : ''}`} aria-expanded={paymentMode === "split"} onClick={() => setPaymentMode(old => old === 'split' ? 'single' : 'split')}>
              <WalletCards /> Pago dividido
            </button>
            {paymentMode === 'split' && (
              <div className="pos-split-payments">
                <b>Divide el total</b>
                {['Efectivo', 'Tarjeta', 'Transferencia'].map((method) => (
                  <label key={method}><span>{method}</span><input inputMode="numeric" value={moneyInput(splitPayments[method])} onChange={(event) => setSplitPayments(old => ({ ...old, [method]: event.target.value.replace(/\D/g, '') }))} placeholder="$ 0" /><button type="button" disabled={splitRemaining <= 0} onClick={() => setSplitPayments(old => ({ ...old, [method]: String(Number(old[method] || 0) + splitRemaining) }))}>Completar restante</button></label>
                ))}
                <p className={splitRemaining === 0 ? 'complete' : splitRemaining < 0 ? 'over' : ''}>{splitRemaining === 0 ? 'Total completo' : splitRemaining > 0 ? `Faltan ${money.format(splitRemaining)}` : `Sobran ${money.format(Math.abs(splitRemaining))}`}</p>
              </div>
            )}
          </div>
            {cashRequired && <section className="pos-cash-calculator">
              <label htmlFor="pos-cash-tendered">Efectivo recibido</label>
              <input id="pos-cash-tendered" inputMode="numeric" value={moneyInput(cashTendered)} onChange={event => {
                const digits = event.target.value.replace(/\D/g, '');
                if (Number.isSafeInteger(Number(digits))) setCashTendered(digits);
              }} onKeyDown={event => { if (event.key === 'Enter' && !event.repeat) void complete(); }}/>
              <div><button onClick={() => setCashTendered(String(total))}>Pago exacto</button>{suggestions.map(value => <button key={value} onClick={() => setCashTendered(String(value))}>{money.format(value)}</button>)}</div>
              <div className={cashMissing ? "pos-cash-result is-missing" : "pos-cash-result"} role="status">
                <span>{cashMissing ? "Dinero faltante" : "Cambio"}</span>
                <strong>{money.format(cashMissing || cashDifference)}</strong>
              </div>
            </section>}
        </div>
        <div className="pos-checkout-footer">
          {requiresManualConfirmation && <label className="tech-offline-confirm">
            <input type="checkbox" checked={manualPaymentConfirmed} onChange={event => setManualPaymentConfirmed(event.target.checked)} />
            <span>Comprobé el pago en el medio externo. Este registro manual no implica una verificación bancaria de DitaPOS.</span>
          </label>}
          <div className="pos-total"><span>Total</span><strong>{money.format(total)}</strong></div>
          <Button className="pos-charge" disabled={busy || !canCheckout || !cashOpen || !lines.length || invalidSplit || missingUnit || (requiresManualConfirmation && !manualPaymentConfirmed) || cashMissing > 0} onClick={() => void complete()}>
            <ShoppingCart />
            {busy ? "Registrando…" : cashOpen ? `${offlineCheckout ? "Guardar venta offline" : "Cobrar"} ${money.format(total)}` : "Abre caja para cobrar"}
          </Button>
        </div>
      </aside>
      {lines.length > 0 && !cartInView && !receiptOpen && (
        <button
          className="mobile-cart-dock"
          aria-controls="pos-cart"
          onClick={() => {
            cartRef.current?.focus({ preventScroll: true });
            cartRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
          }}
        >
          <span>
            <ShoppingCart />
            {lines.reduce((sum: number, p: any) => sum + cart[p.id], 0)} uds
          </span>
          <b>{money.format(total)}</b>
          <small>Ver carrito</small>
        </button>
      )}
      {receiptOpen && lastReceipt && (
        <div className="pos-receipt-backdrop" onMouseDown={closeReceipt}>
          <section className={`pos-receipt print-receipt pos-paper-${receipt.paper}`} role="dialog" aria-modal="true" aria-label="Recibo de venta" onMouseDown={(event) => event.stopPropagation()}>
            <button className="pos-close print-hide" onClick={closeReceipt} aria-label="Cerrar recibo">
              <X />
            </button>
            <header className="thermal-receipt-header">
              {receipt.logo && <img className="pos-receipt-logo" src={receipt.logo} alt="" />}
              <b>{receipt.businessName}</b>
              {(receipt.address || receipt.phone || receipt.email || receipt.taxId) && <div className="thermal-receipt-business">{receipt.address && <span>{receipt.address}</span>}{receipt.phone && <span>Tel. {demoDocumentPhone(receipt.phone)}</span>}{receipt.email && <span>{demoDocumentEmail(receipt.email)}</span>}{receipt.taxId && <span>NIT {receipt.taxId}</span>}</div>}
              <h2>Comprobante de venta</h2>
              {lastReceipt.number && <p>{lastReceipt.number}</p>}
            </header>
            <div className="thermal-receipt-meta">
              <p>
                <span>Fecha</span>
                <b>{lastReceipt.date.toLocaleDateString("es-CO")}</b>
              </p>
              <p>
                <span>Hora</span>
                <b>
                  {lastReceipt.date.toLocaleTimeString("es-CO", {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </b>
              </p>
              <p>
                <span>Pago</span>
                <b>{lastReceipt.payment}</b>
              </p>
              {lastReceipt.paymentBreakdown && Object.entries(lastReceipt.paymentBreakdown).filter(([, amount]: any) => Number(amount) > 0).map(([method, amount]: any) => <p key={method}><span>{method}</span><b>{money.format(Number(amount))}</b></p>)}
            </div>
            <div className="thermal-receipt-items">
              <div className="thermal-receipt-columns">
                <span>Producto</span>
                <span>Cant. × precio</span>
                <span>Total</span>
              </div>
              {lastReceipt.lines.map((line: any) => (
                <article key={line.id}>
                  <b>{line.name}</b>{line.units?.map((unit: any) => <small key={unit.identifier}>{unit.identifier}{unit.secondaryIdentifier ? " / " + unit.secondaryIdentifier : ""}</small>)}
                  <div>
                    <span>
                      {line.qty} × {line.isGift ? "Obsequio" : money.format(line.price)}
                    </span>
                    <strong>{line.isGift ? "$ 0" : money.format(line.qty * line.price)}</strong>
                  </div>
                </article>
              ))}
            </div>
            {receiptDiscount > 0 && <div className="pos-receipt-discount"><span>Subtotal original {money.format(lastReceipt.total + receiptDiscount)}</span><span>Descuento −{money.format(receiptDiscount)}</span></div>}
            <div className="thermal-receipt-total">
              <span>Total</span>
              <strong>{money.format(lastReceipt.total)}</strong>
            </div>
            {receipt.warranty && <section className="thermal-receipt-policy"><p>{receipt.warranty}</p></section>}
            <footer className="thermal-receipt-footer">
              <p>{receipt.thankYou}</p>
              <small>Conserve este comprobante.</small>
            </footer>
            <p className="receipt-screen-help print-hide">Presiona Enter para imprimir o Esc para cerrar.</p>
            <Button className="print-hide" onClick={printReceipt}>
              <FileText />
              Imprimir recibo
            </Button>
          </section>
        </div>
      )}
    </div>
  );
}
