'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownCircle, ArrowUpCircle, Banknote, ClipboardCheck, History, Laptop, LockKeyhole, PlusCircle, Printer, RefreshCw, UserRound, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useActionConfirmation } from './use-action-confirmation';
import { Switch } from '@/components/ui/switch';
import { cashCategories, cashDenominations } from './cash-settings';
import { DateRangePicker } from './DateRangePicker';

const money = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
type CashMovement = { id: number; type: 'in' | 'out'; amount: number; reason: string; actor_name: string; created_at: string; category?: string; reversal_of?: number; reversible?: boolean };
type Closure = { id: number; opening_amount: number; cash_sales: number; card_sales?: number; transfer_sales?: number; other_sales?: number; repair_cash_income?: number; repair_card_income?: number; repair_transfer_income?: number; sales_count?: number; units_sold?: number; cash_entries: number; cash_outs: number; expected_amount: number; counted_amount: number; difference: number; opened_by_name: string; opened_at: string; closed_by_name: string; closed_at: string; close_observation?: string; movements?: CashMovement[] | string };
type Props = { notificationReference?:string; notificationEntity?:string; canOpen?:boolean; canClose?:boolean; shift: any; paper?: '58mm' | '80mm' | 'A4'; canSeeFinancials?: boolean; canManageCash?: boolean; canRecordMovements?: boolean; onShiftChange: (shift: any) => void; onNotice?: (message: string) => void };
type ParkedShift = { id: number; opened_by_name: string; parked_at: string; park_reason: string };
type OfflineConflict = {
  clientId: string; reason: string; submittedAt: string; terminal: string; worker: string | null;
  sale: { occurredAt: string; total: number | null; items: { id: string; name: string; quantity: number | null; price: number | null }[] };
};
type Reconciliation = {
  shiftId: number; startedAt: string | null; parkedAt: string | null; pendingReview: boolean;
  terminals: { id: string; label: string; lastSeen: string; reconciled: boolean }[];
  conflicts?: OfflineConflict[];
};
type CloseResult = { receipt?: Closure | null; cashShift?: unknown };
type CashActionData = CloseResult & { error?: string; shift?: unknown; shifts?: ParkedShift[]; reconciliation?: Reconciliation };

async function cashAction(action: string, payload: Record<string, unknown> = {}) {
  const response = await fetch('/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...payload }),
  });
  return { ok: response.ok, data: await response.json() as CashActionData };
}

function closingResult(value: number) {
  if (value < 0) return { label: 'Faltante', style: 'shortage' };
  if (value > 0) return { label: 'Sobrante', style: 'surplus' };
  return { label: 'Caja cuadrada', style: 'balanced' };
}

