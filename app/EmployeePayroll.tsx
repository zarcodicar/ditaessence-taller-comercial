'use client';

import { demoDocumentPhone } from './demo-privacy';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardList, Eye, Percent, Plus, Printer, Search, Users, Wallet, X } from 'lucide-react';
import { DayPicker } from 'react-day-picker';
import { es } from 'date-fns/locale';
import { SERVICE_TIME_ZONE, serviceDay, serviceDayOffset, serviceInstant } from './service-time';
import calendarStyles from './intake-calendar.module.css';
import { Button } from '@/components/ui/button';
import type { ReceiptSettings } from './receipt-settings';

const money = (value: unknown) =>
  new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);

const day = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const localDay = (value: string) => {
  return serviceDay(value);
};

const displayDay = (value: string) => value ? value.split('-').reverse().join('/') : '—';
const dateTime = (value: string) => {
  const instant=serviceInstant(value);
  return Number.isFinite(instant.getTime()) ? displayDay(serviceDay(instant)) + ' · ' + instant.toLocaleTimeString('es-CO',{hour:'numeric',minute:'2-digit',timeZone:SERVICE_TIME_ZONE}) : '—';
};

function PayrollDate({ label, value, onChange }: {label:string; value:string; onChange:(value:string)=>void}) {
  const [open,setOpen]=useState(false);
  const selected=value ? new Date(value+'T12:00:00') : undefined;
  const today=new Date(serviceDayOffset(0)+'T12:00:00');
  return <div className="payroll-date"><span>{label}</span>
    <Button type="button" variant="outline" aria-label={label+': '+(value || 'Sin fecha')} aria-expanded={open} onClick={()=>setOpen(!open)}>{value ? displayDay(value) : 'Sin fecha'}</Button>
    {open && <div className="payroll-date-panel">
      <DayPicker className={calendarStyles.calendar} locale={es} showOutsideDays mode="single" defaultMonth={selected || today} selected={selected} today={today} onSelect={date=>{onChange(date ? day(date) : '');setOpen(false);}} />
      <Button type="button" variant="outline" onClick={()=>{onChange('');setOpen(false);}}>Quitar fecha</Button>
    </div>}
  </div>;
}

function CommissionBreakdown({order}: {order:any}) {
  const refund=Number(order.refunded_total || 0);
  const net=order.final_total == null ? null : Math.max(0,Number(order.final_total)-refund);
  const mode=order.commission_mode;
  const amount=(value:unknown)=>value == null ? 'Sin registro' : money(value);
  return <section className="payroll-breakdown" aria-label="Desglose de comisión">
    <h4>Cálculo de la comisión</h4>
    <dl>
      <div><dt>Valor final original</dt><dd>{amount(order.final_total)}</dd></div>
      <div><dt>Descuentos</dt><dd>Sin desglose separado</dd></div>
      <div><dt>Devoluciones netas</dt><dd>{money(refund)}</dd></div>
      <div><dt>Valor neto actual</dt><dd>{amount(net)}</dd></div>
      <div><dt>Costo de repuestos</dt><dd>{amount(order.parts_cost)}</dd></div>
      <div><dt>Base aplicada</dt><dd>{amount(order.commission_base)}</dd></div>
      <div><dt>Porcentaje aplicado</dt><dd>{order.commission_percent == null ? 'Sin registro' : order.commission_percent+'%'}</dd></div>
      <div className="payroll-breakdown-total"><dt>Comisión registrada</dt><dd>{amount(order.commission_amount)}</dd></div>
    </dl>
    {Array.isArray(order.refund_events) && <ul className="payroll-refund-events">
      {order.refund_events.map((event:{reason:string;amount:number;compensation:boolean},index:number)=><li key={index}>
        <span>{event.compensation ? 'Compensación' : 'Devolución'} · {event.reason}</span><strong>{money(event.amount)}</strong>
      </li>)}
    </ul>}
    <p>{mode==='net' ? 'Base aplicada sobre el valor neto de la reparación.' : mode==='net_parts' ? 'Base aplicada sobre el valor neto, descontando los repuestos.' : 'La modalidad histórica no se guardó por separado.'} {order.commission_status==='paid' && 'Los ajustes posteriores no cambian el importe pagado.'}</p>
  </section>;
}

