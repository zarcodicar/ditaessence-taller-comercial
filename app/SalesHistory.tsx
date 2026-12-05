"use client";

import { demoDocumentPhone } from './demo-privacy';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Banknote, ChevronLeft, ChevronRight, CircleOff, CreditCard, Download, Eye, Gift, Printer, ReceiptText, Search, WalletCards, X } from "lucide-react";
import { DateRangePicker } from "./DateRangePicker";
import { DEFAULT_RECEIPT_SETTINGS, receiptSettings as normalizeReceiptSettings, type ReceiptSettings } from "./receipt-settings";
import { hasDescriptiveVoidReason, MIN_VOID_REASON } from "./sale-void-reason";
import "./sales-history.css";

type SaleItem = {
  id: number | string;
  name: string;
  qty: number;
  price: number;
  originalPrice?: number;
  discount?: number;
  barcode?: string;
  sku?: string;
  units?: { identifier: string; secondaryIdentifier?: string }[];
};

export type HistorySale = {
  number: string;
  date?: string;
  createdAt?: string;
  actorName?: string;
  payment?: string;
  paymentVerification?: 'cash' | 'manual';
  paymentBreakdown?: Record<string, number>;
  total: number;
  items?: SaleItem[];
  status?: string;
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
  voidAdjustment?: {
    amountsByMethod?: Record<string, number>;
    previouslyReturned?: number;
    cashStatus?: "registered" | "unassigned" | "insufficient" | "not_applicable";
    missingItems?: { id: string; name: string; qty: number }[];
  };
  cashTendered?: number;
  change?: number;
};

type Props = {
  initialSale?: string;
  sales: HistorySale[];
  products?: { id: number | string; sku?: string; barcode?: string }[];
  canVoid?: boolean;
  canExport?: boolean;
  onVoid?: (sale: HistorySale, reason: string, returnedPhysically?: boolean) => Promise<boolean | void>;
  receiptSettings?: ReceiptSettings;
};

const money = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });
const dayFormat = new Intl.DateTimeFormat("es-CO", { dateStyle: "medium" });
const timeFormat = new Intl.DateTimeFormat("es-CO", { timeStyle: "short" });
const PAGE_SIZE = 25;
const isVoided = (sale: HistorySale) => sale.status === "voided";
const normalizeSearch = (value: string) => value.trim().toLocaleLowerCase("es").normalize("NFD").replace(/\p{Diacritic}/gu, "");
const paymentIcons = {
  Efectivo: Banknote,
  Tarjeta: CreditCard,
  Transferencia: WalletCards,
  "Pago dividido": WalletCards,
  Obsequio: Gift,
};

function saleDate(sale: HistorySale) {
  const instant = sale.createdAt ? new Date(sale.createdAt) : null;
  if (instant && Number.isFinite(instant.getTime())) return { day: dayFormat.format(instant), time: timeFormat.format(instant) };
  const day = sale.date ? new Date(sale.date + "T12:00:00") : null;
  return { day: day && Number.isFinite(day.getTime()) ? dayFormat.format(day) : "Sin registro", time: "" };
}

function paymentParts(sale: HistorySale) {
  return Object.entries(sale.paymentBreakdown ?? {}).filter(([, amount]) => Number(amount) > 0);
}