export function CashManagement(props: Props) {
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [closures, setClosures] = useState<Closure[]>([]); const [loading, setLoading] = useState(false); const [historyError, setHistoryError] = useState('');
  const loadClosures = useCallback(async () => {
    if (!props.canManageCash) return;
    setLoading(true); setHistoryError('');
    try {
      const response = await fetch(`/api/auth?resource=cash-closures&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'No fue posible cargar los cierres.');
      setClosures(data.closures || []);
    } catch (error: any) { setHistoryError(error.message || 'No fue posible cargar los cierres.'); } finally { setLoading(false); }
  }, [from, props.canManageCash, to]);
  useEffect(() => { void loadClosures(); }, [loadClosures]);
  return <section className="cash-module"><CashOperations {...props} onClosed={loadClosures} />{props.canManageCash && <CashClosuresHistory reference={props.notificationReference} entity={props.notificationEntity} paper={props.paper} from={from} to={to} onFromChange={setFrom} onToChange={setTo} closures={closures} loading={loading} error={historyError} onRefresh={loadClosures} />}</section>;
}

function CashOperations({ shift, paper, canOpen, canClose, canSeeFinancials, canManageCash, canRecordMovements, onShiftChange, onNotice, onClosed }: Props & { onClosed: () => Promise<void> }) {
  const { ask, confirmation } = useActionConfirmation();
  const [opening, setOpening] = useState('');
  const [amount, setAmount] = useState('');
  const [type, setType] = useState<'in' | 'out'>('in');
  const [category, setCategory] = useState('');
  const [reason, setReason] = useState('');
  const [actual, setActual] = useState('');
  const [observation, setObservation] = useState('');
  const [count, setCount] = useState<Record<number, number>>({});
  const [useCounter, setUseCounter] = useState(false);
  const [reversal, setReversal] = useState<number | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [receipt, setReceipt] = useState<Closure | null>(null);

  const [finished, setFinished] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  const [parkedShifts, setParkedShifts] = useState<ParkedShift[]>([]);
  const [parkedError, setParkedError] = useState('');
  const [reconciliation, setReconciliation] = useState<Reconciliation | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const moneyInput = (value: string) => value ? Number(value).toLocaleString('es-CO') : '';
  const digits = (value: string) => value.replace(/\D/g, '').slice(0, 10);
  const initial = Number(shift?.opening_amount || 0);
  const cash = Number(shift?.cash_sales || 0);
  const card = Number(shift?.card_sales || 0);
  const transfer = Number(shift?.transfer_sales || 0);
  const repairs = Number(shift?.repair_cash_income || 0);
  const entries = Number(shift?.cash_entries || 0);
  const outs = Number(shift?.cash_outs || 0);
  const expected = initial + cash + repairs + entries - outs;
  const moves: CashMovement[] = shift?.movements || [];
  const counted = useCounter ? cashDenominations.reduce((sum, value) => sum + value * (count[value] || 0), 0) : Number(actual);
  const hasCount = useCounter ? Object.keys(count).length > 0 : actual !== '';
  const difference = counted - expected;
  const needsObservation = !canSeeFinancials || difference !== 0;

  const loadParked = useCallback(async () => {
    if (!canManageCash) return;
    try {
      const { ok, data } = await cashAction('cash-parked-shifts');
      if (!ok) throw new Error(data.error);
      setParkedShifts(data.shifts || []);
      setParkedError('');
    } catch (error) {
      setParkedError(error instanceof Error ? error.message : 'No fue posible cargar los turnos resguardados.');
    }
  }, [canManageCash]);
  useEffect(() => { void loadParked(); }, [loadParked]);

  async function send(action: string, payload: Record<string, unknown> = {}) {
    if (inFlight.current) return null;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const { ok, data } = await cashAction(action, payload);
      if (!ok && data.reconciliation) {
        setReconciliation(data.reconciliation);
        if (shift && Number(shift.id) === data.reconciliation.shiftId) {
          onShiftChange({ ...shift, reconciliationStartedAt: data.reconciliation.startedAt });
        }
        return null;
      }
      if (!ok) throw new Error(data.error);
      return data;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'No fue posible actualizar la caja.');
      return null;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function saveMovement(event: React.FormEvent) {
    event.preventDefault();
    const action = reversal === null ? 'record-cash-movement' : 'reverse-cash-movement';
    const form = reversal === null ? { type, category, amount: Number(amount), reason } : { movementId: reversal, reason: reversalReason };
    const payload = { ...form, shiftId: shift.id };
    const key = JSON.stringify([action, payload]);
    if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
    const result = await send(action, { ...payload, requestId: attempt.current.id });
    if (!result) return;
    attempt.current = null;
    onShiftChange(result.shift);
    setAmount('');
    setReason('');
    setReversal(null);
    setReversalReason('');
    onNotice?.('Movimiento de caja registrado.');
  }

  async function close(event: React.FormEvent) {
    event.preventDefault();
    if (!hasCount || (needsObservation && !observation.trim()) || inFlight.current) return;
    if (!await ask({ title: 'Confirmar cierre de caja', description: 'Se registrarán ' + money.format(counted) + ' de efectivo contado.', label: 'Cerrar caja' })) return;
    const result = await send('close-cash', { shiftId: shift.id, countedAmount: counted, observation });
    if (!result) return;
    finishClosing(result);
  }

  function finishClosing(result: CloseResult, parked = false) {
    setReceipt(result.receipt || null);
    setShowReceipt(Boolean(result.receipt));
    setFinished(true);
    setReconciliation(null);
    onShiftChange(result.cashShift);
    if (!parked) {
      setActual('');
      setObservation('');
      setCount({});
      setUseCounter(false);
    }
    void onClosed();
    void loadParked();
    onNotice?.('Caja cerrada. El conteo quedó registrado.');
  }

  async function showReconciliation(shiftId: number) {
    const result = await send('cash-reconciliation-status', { shiftId });
    if (result?.reconciliation) setReconciliation(result.reconciliation);
  }

  const parkedPanel = canManageCash && (parkedShifts.length > 0 || parkedError) && <section className="cash-panel cash-offline-parked">
    <h3>Turnos resguardados</h3>
    {parkedError && <p role="alert" className="cash-error">{parkedError} <Button type="button" variant="outline" onClick={() => void loadParked()}>Reintentar</Button></p>}
    {parkedShifts.map(item => <article key={item.id} className="cash-offline-row">
      <div><b>Turno #{item.id} · {item.opened_by_name}</b><p>{item.park_reason}</p><small>Resguardado el {cashTime(item.parked_at)}</small></div>
      <Button type="button" variant="outline" disabled={busy} onClick={() => void showReconciliation(Number(item.id))}>Consultar conciliación</Button>
    </article>)}
  </section>;

  const reconciliationDialog = reconciliation && <CashOfflineReconciliation
    key={reconciliation.shiftId} value={reconciliation} owner={Boolean(canManageCash)}
    onUpdate={setReconciliation} onClose={() => setReconciliation(null)}
    onParked={() => {
      setReconciliation(null);
      onShiftChange(null);
      setActual('');
      setObservation('');
      setCount({});
      onNotice?.('Turno resguardado. Su historial y las operaciones pendientes se conservan.');
      void loadParked();
    }}
    onClosed={result => finishClosing(result, true)}
  />;

  const alert = error && <p className="cash-error" role="alert">{error}</p>;
  const closedReceipt = receipt && showReceipt && <CashCloseReceipt receipt={receipt} paper={paper} onClose={() => setShowReceipt(false)} />;
  if (!shift) return <><section className="cash-center cash-center-compact">
    {finished ? <section className="cash-closed"><LockKeyhole /><h2>Caja cerrada</h2><p>El conteo quedó registrado.</p>
      {receipt && <Button variant="outline" onClick={() => setShowReceipt(true)}><Printer />Ver comprobante</Button>}
      <Button onClick={() => { setFinished(false); setOpening(''); }}>Abrir nuevo turno</Button>
      {closedReceipt}
    </section> : <form className="cash-open" onSubmit={async event => {
      event.preventDefault();
      if (opening === '' || canOpen===false) return;
      const result = await send('open-cash', { openingAmount: Number(opening) });
      if (result) { onShiftChange(result.shift); setOpening(''); }
    }}>
      <Banknote /><h2>Apertura de caja</h2><p>Registra el efectivo con el que inicia el turno.</p>
      <label>Fondo inicial<input inputMode="numeric" value={moneyInput(opening)} onChange={event => setOpening(digits(event.target.value))} placeholder="$ 0" required /></label>
      {alert}<Button type="submit" disabled={busy || opening === '' || canOpen===false}><PlusCircle />Abrir caja</Button>
    </form>}
  </section>{parkedPanel}{reconciliationDialog}</>;

  return <section className="cash-view">
    <div className="cash-heading"><div><h2>Caja principal · {shift.reconciliationStartedAt ? 'En conciliación' : 'Turno abierto'}</h2><p>{shift.opened_by_name} · {cashTime(shift.opened_at)}</p></div>
      {canClose && <Button variant="outline" onClick={() => shift.reconciliationStartedAt ? void showReconciliation(Number(shift.id)) : document.getElementById('cash-close')?.scrollIntoView({ block: 'start' })}><LockKeyhole />{shift.reconciliationStartedAt ? 'Consultar conciliación' : 'Ir al cierre'}</Button>}
    </div>
    {canSeeFinancials ? <>
      <section className="cash-overview"><h3>Control de efectivo</h3><div className="cash-expected"><Banknote /><div><span>Efectivo esperado</span><strong>{money.format(expected)}</strong></div></div><dl>
        <dt>Fondo inicial</dt><dd>{money.format(initial)}</dd><dt>Ventas en efectivo</dt><dd>{money.format(cash)}</dd><dt>Reparaciones en efectivo</dt><dd>{money.format(repairs)}</dd>
        <dt className="cash-positive">Entradas</dt><dd className="cash-positive">+ {money.format(entries)}</dd><dt className="cash-negative">Salidas</dt><dd className="cash-negative">− {money.format(outs)}</dd>
      </dl></section>
      <section className="cash-overview"><h3>Ventas del turno</h3><div className="cash-sales-total"><span>Total vendido</span><strong>{money.format(cash + card + transfer + Number(shift.other_sales || 0))}</strong></div>
        <dl><dt>Efectivo</dt><dd>{money.format(cash)}</dd><dt>Tarjeta</dt><dd>{money.format(card)}</dd><dt>Transferencia</dt><dd>{money.format(transfer)}</dd></dl>
      </section>
    </> : <section className="cash-worker-card"><LockKeyhole /><div><h3>Conteo ciego</h3><p>Registra el efectivo contado. El propietario podrá consultar el cuadre.</p></div></section>}
    {alert}
    <div className="cash-grid">
      {canRecordMovements && !shift.reconciliationStartedAt && <form className="cash-panel" onSubmit={saveMovement}>
        <h3>{reversal === null ? 'Registrar movimiento' : 'Revertir movimiento #' + reversal}</h3>
        {reversal === null ? <>
          <div className="cash-types"><button type="button" className={type === 'in' ? 'active' : ''} onClick={() => { setType('in'); setCategory(''); }}><ArrowUpCircle />Entrada</button><button type="button" className={type === 'out' ? 'active' : ''} onClick={() => { setType('out'); setCategory(''); }}><ArrowDownCircle />Salida</button></div>
          <label>Categoría<select value={category} required onChange={event => setCategory(event.target.value)}><option value="">Selecciona una categoría</option>{cashCategories[type].map(option => <option key={option}>{option}</option>)}</select></label>
          <label>Monto<input inputMode="numeric" value={moneyInput(amount)} onChange={event => setAmount(digits(event.target.value))} required /></label>
          <label>Motivo{category !== 'Otro' && ' (opcional)'}<input value={reason} maxLength={240} onChange={event => setReason(event.target.value)} required={category === 'Otro'} /></label>
        </> : <label>Motivo de la reversión<input value={reversalReason} required maxLength={240} onChange={event => setReversalReason(event.target.value)} /></label>}
        <Button type="submit" disabled={busy}>{reversal === null ? 'Registrar movimiento' : 'Confirmar reversión'}</Button>
        {reversal !== null && <Button type="button" variant="outline" onClick={() => setReversal(null)}>Cancelar</Button>}
      </form>}
      {canSeeFinancials && <section className="cash-panel"><h3>Movimientos del turno</h3>
        {moves.length ? moves.map(move => <div className="cash-move" key={move.id}>
          <span className={move.type}>{move.type === 'in' ? 'Entrada' : 'Salida'}</span><div><b>{move.category && move.category !== move.reason ? move.category + ' · ' : ''}{move.reason}</b>
          <small>{move.actor_name} · {new Date(move.created_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}{move.reversal_of ? ' · Revierte #' + move.reversal_of : ''}</small></div>
          <strong>{move.type === 'in' ? '+' : '−'} {money.format(move.amount)}</strong>
          {canManageCash && !shift.reconciliationStartedAt && move.reversible && !moves.some(other => Number(other.reversal_of) === Number(move.id)) && <Button variant="outline" size="sm" onClick={() => { setReversal(move.id); setReversalReason(''); }}>Revertir</Button>}
        </div>) : <p className="cash-muted">Aún no hay movimientos adicionales.</p>}
      </section>}
    </div>
    {canClose!==false && <form className="cash-close-panel" id="cash-close" onSubmit={close}>
      <h3>Cierre de caja</h3><p>Cuenta el efectivo físico antes de finalizar el turno.</p>
      <label className="cash-counter-toggle"><Switch checked={useCounter} onCheckedChange={setUseCounter} /> Contar billetes y monedas</label>
      {useCounter ? <div className="cash-denominations">{cashDenominations.map(value => <label key={value}>{money.format(value)}<input inputMode="numeric" value={count[value] ?? ''} onChange={event => setCount(current => ({ ...current, [value]: Number(digits(event.target.value).slice(0, 5)) }))} placeholder="0" /></label>)}</div> :
        <label>Efectivo contado<input inputMode="numeric" value={moneyInput(actual)} onChange={event => setActual(digits(event.target.value))} placeholder="$ 0" required /></label>}
      {hasCount && <p role="status"><b>Contado {money.format(counted)}</b>{canSeeFinancials && <span> · {difference === 0 ? 'Caja cuadrada' : difference > 0 ? 'Sobrante ' + money.format(difference) : 'Faltante ' + money.format(-difference)}</span>}</p>}
      <label>Observación {needsObservation && '(obligatoria)'}<textarea value={observation} maxLength={500} onChange={event => setObservation(event.target.value)} required={needsObservation} /></label>
      <Button type="submit" disabled={busy || !hasCount || (needsObservation && !observation.trim())}><ClipboardCheck />Confirmar cierre</Button>
    </form>}
    {parkedPanel}{reconciliationDialog}{closedReceipt}{confirmation}
  </section>;
}

function cashTime(value: string) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Bogota' }) : 'Fecha sin verificar';
}

function CashOfflineReconciliation({ value, owner, onUpdate, onClose, onParked, onClosed }: {
  value: Reconciliation; owner: boolean; onUpdate: (value: Reconciliation) => void; onClose: () => void; onParked: () => void;
  onClosed: (result: CloseResult) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const busyGuard = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [action, setAction] = useState<'park' | OfflineConflict | null>(null);
  const [reason, setReason] = useState('');
  const [counted, setCounted] = useState('');
  const [observation, setObservation] = useState('');
  const pending = value.terminals.filter(terminal => !terminal.reconciled).length;
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  async function request(name: string, payload: Record<string, unknown> = {}) {
    if (busyGuard.current) return;
    busyGuard.current = true;
    setBusy(true);
    setError('');
    try {
      const { ok, data } = await cashAction(name, { shiftId: value.shiftId, ...payload });
      if (data.reconciliation) onUpdate(data.reconciliation);
      if (!ok) throw new Error(data.error);
      return data;
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'No fue posible comprobar la conciliación.');
    } finally {
      busyGuard.current = false;
      setBusy(false);
    }
  }

  return createPortal(<dialog ref={dialog} className="cash-offline-dialog" aria-labelledby="cash-offline-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <section className="cash-panel cash-offline-content">
      <header><div><p className="cash-offline-reference">Turno #{value.shiftId}</p>
        <h2 id="cash-offline-title">{value.parkedAt ? 'Turno resguardado' : 'Conciliación de terminales'}</h2>
        <p>{pending ? 'Abre el punto de venta en cada terminal pendiente, con su usuario original y conexión. Espera que sincronice y confirme la conciliación.' : 'Las terminales registradas ya confirmaron la conciliación.'}</p>
      </div><Button type="button" variant="outline" data-variant="outline" size="icon" onClick={onClose} disabled={busy} aria-label="Cerrar conciliación"><X /></Button></header>
      <ul className="cash-offline-list">
        {value.terminals.map(terminal => <li key={terminal.id} className="cash-offline-row">
          <div><b><Laptop size={16} aria-hidden="true" /> {terminal.label}</b><small>Última comunicación <time dateTime={terminal.lastSeen}>{cashTime(terminal.lastSeen)}</time></small></div>
          <span className={terminal.reconciled ? 'cash-positive' : 'cash-offline-pending'}>{terminal.reconciled ? 'Conciliada' : 'Pendiente'}</span>
        </li>)}
      </ul>
      {value.pendingReview && <section className="cash-offline-conflicts" aria-label="Ventas pendientes de revisión">
        <h3>Ventas pendientes de revisión</h3>
        {!owner && <p>El propietario puede revisar las operaciones desde esta conciliación.</p>}
        {value.conflicts?.map(conflict => <details key={conflict.clientId} className="cash-offline-review">
          <summary>{conflict.sale.total == null ? 'Importe sin verificar' : money.format(conflict.sale.total)} · {conflict.terminal}</summary>
          <p>{conflict.reason}</p>
          <small>{conflict.worker || 'Responsable no disponible'} · {cashTime(conflict.sale.occurredAt)}</small>
          <ul>{conflict.sale.items.map((item, index) => <li key={item.id + ':' + index}>{item.name || 'Producto ' + item.id} · {item.quantity ?? 'Cantidad sin verificar'} × {item.price == null ? 'Precio sin verificar' : money.format(item.price)}</li>)}</ul>
          <Button type="button" variant="outline" data-variant="outline" disabled={busy} onClick={() => { setAction(conflict); setReason(''); }}>Revisar descarte</Button>
        </details>)}
      </section>}
      {error && <p className="cash-error" role="alert">{error}</p>}
      {action && <form className="cash-offline-confirm" onSubmit={async event => {
        event.preventDefault();
        const updated = await request(action === 'park' ? 'cash-reconciliation-park' : 'cash-offline-conflict-reject', {
          confirm: true, reason, ...(action === 'park' ? {} : { clientId: action.clientId }),
        });
        if (updated) {
          if (action === 'park') onParked();
          else setAction(null);
        }
      }}>
        <h3>{action === 'park' ? 'Resguardar el turno' : 'Descartar esta venta de la conciliación'}</h3>
        <p>{action === 'park' ? 'El turno quedará abierto para conciliar después. Puedes abrir otro turno. Se conservan las ventas y el efectivo registrado en el turno original.' : 'El expediente y el motivo se conservarán. La venta quedará rechazada sin movimientos de caja ni de inventario. Verifica qué ocurrió con la mercancía y el pago antes de confirmar.'}</p>
        <label>Motivo<textarea value={reason} onChange={event => setReason(event.target.value)} required minLength={10} maxLength={240} /></label>
        <div className="cash-offline-actions">
          <Button type="button" variant="outline" data-variant="outline" disabled={busy} onClick={() => setAction(null)}>Cancelar</Button>
          <Button type="submit" variant={action === 'park' ? 'outline' : 'destructive'} data-variant={action === 'park' ? 'outline' : 'destructive'} disabled={busy || reason.trim().length < 10}>{action === 'park' ? 'Confirmar resguardo' : 'Confirmar descarte'}</Button>
        </div>
      </form>}
      {!action && value.parkedAt && owner && !pending && !value.pendingReview && <form className="cash-offline-confirm" onSubmit={async event => {
        event.preventDefault();
        const result = await request('close-cash', { countedAmount: Number(counted), observation });
        if (result) onClosed(result);
      }}>
        <h3>Registrar cierre del turno resguardado</h3>
        <label>Efectivo contado<input inputMode="numeric" value={counted ? Number(counted).toLocaleString('es-CO') : ''} onChange={event => setCounted(event.target.value.replace(/\D/g, '').slice(0, 10))} required /></label>
        <label>Observación<textarea value={observation} onChange={event => setObservation(event.target.value)} required maxLength={500} /></label>
        <Button type="submit" data-variant="default" disabled={busy || !counted || !observation.trim()}>Confirmar cierre</Button>
      </form>}
      {!action && !value.parkedAt && !pending && !value.pendingReview && <p>Vuelve al conteo y confirma el cierre para registrar el comprobante.</p>}
      <footer className="cash-offline-actions">
        {owner && value.startedAt && !value.parkedAt && (pending > 0 || value.pendingReview) && !action && <Button type="button" variant="outline" data-variant="outline" disabled={busy} onClick={() => { setAction('park'); setReason(''); }}>Resguardar turno</Button>}
        <Button type="button" variant="outline" data-variant="outline" disabled={busy} onClick={() => void request('cash-reconciliation-status')}><RefreshCw />Actualizar estado</Button>
        <Button type="button" data-variant="default" disabled={busy} onClick={onClose}>{value.parkedAt ? 'Cerrar' : 'Volver al conteo'}</Button>
      </footer>
    </section>
  </dialog>, document.body);
}

function CashClosuresHistory({ reference, entity, paper, from, to, onFromChange, onToChange, closures, loading, error, onRefresh }: { reference?:string; entity?:string; paper?: Props['paper']; from: string; to: string; onFromChange: (value: string) => void; onToChange: (value: string) => void; closures: Closure[]; loading: boolean; error: string; onRefresh: () => Promise<void> }) {
  const [receipt, setReceipt] = useState<Closure | null>(null);
  useEffect(()=>{
    if (!reference) return;
    const closure=closures.find(item=>entity==='turno de caja'?String(item.id)===reference:Array.isArray(item.movements)&&item.movements.some(movement=>String(movement.id)===reference));
    if(closure)setReceipt(closure);
  },[closures,entity,reference]);
  const [responsible, setResponsible] = useState('');
  const [balance, setBalance] = useState('');
  const names = [...new Set(closures.map(item => item.closed_by_name).filter(Boolean))].sort();
  const visible = closures.filter(item => (!responsible || item.closed_by_name === responsible) && (!balance || Math.sign(Number(item.difference)) === Number(balance)));
  return <section className="cash-history"><header><div><span><History /> Historial de cierres</span><h2>Cierres de caja</h2><p>Consulta y vuelve a imprimir cada cierre por fecha, responsable y diferencia de efectivo.</p></div><Button variant="outline" onClick={() => void onRefresh()} disabled={loading}><RefreshCw className={loading ? 'spin' : ''} />Actualizar</Button></header><div className="cash-history-filters"><DateRangePicker from={from} to={to} onFromChange={onFromChange} onToChange={onToChange} /><label><span>Responsable</span><select aria-label="Responsable" value={responsible} onChange={event => setResponsible(event.target.value)}><option value="">Todos</option>{names.map(name => <option key={name}>{name}</option>)}</select></label><label><span>Resultado</span><select aria-label="Resultado" value={balance} onChange={event => setBalance(event.target.value)}><option value="">Todos</option><option value="0">Cuadrada</option><option value="1">Sobrante</option><option value="-1">Faltante</option></select></label><span>{loading ? 'Cargando cierres…' : `${visible.length} cierre${visible.length === 1 ? '' : 's'} encontrado${visible.length === 1 ? '' : 's'}`}</span></div>{error && <p className="cash-error">{error}</p>}{!loading && !error && (visible.length ? <div className="cash-history-list">{visible.map(closure => { const difference = Number(closure.difference || 0); const result = closingResult(difference); return <article key={closure.id} className="cash-history-row"><div className="cash-history-person"><UserRound /><div><b>Turno #{closure.id} · {closure.closed_by_name || 'Sin responsable'}</b><small>Cerró {new Date(closure.closed_at).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })}</small></div></div><div><small>Fondo / ventas</small><b>{money.format(Number(closure.opening_amount || 0))} / {money.format(Number(closure.cash_sales || 0))}</b></div><div><small>Esperado / contado</small><b>{money.format(Number(closure.expected_amount || 0))} / {money.format(Number(closure.counted_amount || 0))}</b></div><div className={"cash-closing-result " + result.style}><small>{result.label}</small><b>{money.format(Math.abs(difference))}</b></div><Button className="cash-history-print" variant="outline" onClick={() => setReceipt(closure)}><Printer />Ver comprobante</Button></article>; })}</div> : <p className="cash-history-empty">No hay cierres registrados para este rango de fechas.</p>)}{receipt && <CashCloseReceipt paper={paper} receipt={receipt} onClose={() => setReceipt(null)} />}</section>;
}

function CashCloseReceipt({ receipt, paper = '80mm', onClose }: { receipt: Closure; paper?: Props['paper']; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const target = dialog.current;
    const previous = document.activeElement;
    target?.showModal();
    return () => {
      target?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  const difference = Number(receipt.difference || 0);
  const result = closingResult(difference);
  let movements: CashMovement[] = [];
  if (Array.isArray(receipt.movements)) movements = receipt.movements;
  else if (typeof receipt.movements === 'string') { try { const parsed = JSON.parse(receipt.movements); if (Array.isArray(parsed)) movements = parsed; } catch { movements = []; } }
  const cashSales = Number(receipt.cash_sales || 0), cardSales = Number(receipt.card_sales || 0), transferSales = Number(receipt.transfer_sales || 0), otherSales = Number(receipt.other_sales || 0);
  const repairCash = Number(receipt.repair_cash_income || 0), repairCard = Number(receipt.repair_card_income || 0), repairTransfer = Number(receipt.repair_transfer_income || 0);
  const totalSales = cashSales + cardSales + transferSales + otherSales, totalRepairs = repairCash + repairCard + repairTransfer;
  const openedAt = new Date(receipt.opened_at).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
  const closedAt = new Date(receipt.closed_at).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
  return createPortal(<dialog ref={dialog} className="cash-close-receipt-backdrop cash-receipt-dialog" aria-labelledby="cash-receipt-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className={"cash-close-receipt print-receipt pos-paper-" + paper}>
      <header><div><b>DitaPOS Tech</b><h2 id="cash-receipt-title">Comprobante de cierre de caja</h2><p>Turno #{receipt.id}</p></div><button className="cash-receipt-close" aria-label="Cerrar comprobante" onClick={onClose}><X /></button></header>
      <div className={"cash-closing-result cash-receipt-result " + result.style}><b>{result.label}</b><strong>{money.format(Math.abs(difference))}</strong></div>
      <div className="cash-receipt-meta"><div><span>Apertura</span><b>{openedAt}</b><small>{receipt.opened_by_name}</small></div><div><span>Cierre</span><b>{closedAt}</b><small>{receipt.closed_by_name}</small></div></div>
      <div className="cash-receipt-groups">
      <section className="cash-receipt-values"><h3>Ventas de mercancía</h3>
        <p><span>Ventas registradas</span><b>{Number(receipt.sales_count || 0)}</b></p><p><span>Unidades vendidas</span><b>{Number(receipt.units_sold || 0)}</b></p>
        <p><span>Ventas en efectivo</span><b>{money.format(cashSales)}</b></p><p><span>Ventas con tarjeta</span><b>{money.format(cardSales)}</b></p><p><span>Ventas por transferencia</span><b>{money.format(transferSales)}</b></p>{otherSales > 0 && <p><span>Otros medios de pago</span><b>{money.format(otherSales)}</b></p>}
        <p className="total"><span>Total vendido</span><b>{money.format(totalSales)}</b></p></section>
      <section className="cash-receipt-values"><h3>Cobros de reparaciones</h3><p><span>Efectivo</span><b>{money.format(repairCash)}</b></p><p><span>Tarjeta</span><b>{money.format(repairCard)}</b></p><p><span>Transferencia</span><b>{money.format(repairTransfer)}</b></p><p className="total"><span>Total de reparaciones</span><b>{money.format(totalRepairs)}</b></p></section>
      <section className="cash-receipt-values"><h3>Control de efectivo</h3><p><span>Fondo inicial</span><b>{money.format(Number(receipt.opening_amount || 0))}</b></p><p><span>Entradas adicionales</span><b>{money.format(Number(receipt.cash_entries || 0))}</b></p><p><span>Salidas adicionales</span><b>− {money.format(Number(receipt.cash_outs || 0))}</b></p>
        <p className="total"><span>Efectivo esperado</span><b>{money.format(Number(receipt.expected_amount || 0))}</b></p><p><span>Efectivo contado</span><b>{money.format(Number(receipt.counted_amount || 0))}</b></p>
        </section>
      </div>
      <section className="cash-receipt-movements"><h3>Movimientos adicionales</h3>{movements.length ? movements.map(move => <article key={move.id}><div><b>{move.type === 'in' ? 'Entrada' : 'Salida'} · {move.reason}</b><small>{move.actor_name} · {new Date(move.created_at).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })}</small></div><strong>{move.type === 'in' ? '+' : '−'} {money.format(Number(move.amount || 0))}</strong></article>) : <p>Sin entradas o salidas adicionales.</p>}</section>
      {receipt.close_observation && <p>Observación: {receipt.close_observation}</p>}
      <footer><p>Este comprobante registra ventas, movimientos y conteo del turno.</p><div className="cash-receipt-actions"><Button variant="outline" onClick={onClose}>Cerrar</Button><Button onClick={() => window.print()}><Printer />Imprimir cierre</Button></div></footer>
    </section>
  </dialog>, document.body);
}