function CommissionExample({mode}: {mode:string}) {
  const [exampleMode,setExampleMode]=useState<string | null>(null);
  const [values,setValues]=useState({net:'100000',parts:'10000',percent:'35'});
  const net=Math.max(0,Number(values.net)||0),parts=Math.max(0,Number(values.parts)||0),percent=Math.min(100,Math.max(0,Number(values.percent)||0));
  const base=Math.max(0,net-((exampleMode || mode)==='net' ? 0 : parts));
  const commission=Math.round(base*percent/100);
  return <section className="payroll-example">
    <h4>Ejemplo de cálculo</h4>
    <label>Modalidad del ejemplo<select value={exampleMode || mode} onChange={event=>setExampleMode(event.target.value)}><option value="net">Sobre el valor neto</option><option value="net_parts">Sobre el valor neto menos repuestos</option></select></label>
    <div className="payroll-example-inputs">{([['net','Valor neto de la reparación'],['parts','Costo de repuestos'],['percent','Porcentaje']] as const).map(([key,label])=>
      <label key={key}>{label}<input type="number" min="0" max={key==='percent'?100:undefined} step={key==='percent'?'0.01':'1'} value={values[key]} onChange={event=>setValues({...values,[key]:event.target.value})}/></label>)}</div>
    <dl><div><dt>Base de comisión</dt><dd>{money(base)}</dd></div><div><dt>Comisión resultante</dt><dd>{money(commission)}</dd></div><div><dt>Margen antes de otros gastos</dt><dd>{money(net-parts-commission)}</dd></div></dl>
  </section>;
}

type Props = {
  initialSettlementId?:string;
  onNotice: (message: string) => void;
  onCashShift: (shift: any) => void;
  receiptSettings: ReceiptSettings;
};