function csvCell(value: string | number | undefined) {
  let text = String(value ?? "");
  if (typeof value === "string" && /^[\s\uFEFF]*[=+\-@\t\r\n]/u.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

function exportSales(sales: HistorySale[]) {
  const headings = ["Comprobante", "Fecha", "Fecha y hora registrada", "Responsable", "Estado", "Pago", "Efectivo", "Tarjeta", "Transferencia", "Total original (COP)", "Efectivo recibido (COP)", "Cambio (COP)", "Anulada por", "Fecha y hora de anulación", "Motivo"];
  const rows = sales.map(sale => [
    sale.number, sale.date, sale.createdAt, sale.actorName, isVoided(sale) ? "Anulada" : "Vigente",
    sale.payment, sale.paymentBreakdown?.Efectivo, sale.paymentBreakdown?.Tarjeta, sale.paymentBreakdown?.Transferencia,
    sale.total, sale.cashTendered, sale.change, sale.voidedBy, sale.voidedAt, sale.voidReason,
  ]);
  const content = [headings, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "historial-ventas.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Payment({ payment }: { payment?: string }) {
  const Icon = payment ? paymentIcons[payment as keyof typeof paymentIcons] || ReceiptText : ReceiptText;
  return <span className="history-payment"><Icon aria-hidden="true" />{payment || "Sin registro"}</span>;
}

function SaleStatus({ sale }: { sale: HistorySale }) {
  return <span className={"history-status" + (isVoided(sale) ? " is-voided" : "")}>{isVoided(sale) ? "Anulada" : "Vigente"}</span>;
}

export function SalesHistory({ initialSale, sales, products, canVoid = false, canExport = true, onVoid, receiptSettings = DEFAULT_RECEIPT_SETTINGS }: Props) {
  const receipt = normalizeReceiptSettings(receiptSettings);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [query, setQuery] = useState("");
  const [payment, setPayment] = useState("");
  const [responsible, setResponsible] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [rangeKey, setRangeKey] = useState(0);
  const [selection, setSelection] = useState<{ number: string; mode: "detail" | "receipt" } | null>(initialSale ? {number:initialSale,mode:"detail"} : null);
  const [voidPrompt, setVoidPrompt] = useState(false);
  const [physicalReturn, setPhysicalReturn] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [voiding, setVoiding] = useState(false);
  const requestPending = useRef(false);

  const history = useMemo(() => {
    const oldCodes = new Map(products?.map(product => [String(product.id), [product.barcode, product.sku].filter(Boolean).join(" ")]));
    return sales.map(sale => ({
      sale,
      date: sale.date || sale.createdAt?.slice(0, 10) || "",
      sortTime: Date.parse(sale.createdAt || sale.date || "") || 0,
      terms: normalizeSearch([sale.number, ...(sale.items || []).map(item => [
        item.name, item.barcode, item.sku, !item.barcode && !item.sku ? oldCodes.get(String(item.id)) : "",
      ].filter(Boolean).join(" "))].join(" ")),
    })).sort((a, b) => b.sortTime - a.sortTime || b.sale.number.localeCompare(a.sale.number, "es", { numeric: true }));
  }, [sales, products]);

  const { methods, employees } = useMemo(() => ({
    methods: [...new Set(sales.flatMap(sale => sale.payment ? [sale.payment] : []))].sort(),
    employees: [...new Set(sales.flatMap(sale => sale.actorName ? [sale.actorName] : []))].sort((a, b) => a.localeCompare(b, "es")),
  }), [sales]);

  const { filtered, valid, total, annulled } = useMemo(() => {
    const terms = normalizeSearch(query).split(/\s+/u).filter(Boolean);
    const filtered: HistorySale[] = [];
    let valid = 0, total = 0, annulled = 0;
    for (const entry of history) {
      const sale = entry.sale;
      if ((from && (!entry.date || entry.date < from)) || (to && (!entry.date || entry.date > to))) continue;
      if (payment && sale.payment !== payment) continue;
      if (responsible && sale.actorName !== responsible) continue;
      const voided = isVoided(sale);
      if (status && status !== (voided ? "voided" : "active")) continue;
      if (!terms.every(term => entry.terms.includes(term))) continue;
      filtered.push(sale);
      if (voided) annulled += 1;
      else { valid += 1; total += Number(sale.total) || 0; }
    }
    return { filtered, valid, total, annulled };
  }, [history, from, to, query, payment, responsible, status]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const offset = (currentPage - 1) * PAGE_SIZE;
  const rows = filtered.slice(offset, offset + PAGE_SIZE);
  const current = selection ? sales.find(sale => sale.number === selection.number) : undefined;
  const hasFilters = Boolean(from || to || query || payment || responsible || status);

  function changeFilter(set: (value: string) => void, value: string) {
    set(value);
    setPage(1);
  }

  function clearFilters() {
    setFrom(""); setTo(""); setQuery(""); setPayment(""); setResponsible(""); setStatus(""); setPage(1);
    setRangeKey(key => key + 1);
  }

  function showSale(sale: HistorySale, mode: "detail" | "receipt") {
    setVoidPrompt(false);
    setError("");
    setSelection({ number: sale.number, mode });
  }

  function closeDialog() {
    if (!requestPending.current) setSelection(null);
  }

  async function confirmVoid(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || !canVoid || !onVoid || isVoided(current) || !hasDescriptiveVoidReason(reason) || requestPending.current) return;
    requestPending.current = true;
    setVoiding(true);
    setError("");
    try {
      if (await onVoid(current, reason.trim(), physicalReturn) === false) throw new Error("No se pudo anular la venta.");
      setVoidPrompt(false);
      setReason("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "No se pudo anular la venta.");
    } finally {
      requestPending.current = false;
      setVoiding(false);
    }
  }

  return (
    <section className="sales-ledger" aria-labelledby="sales-ledger-title">
      <header className="history-heading">
        <div><h2 id="sales-ledger-title">Ventas</h2><p>Consulta las transacciones y sus comprobantes.</p></div>
        {canExport && <button className="history-button" type="button" disabled={!filtered.length} onClick={() => exportSales(filtered)}><Download aria-hidden="true" />Exportar CSV</button>}
      </header>
      <dl className="history-totals" aria-label="Resumen de ventas filtradas">
        <div><dt>{valid === 1 ? "Venta vigente" : "Ventas vigentes"}</dt><dd>{valid}</dd></div>
        <div><dt>Importe vigente</dt><dd>{money.format(total)}</dd></div>
        <div><dt>{annulled === 1 ? "Venta anulada" : "Ventas anuladas"}</dt><dd>{annulled}</dd></div>
      </dl>
      <div className="history-filters">
        <label className="history-search"><span>Buscar ventas</span><span className="history-search-box"><Search aria-hidden="true" /><input value={query} onChange={event => changeFilter(setQuery, event.target.value)} placeholder="Comprobante, producto o código" /></span></label>
        <DateRangePicker key={rangeKey} from={from} to={to} onFromChange={value => changeFilter(setFrom, value)} onToChange={value => changeFilter(setTo, value)} />
        <label>Método de pago<select value={payment} onChange={event => changeFilter(setPayment, event.target.value)}><option value="">Todos</option>{methods.map(method => <option key={method} value={method}>{method}</option>)}</select></label>
        <label>Responsable<select value={responsible} onChange={event => changeFilter(setResponsible, event.target.value)}><option value="">Todos</option>{employees.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
        <label>Estado<select value={status} onChange={event => changeFilter(setStatus, event.target.value)}><option value="">Todos</option><option value="active">Vigente</option><option value="voided">Anulada</option></select></label>
        <button className="history-button history-clear" type="button" disabled={!hasFilters} onClick={clearFilters}>Limpiar filtros</button>
      </div>
      {rows.length ? <div className="history-results">
        <table className="history-table" aria-label="Transacciones">
          <thead><tr><th scope="col">Comprobante</th><th scope="col">Fecha</th><th scope="col">Responsable</th><th scope="col">Pago</th><th scope="col">Estado</th><th scope="col" className="history-total-cell">Importe total</th><th scope="col">Acciones</th></tr></thead>
          <tbody>{rows.map(sale => {
            const date = saleDate(sale);
            const items = sale.items?.length ?? 0;
            return <tr key={sale.number}>
              <td data-label="Comprobante"><strong>{sale.number}</strong><small>{items} {items === 1 ? "producto" : "productos"}</small></td>
              <td data-label="Fecha">{date.day}{date.time && <small>{date.time}</small>}</td>
              <td data-label="Responsable">{sale.actorName || "Sin registro"}</td>
              <td data-label="Pago"><Payment payment={sale.payment} />{sale.paymentVerification === "manual" && <small>Registro manual</small>}</td>
              <td data-label="Estado"><SaleStatus sale={sale} /></td>
              <td className="history-total-cell" data-label="Importe total"><strong>{money.format(sale.total)}</strong></td>
              <td className="history-row-actions">
                <button className="history-button" type="button" onClick={() => showSale(sale, "detail")} aria-label={"Detalle de " + sale.number}><Eye aria-hidden="true" />Detalle</button>
                <button className="history-button history-icon-button" type="button" onClick={() => showSale(sale, "receipt")} aria-label={"Comprobante de " + sale.number} title="Ver comprobante"><ReceiptText aria-hidden="true" /></button>
              </td>
            </tr>;
          })}</tbody>
        </table>
        <footer className="history-pagination">
          <span aria-live="polite">{offset + 1}–{offset + rows.length} de {filtered.length} {filtered.length === 1 ? "venta" : "ventas"}</span>
          {pages > 1 && <nav aria-label="Paginación de ventas">
            <button type="button" className="history-button history-icon-button" onClick={() => setPage(currentPage - 1)} disabled={currentPage <= 1} aria-label="Página anterior"><ChevronLeft aria-hidden="true" /></button>
            <span>Página {currentPage} de {pages}</span>
            <button type="button" className="history-button history-icon-button" onClick={() => setPage(currentPage + 1)} disabled={currentPage >= pages} aria-label="Página siguiente"><ChevronRight aria-hidden="true" /></button>
          </nav>}
        </footer>
      </div> : <p className="history-empty">{hasFilters ? "No hay ventas que coincidan con los filtros." : "Todavía no hay ventas registradas."}</p>}
      {current && selection && <SalesDialog receipt={selection.mode === "receipt"} onClose={closeDialog} busy={voiding}>
        {selection.mode === "receipt" ? <SaleReceipt sale={current} receipt={receipt} onBack={() => showSale(current, "detail")} /> : <>
          <SaleDetail sale={current} />
          {voidPrompt ? <form className="history-void-form" onSubmit={confirmVoid}>
            <h3>Anular venta</h3><p>La venta quedará registrada como anulada. Se ajustarán las existencias y los saldos pendientes. Los pagos electrónicos requieren su propia gestión.</p>
            <label>Motivo de anulación<textarea autoFocus required aria-describedby="sale-void-reason-help" maxLength={500} rows={3} value={reason} onChange={event => setReason(event.target.value)} /></label>
            <small id="sale-void-reason-help">Explica qué ocurrió. Escribe al menos {MIN_VOID_REASON} letras o números.</small>
            {current.items?.some(item => item.units?.length) && <label><input type="checkbox" checked={physicalReturn} required onChange={event => setPhysicalReturn(event.target.checked)} /> Confirmo que todas las unidades identificadas volvieron físicamente al inventario.</label>}
            {error && <p role="alert" className="history-error">{error}</p>}
            <div className="history-dialog-actions"><button className="history-button" type="button" disabled={voiding} onClick={() => setVoidPrompt(false)}>Cancelar</button><button className="history-button history-danger" type="submit" disabled={!hasDescriptiveVoidReason(reason) || voiding}>{voiding ? "Anulando…" : "Confirmar anulación"}</button></div>
          </form> : <div className="history-dialog-actions">
            {canVoid && onVoid && !isVoided(current) && <button type="button" className="history-button history-danger" onClick={() => { setReason(""); setError(""); setPhysicalReturn(false); setVoidPrompt(true); }}><CircleOff aria-hidden="true" />Anular venta</button>}
            <button type="button" className="history-button history-primary" onClick={() => showSale(current, "receipt")}><ReceiptText aria-hidden="true" />Ver comprobante</button>
          </div>}
        </>}
      </SalesDialog>}
    </section>
  );
}

function SalesDialog({ receipt, children, onClose, busy }: { receipt: boolean; children: ReactNode; onClose: () => void; busy: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(<dialog ref={ref} className={"history-dialog" + (receipt ? " history-receipt-dialog" : "")} aria-labelledby="history-dialog-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="history-dialog-header print-hide">
      <h2 id="history-dialog-title">{receipt ? "Vista de impresión" : "Detalle de venta"}</h2>
      <button type="button" className="history-button history-icon-button" aria-label="Cerrar" disabled={busy} onClick={onClose}><X aria-hidden="true" /></button>
    </div>
    {children}
  </dialog>, document.body);
}

function SaleDetail({ sale }: { sale: HistorySale }) {
  const date = saleDate(sale);
  const parts = paymentParts(sale);
  const annulmentDate = sale.voidedAt ? saleDate({ ...sale, date: undefined, createdAt: sale.voidedAt }) : null;
  return <div className="history-detail">
    <header><strong>{sale.number}</strong><SaleStatus sale={sale} /></header>
    <dl className="history-detail-meta">
      <div><dt>Fecha</dt><dd>{date.day}</dd></div>
      <div><dt>Hora</dt><dd>{date.time || "Sin registro"}</dd></div>
      <div><dt>Responsable</dt><dd>{sale.actorName || "Sin registro"}</dd></div>
      <div><dt>Pago</dt><dd><Payment payment={sale.payment} />{sale.paymentVerification === "manual" && <small>Registrado manualmente, sin verificación bancaria de DitaPOS.</small>}</dd></div>
    </dl>
    {isVoided(sale) && <section className="history-void-info">
      <h3>Anulación</h3>
      {sale.voidReason && <p>{sale.voidReason}</p>}
      {(sale.voidedBy || sale.voidedAt) && <p>{[sale.voidedBy, annulmentDate && [annulmentDate.day, annulmentDate.time].filter(Boolean).join(" · ")].filter(Boolean).join(" · ")}</p>}
      {sale.voidAdjustment && <VoidAdjustment adjustment={sale.voidAdjustment} />}
    </section>}
    <h3>Productos</h3>
    <table className="history-table history-product-table" aria-label="Productos de la venta">
      <thead><tr><th scope="col">Producto</th><th scope="col">Cantidad</th><th scope="col">Precio original</th><th scope="col">Precio aplicado</th><th scope="col">Descuento</th><th scope="col">Importe</th></tr></thead>
      <tbody>{sale.items?.map((item, index) => <tr key={String(item.id) + "-" + index}>
        <td data-label="Producto"><strong>{item.name}</strong>{item.units?.map(unit => <small key={unit.identifier}>{unit.identifier}{unit.secondaryIdentifier ? " / " + unit.secondaryIdentifier : ""}</small>)}{(item.barcode || item.sku) && <small>{[...new Set([item.barcode, item.sku].filter(Boolean))].join(" · ")}</small>}</td>
        <td data-label="Cantidad">{item.qty}</td><td data-label="Precio original">{item.originalPrice == null ? "—" : money.format(item.originalPrice)}</td><td data-label="Precio aplicado">{money.format(item.price)}</td>
        <td data-label="Descuento">{item.discount == null ? "—" : money.format(item.discount * item.qty)}</td><td data-label="Importe"><strong>{money.format(item.price * item.qty)}</strong></td>
      </tr>)}</tbody>
    </table>
    <dl className="history-detail-payment">
      {parts.length > 1 && parts.map(([method, amount]) => <div key={method}><dt>{method}</dt><dd>{money.format(amount)}</dd></div>)}
      {sale.cashTendered != null && <div><dt>Efectivo recibido</dt><dd>{money.format(sale.cashTendered)}</dd></div>}
      {sale.change != null && <div><dt>Cambio</dt><dd>{money.format(sale.change)}</dd></div>}
      <div className="history-detail-total"><dt>Total de la transacción</dt><dd>{money.format(sale.total)}</dd></div>
    </dl>
  </div>;
}

function VoidAdjustment({ adjustment }: { adjustment: NonNullable<HistorySale["voidAdjustment"]> }) {
  const amounts = Object.entries(adjustment.amountsByMethod || {});
  const cashMessages = {
    registered: "Salida de efectivo registrada en caja.",
    unassigned: "Ajuste de efectivo pendiente: no había un turno abierto.",
    insufficient: "Ajuste de efectivo pendiente: el saldo de caja era insuficiente.",
    not_applicable: "",
  };
  const cashMessage = adjustment.cashStatus && cashMessages[adjustment.cashStatus];
  return <>
    {Boolean(amounts.length) && <dl className="history-detail-payment">
      {amounts.map(([method, amount]) => <div key={method}><dt>Ajuste · {method}</dt><dd>{money.format(amount)}</dd></div>)}
    </dl>}
    {Boolean(adjustment.previouslyReturned) && <p>Devoluciones previas: {money.format(adjustment.previouslyReturned!)}</p>}
    {cashMessage && <p>{cashMessage}</p>}
    {amounts.some(([method]) => method !== "Efectivo") && <p>La anulación registra el ajuste. Una devolución bancaria se gestiona por separado.</p>}
    {Boolean(adjustment.missingItems?.length) && <p>Existencias pendientes de restaurar: {adjustment.missingItems!.map(item => item.name + " × " + item.qty).join(", ")}.</p>}
  </>;
}
function SaleReceipt({ sale, receipt, onBack }: { sale: HistorySale; receipt: ReceiptSettings; onBack: () => void }) {
  const date = saleDate(sale);
  const items = sale.items || [];
  const parts = paymentParts(sale);
  const discount = items.reduce((sum, item) => sum + (item.discount ?? 0) * item.qty, 0);
  return <>
    <section className={"history-receipt sale-receipt print-receipt pos-paper-" + receipt.paper}>
      <header className="thermal-receipt-header">
        {receipt.logo && <img className="pos-receipt-logo" src={receipt.logo} alt="" />}
        <b>{receipt.businessName}</b>
        {(receipt.address || receipt.phone) && <div className="thermal-receipt-business">{receipt.address && <span>{receipt.address}</span>}{receipt.phone && <span>Tel. {demoDocumentPhone(receipt.phone)}</span>}</div>}
        <h2>Comprobante de venta</h2><p>{sale.number}</p>
        {isVoided(sale) && <strong className="history-printed-status">VENTA ANULADA</strong>}
      </header>
      <div className="thermal-receipt-meta">
        <p><span>Fecha</span><b>{date.day}</b></p>
        {date.time && <p><span>Hora</span><b>{date.time}</b></p>}
        {sale.payment && <p><span>Pago</span><b>{sale.payment}</b></p>}
        {sale.paymentVerification === "manual" && <p>Pago registrado manualmente</p>}
        {parts.length > 1 && parts.map(([method, amount]) => <p key={method}><span>{method}</span><b>{money.format(amount)}</b></p>)}
      </div>
      <div className="thermal-receipt-items">
        <div className="thermal-receipt-columns"><span>Producto</span><span>Cant. × precio</span><span>Total</span></div>
        {items.map((item, index) => <article key={String(item.id) + "-" + index}><b>{item.name}</b>{item.units?.map(unit => <small key={unit.identifier}>{unit.identifier}{unit.secondaryIdentifier ? " / " + unit.secondaryIdentifier : ""}</small>)}<div><span>{item.qty} × {money.format(item.price)}</span><strong>{money.format(item.qty * item.price)}</strong></div></article>)}
      </div>
      {discount > 0 && <div className="pos-receipt-discount"><span>Descuento −{money.format(discount)}</span></div>}
      <div className="thermal-receipt-total"><span>Total original</span><strong>{money.format(sale.total)}</strong></div>
      {receipt.warranty && <section className="thermal-receipt-policy"><p>{receipt.warranty}</p></section>}
      <footer className="thermal-receipt-footer"><p>{receipt.thankYou}</p><small>Conserve este comprobante.</small></footer>
    </section>
    <div className="history-dialog-actions print-hide">
      <button className="history-button" type="button" onClick={onBack}>Ver detalle</button>
      <button className="history-button history-primary" type="button" onClick={() => window.print()}><Printer aria-hidden="true" />Imprimir comprobante</button>
    </div>
  </>;
}