export function EmployeePayroll({
  initialSettlementId,
  onNotice,
  onCashShift,
  receiptSettings,
}: Props) {
  const [from, setFrom] = useState(
    initialSettlementId?'':serviceDayOffset(0).slice(0,7)+'-01',
  );
  const [to, setTo] = useState(serviceDayOffset(0));
  const timeZone = SERVICE_TIME_ZONE;
  const [data, setData] = useState<any>({
    technicians: [],
    orders: [],
    settlements: [],
    items: [],
  });
  const [calendarGeneration,setCalendarGeneration]=useState(0);
  const closeCalendars=()=>setCalendarGeneration(value=>value+1);
  const [tab,setTab]=useState<'pending'|'history'|'settings'>(initialSettlementId?'history':'pending');
  const [search,setSearch]=useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const revision = useRef(0);

  const [addOpen, setAddOpen] = useState(false);
  const [addTech, setAddTech] = useState('');
  const [liquidationFrom, setLiquidationFrom] = useState(serviceDayOffset(0));
  const [liquidationTo, setLiquidationTo] = useState(serviceDayOffset(0));
  const [selectedOrders, setSelectedOrders] = useState<number[]>([]);
  const [liquidationNote, setLiquidationNote] = useState('');
  const [detailOrder, setDetailOrder] = useState<any>(null);

  const [historyTech, setHistoryTech] = useState('');
  const [historyMethod,setHistoryMethod]=useState('');
  const [historyStatus,setHistoryStatus]=useState('');
  const [confirmedPayment,setConfirmPayment]=useState('');
  const [paymentMethod, setPaymentMethod] = useState('Efectivo');
  const [correction,setCorrection]=useState<{reason:string;confirmed:boolean}|null>(null);
  const [receiptSettlement, setReceiptSettlement] = useState<any>(null);
  const [autoPrintSettlementId, setAutoPrintSettlementId] = useState<
    number | null
  >(null);

  async function load() {
    const currentRevision = ++revision.current;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(
        `/api/auth?${new URLSearchParams({ resource: 'technician-ledger', from, to, timeZone })}`,
        { cache: 'no-store' },
      );
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || 'No se pudo cargar pago de técnicos.');
      if (currentRevision !== revision.current) return result;
      setData(result);
      setDrafts(
        Object.fromEntries(
          result.technicians.map((technician: any) => [
            technician.id,
            technician.commission_percent == null
              ? ''
              : String(technician.commission_percent),
          ]),
        ),
      );
      return result;
    } catch (loadError: any) {
      if (currentRevision === revision.current)
        setError(loadError.message || 'No se pudo cargar el resumen.');
      throw loadError;
    } finally {
      if (currentRevision === revision.current) setLoading(false);
    }
  }

  async function post(body: any) {
    const response = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error || 'No se pudo completar la operación.');
    if ('cashShift' in result) onCashShift(result.cashShift);
    return result;
  }

  useEffect(() => {
    load().catch(() => undefined);
  }, [from, to]);

  useEffect(() => {
    if (!receiptSettlement || receiptSettlement.id !== autoPrintSettlementId)
      return;
    const timer = window.setTimeout(() => {
      setAutoPrintSettlementId(null);
      window.print();
    }, 300);
    return () => window.clearTimeout(timer);
  }, [receiptSettlement, autoPrintSettlementId]);

  const activeTechnicians = useMemo(
    () =>
      data.technicians.filter(
        (technician: any) => Number(technician.active) === 1,
      ),
    [data.technicians],
  );
  const pendingOrders = useMemo(
    () =>
      data.orders.filter(
        (order: any) =>
          order.status === 'Entregado' && order.commission_status === 'pending' && !order.settlement_id,
      ),
    [data.orders],
  );
  const candidateOrders = useMemo(
    () =>
      pendingOrders.filter(
        (order: any) => {
          const deliveredDay = localDay(order.delivered_at);
          return (
            String(order.technician_user_id) === addTech &&
            Boolean(deliveredDay) && Number(order.paid_total) >= Number(order.final_total) &&
            (!liquidationFrom || deliveredDay >= liquidationFrom) &&
            (!liquidationTo || deliveredDay <= liquidationTo)
          );
        },
      ),
    [pendingOrders, addTech, liquidationFrom, liquidationTo],
  );
  const invalidLiquidationRange = !!liquidationFrom && !!liquidationTo && liquidationFrom > liquidationTo;
  const liquidationTotal = candidateOrders
    .filter((order: any) => selectedOrders.includes(Number(order.id)))
    .reduce(
      (sum: number, order: any) => sum + Number(order.commission_amount),
      0,
    );
  const confirmationKey=JSON.stringify([addTech, [...selectedOrders].sort(), paymentMethod, liquidationTotal]);
  const confirmPayment=confirmedPayment===confirmationKey;
  const historyRows = data.settlements.filter(
    (settlement: any) =>
      (!historyTech || String(settlement.technician_id) === historyTech) && (!historyMethod || settlement.payment_method===historyMethod) && (!historyStatus || (historyStatus==='compensated' ? Boolean(settlement.compensation) : historyStatus==='paid' ? Boolean(settlement.paid_at) && !settlement.compensation : !settlement.paid_at)),
  );

  function openAdd() {
    closeCalendars();
    setAddTech('');
    setLiquidationFrom('');
    setLiquidationTo('');
    setSelectedOrders([]);
    setLiquidationNote('');
    setPaymentMethod('Efectivo');
    setDetailOrder(null);
    setConfirmPayment('');
    setAddOpen(true);
  }


  const pendingSettlement = useRef(initialSettlementId);
  useEffect(()=>{
    if(!pendingSettlement.current)return;
    const settlement=data.settlements.find((item:any)=>String(item.id)===pendingSettlement.current);
    if(settlement){pendingSettlement.current=undefined;showReceipt(settlement);}
  },[data]);

  function itemsForSettlement(settlementId: number, source = data) {
    return source.items.filter(
      (item: any) => Number(item.settlement_id) === Number(settlementId),
    );
  }

  function showReceipt(settlement: any, source = data) {
    closeCalendars();
    setCorrection(null);
    setReceiptSettlement({
      ...settlement,
      items: itemsForSettlement(settlement.id, source),
    });
  }

  async function savePercentage(technician: any) {
    const value = Number(drafts[technician.id]);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      setError('El porcentaje debe estar entre 0 y 100.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await post({
        action: 'save-service-technician-commission',
        technicianId: technician.id,
        commissionPercent: value,
      });
      await load();
      onNotice(`Porcentaje de ${technician.name} actualizado a ${value}%.`);
    } catch (saveError: any) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  async function createLiquidation() {
    if (busy || !addTech || !selectedOrders.length) return;
    if (!confirmPayment) { setConfirmPayment(confirmationKey); return; }
    setBusy(true);
    setError('');
    try {
      const created = await post({
        action: 'create-technician-settlement',
        technicianId: Number(addTech),
        orderIds: selectedOrders,
        note: liquidationNote,
        paymentMethod,
      });
      const refreshed = await load();
      const settlement = refreshed.settlements.find(
        (item: any) => Number(item.id) === Number(created.id),
      );
      setConfirmPayment('');
      setAddOpen(false);
      setSelectedOrders([]);
      if (settlement) {
        showReceipt(settlement, refreshed);
        setAutoPrintSettlementId(Number(settlement.id));
      }
      onNotice('Liquidación pagada y guardada. Se preparó el comprobante.');
    } catch (createError: any) {
      setError(createError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="payroll-view">
      <header className="payroll-heading">
        <div>
          <h2>Pago de técnicos</h2>
          <p>
            Revisa las reparaciones, paga al técnico y conserva el historial.
          </p>
        </div>
        <Button onClick={openAdd}>
          <Plus /> Agregar liquidación
        </Button>
      </header>

      <nav className="payroll-module-tabs" aria-label="Pago de técnicos">
        <Button variant="outline" aria-pressed={tab==='pending'} onClick={()=>setTab('pending')}>Pendientes de liquidar</Button>
        <Button variant="outline" aria-pressed={tab==='history'} onClick={()=>setTab('history')}>Historial de liquidaciones</Button>
        <Button variant="outline" aria-pressed={tab==='settings'} onClick={()=>setTab('settings')}>Configuración de comisiones</Button>
      </nav>
      {tab !== 'settings' && <div className="payroll-period">
        <PayrollDate key={`desde-${calendarGeneration}`} label="Desde" value={from} onChange={setFrom} />
        <PayrollDate key={`hasta-${calendarGeneration}`} label="Hasta" value={to} onChange={setTo} />
        <Button
          variant="secondary"
          onClick={() => {
            setFrom('');
            setTo('');
          }}
        >
          Todo el historial
        </Button>
        <Button
          variant="secondary"
          onClick={() => load().catch(() => undefined)}
        >
          Actualizar
        </Button>
      </div>}

      {tab === 'pending' && <div className="payroll-summary">
        <article><Users aria-hidden />
          <b>{new Set(pendingOrders.map((order:any)=>String(order.technician_user_id))).size}</b>
          <span>Técnicos con saldo pendiente</span>
        </article>
        <article><ClipboardList aria-hidden />
          <b>{pendingOrders.length}</b>
          <span>Reparaciones sin liquidar</span>
        </article>
        <article><Wallet aria-hidden />
          <b>
            {money(
              pendingOrders.reduce(
                (sum: number, order: any) =>
                  sum + Number(order.commission_amount),
                0,
              ),
            )}
          </b>
          <span>Pendiente de liquidar</span>
        </article>
        <article><Wallet aria-hidden />
          <b>
            {money(
              data.settlements.filter((settlement:any)=>settlement.paid_at).reduce(
                (sum: number, settlement: any) =>
                  sum + Number(settlement.total),
                0,
              ),
            )}
          </b>
          <span>Total pagado en liquidaciones</span>
        </article>
      </div>}

      {error && <p role="alert">{error}</p>}

      {tab === 'pending' && <section className="payroll-pending">
        <label className="payroll-search"><Search aria-hidden /><input aria-label="Buscar técnico" placeholder="Buscar por nombre del técnico" type="search" value={search} onChange={event=>setSearch(event.target.value)} /></label>
        <div className="payroll-list">{data.technicians.filter((person:any)=>person.name.toLowerCase().includes(search.trim().toLowerCase())).map((person:any)=>{
          const orders=pendingOrders.filter((order:any)=>String(order.technician_user_id)===String(person.id));
          if (!orders.length) return null;
          const eligible=orders.filter((order:any)=>Number(order.paid_total)>=Number(order.final_total));
          return <article className="payroll-card payroll-technician-card" key={person.id}><div><h3>{person.name}</h3>
            <p>{person.commission_percent == null ? 'Sin porcentaje vigente' : person.commission_percent+'% de comisión vigente'}</p>
          </div><dl><div><dt>Pendientes</dt><dd>{orders.length}</dd></div><div><dt>Por cobrar</dt><dd>{orders.length-eligible.length}</dd></div></dl><div className="payroll-technician-balance"><small>Disponible para liquidar</small><b>{money(eligible.reduce((sum:number,order:any)=>sum+Number(order.commission_amount),0))}</b></div>
          <Button disabled={!eligible.length} onClick={()=>{openAdd();setAddTech(String(person.id));}}>Liquidar</Button></article>;
        })}</div>
        {!pendingOrders.some((order:any)=>data.technicians.some((person:any)=>String(person.id)===String(order.technician_user_id)&&person.name.toLowerCase().includes(search.trim().toLowerCase()))) && <p className="payroll-empty">No hay reparaciones pendientes para esta búsqueda.</p>}
      </section>}
      {tab === 'settings' && <section className="payroll-commission-settings">
        <header>
          <span><Percent /></span>
          <div>
            <h3>Porcentajes de comisión por técnico</h3>
            <p>Los cambios se aplican a nuevas comisiones. Las comisiones históricas conservan sus valores.</p>
          </div>
        </header>
        <label className="payroll-mode">Base para nuevas comisiones
          <select value={data.commissionMode || 'net_parts'} disabled={busy} onChange={async event=>{
            const mode=event.target.value; setBusy(true);
            try { await post({action:'save-service-commission-mode',mode}); await load(); }
            catch(error:any) { setError(error.message); }
            finally { setBusy(false); }
          }}><option value="net_parts">Valor neto menos costo de repuestos</option><option value="net">Valor neto de la reparación</option></select>
        </label>
        <CommissionExample mode={data.commissionMode || 'net_parts'} />
        <div className="payroll-list">
          {activeTechnicians.map((technician: any) => (
            <article className="payroll-card" key={technician.id}>
              <div>
                <h3>{technician.name}</h3>
                <p>
                  Este porcentaje se usa en las reparaciones que tome el
                  técnico.
                </p>
              </div>
              <label>
                Comisión %
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={drafts[technician.id] ?? ''}
                  onChange={(event) =>
                    setDrafts((current) => ({
                      ...current,
                      [technician.id]: event.target.value,
                    }))
                  }
                />
                <Button
                  disabled={busy}
                  onClick={() => savePercentage(technician)}
                >
                  Guardar
                </Button>
              </label>
            </article>
          ))}
        </div>
      </section>}

      {tab === 'history' && <section className="payroll-history">
        <header>
          <div>
            <h3>Liquidaciones guardadas</h3>
            <p>
              Historial de pagos realizados a los técnicos.
            </p>
          </div>
        </header>
        <div className="payroll-history-filters"><label>
            Técnico
            <select
              value={historyTech}
              onChange={(event) => setHistoryTech(event.target.value)}
            >
              <option value="">Todos los técnicos</option>
              {data.technicians.map((technician: any) => (
                <option key={technician.id} value={technician.id}>
                  {technician.name}
                </option>
              ))}
            </select>
          </label>
        <label>Medio<select value={historyMethod} onChange={event=>setHistoryMethod(event.target.value)}><option value="">Todos</option><option>Efectivo</option><option>Transferencia</option><option>Tarjeta</option></select></label><label>Estado<select value={historyStatus} onChange={event=>setHistoryStatus(event.target.value)}><option value="">Todos</option><option value="paid">Pagadas</option><option value="pending">Por pagar</option><option value="compensated">Compensadas</option></select></label></div>
        {loading ? (
          <p className="payroll-empty">Actualizando liquidaciones…</p>
        ) : historyRows.length === 0 ? (
          <p className="payroll-empty">
            {data.settlements.length ? 'No hay liquidaciones que coincidan con los filtros.' : 'No hay liquidaciones registradas para el período.'}
          </p>
        ) : (
          <div className="payroll-history-list">
            {historyRows.map((settlement: any) => (
              <article className="payroll-history-row" key={settlement.id}>
                <div>
                  <h4>
                    Liquidación #{settlement.id} · {settlement.technician_name}
                  </h4>
                  <p>
                    {dateTime(settlement.created_at)} ·{' '}
                    {itemsForSettlement(settlement.id).length} reparación(es) ·{' '}
                    {settlement.payment_method || 'Pago registrado'}{settlement.compensation ? ' · Compensación #'+settlement.compensation.id : ''}
                  </p>
                </div>
                <strong>{money(settlement.total)}</strong>
                <Button
                  variant="secondary"
                  onClick={() => showReceipt(settlement)}
                >
                  <Printer /> Ver e imprimir
                </Button>
              </article>
            ))}
          </div>
        )}

      </section>}

      {addOpen && (
        <div className="payroll-modal-backdrop" role="dialog" aria-modal="true">
          <section className="payroll-modal">
            <header>
              <div>
                <h3>Agregar liquidación</h3>
                <p>
                  Revisa el trabajo, selecciona las reparaciones y registra el
                  pago al técnico en una sola operación. Puedes seleccionar un
                  día, una semana, una quincena o el período que necesites.
                </p>
              </div>
              <button onClick={() => setAddOpen(false)} aria-label="Cerrar">
                <X />
              </button>
            </header>
            <div className="payroll-modal-body">
            <div className="payroll-modal-fields">
              <label>
                Técnico *
                <select
                  value={addTech}
                  onChange={(event) => {
                    setAddTech(event.target.value);
                    setSelectedOrders([]);
                  }}
                >
                  <option value="">Seleccionar técnico</option>
                  {data.technicians.map((technician: any) => (
                    <option key={technician.id} value={technician.id}>
                      {technician.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="payroll-date-range">
                <PayrollDate key={`desde-${calendarGeneration}`} label="Desde de entrega" value={liquidationFrom} onChange={value=>{setLiquidationFrom(value);setSelectedOrders([]);}} />
                <PayrollDate key={`hasta-${calendarGeneration}`} label="Hasta de entrega" value={liquidationTo} onChange={value=>{setLiquidationTo(value);setSelectedOrders([]);}} />
                <div className="payroll-date-quick">
                  {(['Hoy','Esta semana','Últimos 15 días','Este mes','Todas las pendientes'] as const).map(period=>
                    <Button key={period} type="button" variant="secondary" onClick={()=>{
                      const current=serviceDayOffset(0);
                      const weekday=new Date(current+'T12:00:00Z').getUTCDay();
                      const starts={Hoy:current,'Esta semana':serviceDayOffset(-((weekday+6)%7)),'Últimos 15 días':serviceDayOffset(-14),'Este mes':current.slice(0,7)+'-01','Todas las pendientes':''};
                      closeCalendars();setLiquidationFrom(starts[period]);setLiquidationTo(starts[period]?current:'');setSelectedOrders([]);
                    }}>{period}</Button>)}
                </div>
              </div>
              <label className="payroll-payment-method">
                Medio de pago *
                <select
                  value={paymentMethod}
                  onChange={(event) => setPaymentMethod(event.target.value)}
                >
                  <option>Efectivo</option>
                  <option>Transferencia</option>
                </select>
              </label>
              <label className="payroll-modal-note">
                Observación
                <textarea
                  value={liquidationNote}
                  onChange={(event) => setLiquidationNote(event.target.value)}
                  placeholder="Opcional"
                />
              </label>
            </div>
            <div className="payroll-liquidation-total">
              <span>Total seleccionado</span>
              <strong>{money(liquidationTotal)}</strong>
            </div>
            <div className="payroll-actions">
              <Button
                variant="secondary"
                disabled={!candidateOrders.length || invalidLiquidationRange}
                onClick={() =>
                  setSelectedOrders(
                    candidateOrders.map((order: any) => Number(order.id)),
                  )
                }
              >
                Marcar todas
              </Button>
              <Button
                variant="secondary"
                disabled={!selectedOrders.length}
                onClick={() => setSelectedOrders([])}
              >
                Desmarcar todas
              </Button>
            </div>
            <div className="payroll-order-list">
              {!addTech ? (
                <p className="payroll-empty">
                  Elige un técnico para ver sus reparaciones entregadas.
                </p>
              ) : invalidLiquidationRange ? (
                <p className="payroll-empty">
                  La fecha inicial no puede ser posterior a la fecha final.
                </p>
              ) : candidateOrders.length === 0 ? (
                <p className="payroll-empty">
                  No hay reparaciones pendientes de este técnico en el período
                  elegido.
                </p>
              ) : (
                candidateOrders.map((order: any) => (
                  <article className="payroll-order-card" key={order.id}>
                    <input
                      aria-label={`Seleccionar orden ${order.order_number}`}
                      type="checkbox"
                      checked={selectedOrders.includes(Number(order.id))}
                      onChange={() =>
                        setSelectedOrders((current) =>
                          current.includes(Number(order.id))
                            ? current.filter((id) => id !== Number(order.id))
                            : [...current, Number(order.id)],
                        )
                      }
                    />
                    <div>
                      <h4>
                        {order.order_number} · {order.customer_name}
                      </h4>
                      <p>
                        {order.device_brand} {order.device_model} ·{' '}
                        Base {order.commission_base == null ? 'sin registro' : money(order.commission_base)} ·{' '}
                        {order.commission_percent}% · Entregada: {dateTime(order.delivered_at)}
                      </p>
                    </div>
                    <strong>{money(order.commission_amount)}</strong>
                    <button
                      className="payroll-eye"
                      onClick={() => {closeCalendars();setDetailOrder(order);}}
                      aria-label={`Ver ${order.order_number}`}
                    >
                      <Eye />
                    </button>
                  </article>
                ))
              )}
            </div>
            {confirmPayment && <p role="status">Confirma el pago de {money(liquidationTotal)} por {paymentMethod}.</p>}
            </div>
            <footer>
              <Button variant="secondary" onClick={() => setAddOpen(false)}>
                Cerrar
              </Button>
              <Button
                disabled={!selectedOrders.length || busy}
                onClick={createLiquidation}
              >
                {busy ? 'Guardando pago…' : confirmPayment ? 'Confirmar pago' : 'Revisar pago'}
              </Button>
            </footer>
          </section>
        </div>
      )}

      {detailOrder && (
        <div
          className="payroll-modal-backdrop payroll-detail-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <section className="payroll-detail">
            <header>
              <div>
                <h3>{detailOrder.order_number}</h3>
                <p>Detalle de la reparación</p>
              </div>
              <button onClick={() => setDetailOrder(null)} aria-label="Cerrar">
                <X />
              </button>
            </header>
            <dl>
              <div>
                <dt>Cliente</dt>
                <dd>{detailOrder.customer_name || '—'}</dd>
              </div>
              <div>
                <dt>Equipo</dt>
                <dd>
                  {[detailOrder.device_brand, detailOrder.device_model]
                    .filter(Boolean)
                    .join(' ') || '—'}
                </dd>
              </div>
              <div><dt>Finalización</dt><dd>{dateTime(detailOrder.repair_completed_at)}</dd></div>
              <div><dt>Entrega</dt><dd>{dateTime(detailOrder.delivered_at)}</dd></div>
            </dl>
            <CommissionBreakdown order={detailOrder} />
            <h4>Trabajo realizado</h4>
            <p>
              {detailOrder.technical_report ||
                detailOrder.reported_issue ||
                'Sin notas registradas.'}
            </p>
          </section>
        </div>
      )}

      {receiptSettlement && (
        <div
          className="payroll-receipt-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <section className="payroll-receipt print-receipt" data-paper={receiptSettings.paper}>
            <button
              className="payroll-receipt-close"
              onClick={() => setReceiptSettlement(null)}
              aria-label="Cerrar"
            >
              <X />
            </button>
            <header>
              <b>{receiptSettings.businessName}</b>
              <span>{receiptSettings.address}</span>
              <span>{demoDocumentPhone(receiptSettings.phone)}</span>
              <h2>COMPROBANTE DE LIQUIDACIÓN #{receiptSettlement.id}</h2>
            </header>
            <div className="payroll-receipt-meta">
              <p><span>Responsable</span><b>{receiptSettlement.paid_by || receiptSettlement.created_by}</b></p>
              <p><span>Medio</span><b>{receiptSettlement.payment_method || "Sin registro"}</b></p>
              <p>
                <span>Fecha</span>
                <b>
                  {new Date(receiptSettlement.created_at).toLocaleDateString(
                    'es-CO',
                  )}
                </b>
              </p>
              <p>
                <span>Hora</span>
                <b>
                  {new Date(receiptSettlement.created_at).toLocaleTimeString(
                    'es-CO',
                  )}
                </b>
              </p>
              <p>
                <span>Técnico</span>
                <b>{receiptSettlement.technician_name}</b>
              </p>
              <p>
                <span>Total de reparaciones</span>
                <b>{receiptSettlement.items.length}</b>
              </p>
            </div>
            <div className="payroll-receipt-meta">
              {receiptSettlement.items.map((item:any)=><p key={item.id}><span>Orden {item.order_number}{item.delivered_at && ' · '+localDay(item.delivered_at)} · {item.commission_percent}%{Number(item.commission_adjustment) !== 0 && item.commission_adjustment != null ? ' · Ajuste '+money(item.commission_adjustment) : ''}</span><b>{money(item.commission_amount)}</b></p>)}
            </div>
            <div className="payroll-receipt-total">
              <span>Comisión total</span>
              <strong>{money(receiptSettlement.total)}</strong>
            </div>
            <footer>
              <span>Firma del técnico</span>
              <span>Firma de quien liquida</span>
            </footer>
            {receiptSettlement.compensation && <div className="payroll-receipt-meta">
              <p><span>Compensación #{receiptSettlement.compensation.id}</span><b>{money(receiptSettlement.compensation.amount)}</b></p>
              <p><span>{dateTime(receiptSettlement.compensation.created_at)} · {receiptSettlement.compensation.actor_name}</span><b>{receiptSettlement.compensation.reason}</b></p>
            </div>}
            {correction && <div className="payroll-correction payroll-receipt-actions">
              <label>Motivo<textarea value={correction.reason} maxLength={500} onChange={event=>setCorrection({...correction,reason:event.target.value})}/></label>
              <label><input type="checkbox" checked={correction.confirmed} onChange={event=>setCorrection({...correction,confirmed:event.target.checked})}/> Confirmo que recuperé el pago por el medio original.</label>
              {error && <p role="alert">{error}</p>}
              <Button variant="outline" onClick={()=>setCorrection(null)}>Cancelar</Button>
              <Button disabled={busy || correction.reason.trim().length<10 || !correction.confirmed} onClick={async()=>{
                if (busy) return;
                setBusy(true);setError('');
                try {
                  await post({action:'compensate-technician-settlement',settlementId:receiptSettlement.id,...correction});
                  const data=await load();
                  const updated=data.settlements.find((entry:any)=>String(entry.id)===String(receiptSettlement.id));
                  if(updated)showReceipt(updated,data);
                } catch(error:any){setError(error.message);}
                finally{setBusy(false);}
              }}>Registrar compensación</Button>
            </div>}
            <div className="payroll-receipt-actions">
              {!correction && !receiptSettlement.compensation && receiptSettlement.paid_at && Number(receiptSettlement.total)>0 && ['Efectivo','Transferencia'].includes(receiptSettlement.payment_method) &&
               <Button variant="outline" onClick={()=>{setError('');setCorrection({reason:'',confirmed:false});}}>Compensar</Button>}
              <Button
                variant="secondary"
                onClick={() => setReceiptSettlement(null)}
              >
                Cerrar
              </Button>
              <Button onClick={() => window.print()}>
                <Printer /> Imprimir
              </Button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
