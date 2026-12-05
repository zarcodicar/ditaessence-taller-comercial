'use client';

import { demoDocumentPhone } from './demo-privacy';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Banknote,
  CalendarDays,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Clock,
  LogOut,
  Plus,
  Printer,
  Wrench,
  Search,
  Smartphone,
  UserRound,
  X,
} from 'lucide-react';
import { SERVICE_TIME_ZONE, serviceDay, serviceDayOffset, serviceInstant, serviceDateTimeInput } from './service-time';
import { es } from 'date-fns/locale';
import { DayPicker } from 'react-day-picker';
import calendarStyles from './intake-calendar.module.css';
import { Button } from '@/components/ui/button';
import { Switch } from "@/components/ui/switch";
import { ReceptionPhotos, SavedServicePhotos } from './ServicePhotos';
import type { ReceiptSettings } from './receipt-settings';

const money = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
});
const moneyInput = (value: string | number) => {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits ? `$ ${Number(digits).toLocaleString('es-CO')}` : '';
};
export const SERVICE_STATUSES = [
  'Recibido',
  'En diagnóstico',
  'Esperando autorización del cliente',
  'En reparación',
  'Esperando repuesto',
  'Esperando respuesta del cliente',
  'Reparado / listo para entregar',
  'Entregado',
  'Sin reparación',
  'Cancelado',
];
const CLOSED_STATUSES = ['Entregado', 'Cancelado', 'Sin reparación'];
const HISTORY_STATUSES = [...CLOSED_STATUSES, 'Reparado / listo para entregar'];
const todayISO = () => serviceDayOffset(0);
const offsetISO = serviceDayOffset;
const emptyForm = {
  customerName: '',
  customerPhone: '',
  customerDocument: '',
  deviceType: 'Celular',
  deviceBrand: '',
  deviceModel: '',
  deviceIdentifier: '',
  devicePassword: '',
  accessories: '',
  physicalCondition: '',
  reportedIssue: '',
  plannedService: '',
  notes: '',
  estimatedTotal: '',
  partsCost: '',
  finalTotal: '',
};
const ORDERS_QUEUE = 'cellhouse-service-orders-queue-v2';
const local = <T,>(key: string, fallback: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) || '') as T;
  } catch {
    return fallback;
  }
};
const saveLocal = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
};

async function api(body: any) {
  const response = await fetch('/api/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data: any = await response.json();
  if (!response.ok)
    throw new Error(data.error || 'No fue posible completar la operación.');
  return data;
}

import { ServiceInventoryParts } from './ServiceInventoryParts';

export function ServiceOrders({
  initialSearch,
  storageScope,
  canCreate=true, canProcess=true, canChangeStatus=true, canTakePayment=true,
  canSetValue=true, canRecordPartCosts=true, canFinalize=true, canDeliver=true,
  receiptSettings,
  onNotice,
  onCashShift,
  isOwner,
  inventoryProducts = [],
  canManageStockParts = false,
  onInventoryChanged,
}: {
  initialSearch?: string;
  storageScope: string;
  canCreate?:boolean; canProcess?:boolean; canChangeStatus?:boolean; canTakePayment?:boolean;
  canSetValue?:boolean; canRecordPartCosts?:boolean; canFinalize?:boolean; canDeliver?:boolean;
  receiptSettings: ReceiptSettings;
  onNotice: (text: string) => void;
  onCashShift: (shift: any) => void;
  isOwner: boolean;
  inventoryProducts?: any[];
  canManageStockParts?: boolean;
  onInventoryChanged?: (state: unknown) => void;
}) {
  const queueKey = ORDERS_QUEUE + ':' + storageScope;
  const [legacyPending,setLegacyPending] = useState(0);
  const pendingReference = useRef(initialSearch);
  const [stockPartsOpen, setStockPartsOpen] = useState(false);
  const [orders, setOrders] = useState<any[]>([]),
    [search, setSearch] = useState(initialSearch || ''),
    [status, setStatus] = useState(''),
    [date, setDate] = useState(''),
    [listMode, setListMode] = useState<'all' | 'workshop' | 'ready' | 'history' | 'agenda'>(
      'all',
    ),
    [agendaDate, setAgendaDate] = useState(todayISO),
    [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false),
    [selected, setSelected] = useState<any>(null),
    [form, setForm] = useState<any>(emptyForm),
    [formError, setFormError] = useState(''),
    [busy, setBusy] = useState(false),
    [paymentModal, setPaymentModal] = useState(false),
    [statusModal, setStatusModal] = useState(''),
    [processModal, setProcessModal] = useState(false),
    [managementLookupOpen, setManagementLookupOpen] = useState(false),
    [autoPrintOrderId, setAutoPrintOrderId] = useState<number | null>(null);
  const [technicians, setTechnicians] = useState<any[]>([]);
  const [technicianFilter, setTechnicianFilter] = useState('');
  const [agendaWeek, setAgendaWeek] = useState(false);
  const paymentRequest = useRef<{ key: string; id: string } | null>(null);
  const paymentInFlight = useRef(false);
  const creatingRequest = useRef(false);
  const creationId = useRef<string | null>(null);
  const load = async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({
        resource: 'service-orders',
        search,
        status,
      });
      const response = await fetch(`/api/auth?${q}`, { cache: 'no-store' });
      const data: any = await response.json();
      if (!response.ok) throw new Error(data.error);
      setOrders(data.orders || []);
      const referenced=(data.orders || []).find((item:any)=>pendingReference.current && item.order_number===pendingReference.current);
      if (referenced){pendingReference.current=undefined;setSelected(referenced);}
      else if (selected)
        setSelected(
          (data.orders || []).find((item: any) => item.id === selected.id) ||
            null,
        );
      return data.orders || [];
    } catch (error: any) {
      if (!orders.length)
        onNotice(
          error.message ||
            'Sin conexión: no hay órdenes guardadas en este equipo.',
        );
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 180);
    return () => window.clearTimeout(timer);
  }, [search, status]);
  useEffect(() => {
    fetch('/api/auth?resource=service-technicians', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => setTechnicians(data.technicians || []))
      .catch(() => {});
  }, []);
  const create = async () => {
    if (creatingRequest.current) return;
    if (['customerName', 'customerPhone', 'customerDocument', 'deviceBrand', 'deviceModel'].some(key => !String(form[key] || '').trim())) {
      setFormError('Completa los datos obligatorios del cliente y del equipo.');
      return;
    }
    setFormError('');
    setBusy(true);
    creatingRequest.current = true;
    const clientId = creationId.current ??= crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
    const payload = { action: 'create-service-order', clientId, ...form };
    try {
      const data = await api(payload);
      if ('cashShift' in data) onCashShift(data.cashShift);
      onNotice(
        `Orden ${data.order.order_number} creada correctamente.`,
      );
      setCreating(false);
      setForm(emptyForm);
      const refreshed = await load();
      const createdOrder =
        refreshed?.find((o: any) => Number(o.id) === Number(data.order.id)) ||
        null;
      setSelected(createdOrder);
      if (createdOrder && form.printReceipt) setAutoPrintOrderId(Number(createdOrder.id));
    } catch (error: any) {
      setFormError(!navigator.onLine || error instanceof TypeError
        ? 'No se pudo confirmar la orden. Restablece la conexión y vuelve a intentar.'
        : error.message || 'No se pudo guardar la orden.');
    } finally {
      creatingRequest.current = false;
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!selected || autoPrintOrderId !== Number(selected.id)) return;
    const timer = window.setTimeout(() => {
      setAutoPrintOrderId(null);
      window.print();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [selected, autoPrintOrderId]);
  useEffect(() => {
    let syncing=false;
    const sync = async () => {
      const queued = local<any[]>(queueKey, []);
      if (!Array.isArray(queued) || !queued.length || syncing) return;
      setLegacyPending(queued.length);
      if (!navigator.onLine || !canCreate) return;
      syncing=true;
      try {
        const acknowledged=new Set<string>();
        for (const item of queued) {
          if (item?.action!=='create-service-order' || typeof item.clientId!=='string' || !item.clientId || item.devicePassword || Number(item.initialPayment || 0)!==0 || Number(item.partsCost || 0)!==0 || Number(item.finalTotal || 0)!==0) continue;
          try { await api(item); acknowledged.add(item.clientId); } catch { /* Se conserva para revisión o reintento. */ }
        }
        if (acknowledged.size) {
          const remaining=local<any[]>(queueKey, []).filter(item=>!acknowledged.has(item?.clientId));
          saveLocal(queueKey,remaining);
          setLegacyPending(remaining.length);
          onNotice('Se sincronizaron las recepciones antiguas confirmadas por el servidor.');
          await load();
        }
      } finally { syncing=false; }
    };
    window.addEventListener('online', sync);
    void sync();
    return () => window.removeEventListener('online', sync);
  }, [queueKey,canCreate]);
  const updateStatus = async (next: string, note = '', delivery: any = {}) => {
    if (!selected || next === selected.status) return;
    const selectedId = Number(selected.id);
    const needsReason = ['Cancelado', 'Sin reparación'].includes(next);
    if (needsReason && !note.trim())
      return onNotice(
        'El motivo es obligatorio para cancelar o dejar una orden sin reparación.',
      );
    setBusy(true);
    try {
      const result = await api({
        action: 'update-service-status',
        orderId: selected.id,
        status: next,
        note,
        ...delivery,
      });
      if (result.cashShift) onCashShift(result.cashShift);
      setStatusModal('');
      const refreshed = await load();
      if (next === 'Entregado') {
        const deliveredOrder = refreshed.find(
          (order: any) => Number(order.id) === selectedId,
        );
        setSelected(deliveredOrder || null);
        if (deliveredOrder) setAutoPrintOrderId(selectedId);
        onNotice(
          'Entrega registrada. Preparando las dos copias del recibo de entrega…',
        );
      } else {
        setSelected(null);
        onNotice(`Estado actualizado a ${next}.`);
      }
    } catch (error: any) {
      onNotice(error.message);
    } finally {
      setBusy(false);
    }
  };
  const processOrder = async (values: any) => {
    if (!selected) return;
    setBusy(true);
    try {
      await api({
        action: 'process-service-order',
        orderId: selected.id,
        ...values,
      });
      onNotice('Proceso técnico guardado en la orden.');
      setProcessModal(false);
      await load();
    } catch (error: any) {
      onNotice(error.message);
    } finally {
      setBusy(false);
    }
  };
  const addPayment = async (
    amount: number,
    paymentMethod: string,
    printReceipt = true,
  ) => {
    if (!selected || amount <= 0)
      return onNotice('Ingresa un valor de pago válido.');
    const selectedId = Number(selected.id);
    const kind = amount === Number(selected.final_total || 0) - Number(selected.paid_total || 0) ? 'Saldo' : 'Anticipo';
    if (paymentInFlight.current) return;
    const key = JSON.stringify([selectedId,amount,paymentMethod,kind]);
    if (paymentRequest.current?.key !== key) paymentRequest.current = {key,id:crypto.randomUUID()};
    const requestId = paymentRequest.current.id;
    paymentInFlight.current = true;
    setBusy(true);
    try {
      const data = await api({
        action: 'add-service-payment',
        requestId,
        orderId: selected.id,
        amount,
        paymentMethod,
        kind,
      });
      onCashShift(data.cashShift);
      paymentRequest.current = null;
      setPaymentModal(false);
      const refreshed = await load();
      const updatedOrder = refreshed.find(
        (order: any) => Number(order.id) === selectedId,
      );
      setSelected(updatedOrder || null);
      if (printReceipt && updatedOrder) {
        setAutoPrintOrderId(selectedId);
        onNotice(
          `Abono registrado en ${selected.order_number}. Preparando las dos copias del recibo actualizado…`,
        );
      } else onNotice(`${kind} registrado en ${selected.order_number}.`);
    } catch (error: any) {
      onNotice(error.message);
    } finally {
      paymentInFlight.current = false;
      setBusy(false);
    }
  };
  const openCreate = () => {
    creationId.current = null;
    setFormError('');
    setCreating(true);
  };
  const openManagementLookup = () => {
    setManagementLookupOpen(true);
  };
  const counts = useMemo(
    () => ({
      workshop: orders.filter(
        (order) =>
          !CLOSED_STATUSES.includes(order.status) &&
          order.status !== 'Reparado / listo para entregar',
      ).length,
      overdue: orders.filter(order => order.estimated_delivery_at && !CLOSED_STATUSES.includes(order.status) && serviceInstant(order.estimated_delivery_at).getTime() < Date.now()).length,
      ready: orders.filter(
        (order) => order.status === 'Reparado / listo para entregar',
      ).length,
    }),
    [orders],
  );
  const workshopOrders = useMemo(
    () =>
      orders.filter(
        (order) =>
          !CLOSED_STATUSES.includes(order.status) &&
          order.status !== 'Reparado / listo para entregar',
      ),
    [orders],
  );
  const historyOrders = useMemo(
    () => orders.filter((order) => HISTORY_STATUSES.includes(order.status)),
    [orders],
  );
  const readyOrders = useMemo(
    () =>
      orders.filter(
        (order) => order.status === 'Reparado / listo para entregar',
      ),
    [orders],
  );
  const allOrders = useMemo(() => orders, [orders]);
  const agendaOrders = useMemo(
    () =>
      orders
        .filter(
          (order) =>
            order.estimated_delivery_at &&
            (agendaWeek
              ? serviceDay(order.estimated_delivery_at) >= todayISO() && serviceDay(order.estimated_delivery_at) <= offsetISO(6)
              : serviceDay(order.estimated_delivery_at) === agendaDate),
        )
        .sort((a, b) => serviceInstant(a.estimated_delivery_at).getTime() - serviceInstant(b.estimated_delivery_at).getTime()),
    [orders, agendaDate, agendaWeek],
  );
  const visibleOrders =
    listMode === 'history'
      ? historyOrders
      : listMode === 'ready'
        ? readyOrders
        : listMode === 'agenda'
          ? agendaOrders
          : listMode === 'all'
            ? allOrders
            : workshopOrders;
  const normalizedSearch = search.trim().toLocaleLowerCase('es-CO');
  const filteredOrders = useMemo(
    () =>
      visibleOrders.filter((order) => {
        const matchesSearch =
          !normalizedSearch ||
          [
            order.order_number,
            order.customer_name,
            order.customer_phone,
            order.customer_document,
            order.device_brand,
            order.device_model,
            order.device_identifier,
          ].some((value) =>
            String(value || '')
              .toLocaleLowerCase('es-CO')
              .includes(normalizedSearch),
          );
        const matchesStatus = !status || order.status === status;
        const orderDate = serviceDay(
          listMode === 'agenda'
            ? order.estimated_delivery_at
            : listMode === 'ready'
            ? order.repair_completed_at || order.updated_at || order.created_at
            : listMode === 'history'
              ? order.delivered_at ||
                order.repair_completed_at ||
                order.updated_at ||
                order.created_at
              : order.created_at,
        );
        return matchesSearch && matchesStatus && (!technicianFilter || String(order.technician_user_id) === technicianFilter) && (listMode === 'agenda' || !date || orderDate === date);
      }),
    [visibleOrders, normalizedSearch, status, date, listMode, technicianFilter],
  );
  const workspaceCopy = {
    all: {
      eyebrow: 'Vista general',
      title: 'Todas las órdenes',
      description: 'Aquí ves todas las órdenes, incluidas las que ya se entregaron o cancelaron.',
      countLabel: 'órdenes en total',
    },
    workshop: {
      eyebrow: 'Taller',
      title: 'Órdenes que ya están dentro',
      description: 'Consulta y actualiza los equipos que siguen en atención.',
      countLabel: 'en taller',
    },
    ready: {
      eyebrow: 'Entrega pendiente',
      title: 'Órdenes listas para entregar',
      description: 'Equipos terminados que esperan ser retirados por el cliente.',
      countLabel: 'listas para entregar',
    },
    history: {
      eyebrow: 'Registro',
      title: 'Historial de órdenes finalizadas',
      description: 'Consulta órdenes entregadas, canceladas o sin reparación.',
      countLabel: 'en historial',
    },
    agenda: {
      eyebrow: 'Programación',
      title: 'Agenda de entregas prometidas',
      description: 'Consulta los equipos programados para entregar en cada fecha y hora.',
      countLabel: 'programadas',
    },
  }[listMode];
  return (
    <section className="service-view">
      <header className="service-heading">
        <div>
          <span>
            <ClipboardList /> Taller integrado
          </span>
          <h2>Órdenes de servicio</h2>
          <p>
            Recibe equipos, documenta la reparación, registra pagos y consulta
            cada cambio.
          </p>
        </div>
        <Button className="service-main-action" disabled={!canCreate} onClick={openCreate}><Plus /> Nueva orden</Button>
      </header>
      {legacyPending>0 && <p role="status" className="service-form-error">{legacyPending===1?'Una recepción anterior requiere revisión o sincronización.':`${legacyPending} recepciones anteriores requieren revisión o sincronización.`} Las operaciones con abono se conservan en este navegador para que el propietario las revise con el turno correspondiente.</p>}
      <div className="service-metrics">
        <article>
          <b>{orders.length}</b>
          <span>Órdenes encontradas</span>
        </article>
        <article>
          <b>{counts.workshop}</b>
          <span>Órdenes en taller</span>
        </article>
        <article>
          <b>{counts.ready}</b>
          <span>Listas para entregar</span>
        </article>
        <article>
          <b>{counts.overdue}</b>
          <span>Entregas atrasadas</span>
        </article>
      </div>
      <section className="service-workflow" aria-label="Flujo de órdenes de servicio">
        <button className="service-workflow-card service-workflow-card-management" onClick={openManagementLookup}>
          <span className="service-workflow-icon"><ClipboardCheck /></span>
          <span><b>Gestionar orden</b><small>Actualiza estado o finaliza la reparación</small></span>
        </button>
        <button className={`service-workflow-card service-workflow-card-agenda ${listMode === 'agenda' ? 'is-active' : ''}`} onClick={() => { setListMode(listMode === 'agenda' ? 'all' : 'agenda'); setStatus(''); setDate(''); }}>
          <span className="service-workflow-icon"><CalendarDays /></span>
          <span><b>{listMode === 'agenda' ? 'Volver a órdenes' : 'Agenda técnica'}</b><small>Programación por fecha y hora</small></span>
        </button>
      </section>
      {listMode === 'agenda' ? (
        <AgendaBoard
          date={agendaDate}
          setDate={(day: string) => { setAgendaWeek(false); setAgendaDate(day); }}
          week={agendaWeek}
          openWeek={() => setAgendaWeek(true)}
          technicianSelect={<select aria-label="Filtrar por técnico" value={technicianFilter} onChange={event => setTechnicianFilter(event.target.value)}><option value="">Todos los técnicos</option>{technicians.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select>}
          search={search}
          setSearch={setSearch}
          loading={loading}
          orders={filteredOrders}
          open={(order: any) => setSelected(order)}
        />
      ) : <>
      <section id="service-workshop" className="service-workspace-heading">
        <div>
          <span>{workspaceCopy.eyebrow}</span>
          <h3>{workspaceCopy.title}</h3>
          <p>{workspaceCopy.description}</p>
        </div>
        <div className="service-workspace-actions" role="group" aria-label="Vistas de órdenes">
          <b>{filteredOrders.length} {workspaceCopy.countLabel}</b>
          <Button variant="outline" aria-pressed={listMode === 'all'} onClick={() => { setListMode('all'); setStatus(''); }}>
            Todas
          </Button>
          <Button variant="outline" aria-pressed={listMode === 'workshop'} onClick={() => { setListMode('workshop'); setStatus(''); }}>
            En taller
          </Button>
          <Button variant="outline" aria-pressed={listMode === 'ready'} onClick={() => { setListMode('ready'); setStatus('Reparado / listo para entregar'); }}>
            Listas para entregar
          </Button>
          <Button variant="outline" aria-pressed={listMode === 'history'} onClick={() => { setListMode('history'); setStatus(''); }}>
            Historial
          </Button>
        </div>
      </section>
      <div className="service-toolbar service-order-filters">
        <label className="service-order-search">
          <Search />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Buscar órdenes"
            placeholder="Buscar orden, cliente, teléfono, documento, IMEI o equipo"
          />
        </label>
        <select
          aria-label="Filtrar por estado"
          value={status}
          onChange={(event) => {
            const nextStatus = event.target.value;
            setStatus(nextStatus);
            if (nextStatus === 'Reparado / listo para entregar') {
              setListMode('ready');
            } else if (CLOSED_STATUSES.includes(nextStatus)) {
              setListMode('history');
            } else if (nextStatus) {
              setListMode('workshop');
            }
          }}
        >
          <option value="">Todos los estados</option>
          {SERVICE_STATUSES.map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>
        <label>
          Fecha
          <input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        <select aria-label="Filtrar por técnico" value={technicianFilter} onChange={event => setTechnicianFilter(event.target.value)}><option value="">Todos los técnicos</option>{technicians.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setTechnicianFilter('');
            setDate('');
            setStatus('');
            setSearch('');
          }}
        >
          Limpiar filtros
        </Button>
      </div>
      {loading ? (
        <p className="service-empty">Cargando órdenes…</p>
      ) : filteredOrders.length ? (
        <div className="service-list">
          {filteredOrders.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              open={() => setSelected(order)}
            />
          ))}
        </div>
      ) : (
        <div className="service-empty workflow-state">
          {!orders.length && listMode === 'all' && !search && !status && !date ? <p>Aún no hay órdenes de servicio. Usa «Nueva orden» para registrar el primer equipo.</p> : <p>{listMode === 'all'
            ? 'No hay órdenes registradas con este filtro.'
            : listMode === 'history'
            ? 'No hay órdenes finalizadas con este filtro.'
            : listMode === 'ready'
              ? 'No hay órdenes listas para entregar con este filtro.'
              : 'No hay órdenes dentro del taller con este filtro.'}</p>}
        </div>
      )}</>}
      {managementLookupOpen && (
        <OrderLookupModal
          mode="management"
          orders={orders}
          close={() => setManagementLookupOpen(false)}
          continueWithOrder={(order: any) => {
            setManagementLookupOpen(false);
            setSelected(order);
          }}
        />
      )}
      {creating && (
        <ServiceForm
          canTakePayment={canTakePayment}
          canSetValue={canSetValue}
          form={form}
          setForm={setForm}
          orders={orders}
          close={() => { setFormError(''); setForm(emptyForm); setCreating(false); }}
          save={create}
          busy={busy}
          formError={formError}
          clearFormError={() => setFormError('')}
        />
      )}
      {paymentModal && selected && (
        <PaymentModal
          order={selected}
          close={() => setPaymentModal(false)}
          save={addPayment}
          busy={busy}
        />
      )}
      {statusModal && selected && (
        <StatusModal
          isOwner={isOwner}
          canTakePayment={canTakePayment}
          status={statusModal}
          order={selected}
          close={() => setStatusModal('')}
          save={updateStatus}
          busy={busy}
        />
      )}
      {processModal && selected && (
        <ProcessModal
          order={selected}
          canSetValue={canSetValue}
          canRecordPartCosts={canRecordPartCosts}
          canFinalize={canFinalize}
          technicians={technicians}
          supplierValues={rememberedSupplierValues(orders)}
          close={() => setProcessModal(false)}
          save={processOrder}
          busy={busy}
        />
      )}
      {selected && canManageStockParts && stockPartsOpen && <ServiceInventoryParts order={selected} products={inventoryProducts} onClose={() => setStockPartsOpen(false)} onSaved={(state, movements, partsCost) => {
        onInventoryChanged?.(state);
        setSelected((current: any) => current ? { ...current, parts_cost: partsCost, stock_movements: movements } : current);
      }} />}
      {selected && (
        <ServiceDetail
          order={selected}
          onRescheduled={() => void load()}
          receiptSettings={receiptSettings}
          close={() => { setSelected(null); setStockPartsOpen(false); }}
          requestStatus={canChangeStatus || canDeliver ? setStatusModal : undefined}
          canChangeStatus={canChangeStatus}
          canDeliver={canDeliver}
          openPayment={canTakePayment ? ()=>setPaymentModal(true) : undefined}
          openProcess={canProcess ? ()=>setProcessModal(true) : undefined}
          openStockParts={canManageStockParts ? () => setStockPartsOpen(true) : undefined}
          busy={busy}
          isOwner={isOwner}
        />
      )}
    </section>
  );
}

function AgendaBoard({ date, setDate, week, openWeek, technicianSelect, search, setSearch, loading, orders, open }: any) {
  const label = week ? "Próximos siete días" : date
    ? new Intl.DateTimeFormat('es-CO', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: SERVICE_TIME_ZONE,
      }).format(new Date(date + 'T12:00:00-05:00'))
    : 'Selecciona una fecha';
  return (
    <section id="service-workshop" className="service-agenda">
      <header className="service-agenda-hero">
        <div className="service-agenda-title">
          <span><CalendarDays /></span>
          <div>
            <small>PROGRAMACIÓN DEL TALLER</small>
            <h3>Agenda técnica</h3>
            <p>Revisa a qué hora se prometió cada equipo y abre la orden con un clic.</p>
          </div>
        </div>
        <b>{orders.length} {orders.length === 1 ? 'equipo programado' : 'equipos programados'}</b>
      </header>
      <div className="service-agenda-tools">
        <div className="service-agenda-days" aria-label="Seleccionar fecha de agenda">
          <button className={!week && date === todayISO() ? 'is-active' : ''} onClick={() => setDate(todayISO())}>Hoy</button>
          <button className={!week && date === offsetISO(1) ? 'is-active' : ''} onClick={() => setDate(offsetISO(1))}>Mañana</button>
          <button className={week ? 'is-active' : ''} onClick={openWeek}>Semana</button>
          <label>
            <CalendarDays />
            <span>{label}</span>
            <input aria-label="Elegir fecha" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
        </div>
        <label className="service-agenda-search">
          <Search />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar cliente, orden o equipo"
          />
        </label>
        {technicianSelect}
      </div>
      <div className="service-agenda-day">
        <div>
          <span>{week ? 'AGENDA SEMANAL' : 'AGENDA DEL DÍA'}</span>
          <h4>{label}</h4>
        </div>
        <small>Hora de Colombia</small>
      </div>
      {loading ? <p className="service-empty">Cargando agenda…</p> : orders.length ? (
        <div className="service-agenda-list">
          {orders.map((order: any) => {
            const promised = serviceInstant(order.estimated_delivery_at);
            const overdue = !CLOSED_STATUSES.includes(order.status) && promised.getTime() < Date.now();
            return (
              <button key={order.id} className="service-agenda-card" onClick={() => open(order)}>
                <div className="service-agenda-time">
                  <Clock />
                  <b>{promised.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: SERVICE_TIME_ZONE })}</b>
                  {week && <small>{promised.toLocaleDateString('es-CO', { timeZone: SERVICE_TIME_ZONE })}</small>}
                </div>
                <div className="service-agenda-line" />
                <div className="service-agenda-device">
                  <span><Smartphone /></span>
                  <div>
                    <small>ORDEN {order.order_number}</small>
                    <b>{order.device_brand} {order.device_model}</b>
                    <p>{order.customer_name} · {order.technician_name || 'Sin técnico asignado'}</p>
                    {overdue && <small className="service-order-overdue">Entrega atrasada</small>}
                  </div>
                </div>
                <span className={`service-status status-${String(order.status).replace(/\W/g, '-').toLowerCase()}`}>{order.status}</span>
                <ChevronRight />
              </button>
            );
          })}
        </div>
      ) : (
        <div className="service-agenda-empty">
          <CalendarDays />
          <b>No hay equipos programados</b>
          <p>Prueba otra fecha o ajusta la búsqueda y el técnico. Las órdenes aparecen cuando tienen una fecha prometida.</p>
        </div>
      )}
    </section>
  );
}

export function ServiceOrderExit({
  receiptSettings,
  onNotice,
  onCashShift,
  canTakePayment,
}: {
  receiptSettings: ReceiptSettings;
  onNotice: (text: string) => void;
  onCashShift: (shift: any) => void;
  canTakePayment: boolean;
}) {
  const [orders, setOrders] = useState<any[]>([]);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [selected, setSelected] = useState<any>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [autoPrintOrderId, setAutoPrintOrderId] = useState<number | null>(null);

  const load = async () => {
    const response = await fetch('/api/auth?resource=service-orders', {
      cache: 'no-store',
    });
    const data: any = await response.json();
    if (!response.ok) throw new Error(data.error || 'No fue posible consultar las órdenes.');
    setOrders(data.orders || []);
    return data.orders || [];
  };
  const open = async () => {
    try {
      await load();
      setLookupOpen(true);
    } catch (error: any) {
      onNotice(error.message);
    }
  };
  const deliver = async (next: string, note = '', delivery: any = {}) => {
    if (!selected || next !== 'Entregado') return;
    setBusy(true);
    const selectedId = Number(selected.id);
    try {
      const data = await api({
        action: 'update-service-status',
        orderId: selectedId,
        status: 'Entregado',
        note,
        ...delivery,
      });
      if (data.cashShift) onCashShift(data.cashShift);
      const refreshed = await load();
      const delivered = refreshed.find((order: any) => Number(order.id) === selectedId);
      setConfirming(false);
      setSelected(delivered || null);
      if (delivered) setAutoPrintOrderId(selectedId);
      onNotice('Entrega registrada. Preparando las dos copias del recibo…');
    } catch (error: any) {
      onNotice(error.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!selected || autoPrintOrderId !== Number(selected.id)) return;
    const timer = window.setTimeout(() => {
      setAutoPrintOrderId(null);
      window.print();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [selected, autoPrintOrderId]);

  return (
    <>
      <section className="pos-service-exit">
        <div>
          <span><LogOut /> Entrega de equipos</span>
          <small>{canTakePayment ? 'Busca una orden lista, registra el pago y entrégala al cliente.' : 'Busca una orden lista y pagada para entregarla al cliente.'}</small>
        </div>
        <Button variant="secondary" className="pos-deliver-order" onClick={() => void open()}>
          <LogOut /> Entregar orden
        </Button>
      </section>
      {lookupOpen && (
        <OrderLookupModal
          mode="delivery"
          orders={orders}
          close={() => setLookupOpen(false)}
          continueWithOrder={(order: any) => {
            setLookupOpen(false);
            setSelected(order);
            setConfirming(true);
          }}
        />
      )}
      {confirming && selected && (
        <StatusModal
          isOwner={false}
          canTakePayment={canTakePayment}
          status="Entregado"
          order={selected}
          close={() => setConfirming(false)}
          save={deliver}
          busy={busy}
        />
      )}
      {selected?.status === 'Entregado' && !confirming && (
        <ServiceDetail
          order={selected}
          receiptSettings={receiptSettings}
          close={() => setSelected(null)}
          requestStatus={() => {}}
          openPayment={() => {}}
          openProcess={() => {}}
          busy={false}
          isOwner={false}
          showActions={false}
        />
      )}
    </>
  );
}

function OrderLookupModal({ mode, orders, close, continueWithOrder }: any) {
  const [reference, setReference] = useState('');
  const delivery = mode === 'delivery';
  const normalizedReference = reference.trim().toLocaleLowerCase('es-CO');
  const matchesReference = (order: any) =>
    [
      order.order_number,
      order.customer_document,
      order.customer_phone,
      order.device_identifier,
    ].some((value) =>
      String(value || '').toLocaleLowerCase('es-CO').includes(normalizedReference),
    );
  const eligibleOrder = normalizedReference
    ? orders.find(
        (order: any) =>
          (delivery
            ? order.status === 'Reparado / listo para entregar'
            : !CLOSED_STATUSES.includes(order.status)) &&
          matchesReference(order),
      )
    : null;
  const otherOrder = normalizedReference
    ? orders.find((order: any) => matchesReference(order))
    : null;

  return (
    <div className="service-modal-backdrop" role="presentation">
      <section className="service-modal service-delivery-modal" role="dialog" aria-modal="true" aria-labelledby="delivery-title">
        <header>
          <div>
            <h3 id="delivery-title">{delivery ? 'Entrega de orden' : 'Gestionar orden'}</h3>
            <p>{delivery ? 'Escribe la referencia, código de retiro, documento, teléfono o IMEI.' : 'Busca la orden para actualizar su estado, proceso técnico o finalizar la reparación.'}</p>
          </div>
          <button aria-label="Cerrar" onClick={close}><X /></button>
        </header>
        <div className="service-delivery-content">
          <label className="service-delivery-search">
            <Search />
            <input
              autoFocus
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && eligibleOrder) continueWithOrder(eligibleOrder);
              }}
              placeholder="Ej. 035, documento, teléfono o IMEI"
            />
          </label>
          {!normalizedReference && (
            <p className="service-delivery-help">{delivery ? 'Primero identifica la orden. Solo se puede entregar una orden que ya esté terminada y lista.' : 'Primero identifica la orden. Desde el siguiente paso podrás cambiar el estado, documentar el proceso técnico o dejarla lista para entrega.'}</p>
          )}
          {eligibleOrder && (
            <article className="service-delivery-match">
              <span><ClipboardCheck /></span>
              <div>
                <small>{delivery ? 'Orden encontrada y lista para entregar' : 'Orden encontrada para gestionar'}</small>
                <h4>{eligibleOrder.order_number} · {eligibleOrder.device_brand} {eligibleOrder.device_model}</h4>
                <p>{eligibleOrder.customer_name} · {eligibleOrder.customer_phone || 'Sin teléfono'}</p>
                <p>{delivery ? <>Saldo pendiente: <b>{money.format(Math.max(0, Number(eligibleOrder.final_total || eligibleOrder.estimated_total || 0) - Number(eligibleOrder.paid_total || 0)))}</b></> : <>Estado actual: <b>{eligibleOrder.status}</b></>}</p>
              </div>
              <Button onClick={() => continueWithOrder(eligibleOrder)}>
                {delivery ? 'Continuar con entrega' : 'Gestionar esta orden'}
                <ChevronRight />
              </Button>
            </article>
          )}
          {normalizedReference && !eligibleOrder && otherOrder && (
            <p className="service-delivery-warning">
              {delivery ? <>Encontramos la orden <b>{otherOrder.order_number}</b>, pero está en estado <b>{otherOrder.status}</b>. Debe estar marcada como “Reparado / listo para entregar” antes de registrar la entrega.</> : <>Encontramos la orden <b>{otherOrder.order_number}</b>, pero está en estado <b>{otherOrder.status}</b>. Ya fue cerrada y queda disponible únicamente en el historial.</>}
            </p>
          )}
          {normalizedReference && !eligibleOrder && !otherOrder && (
            <p className="service-delivery-warning">No encontramos una orden con esa referencia. Verifica el código e inténtalo de nuevo.</p>
          )}
        </div>
        <footer><Button variant="outline" onClick={close}>Cancelar</Button></footer>
      </section>
    </div>
  );
}

function formatServiceDateTime(value: any) {
  const date = serviceInstant(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short', timeZone: SERVICE_TIME_ZONE });
}

function paymentKindLabel(kind: string) {
  return kind === 'Anticipo' ? 'Abono' : kind === 'Saldo' ? 'Pago de saldo' : 'Pago';
}

function OrderCard({ order, open }: any) {
  const total = Number(order.final_total || order.estimated_total || 0);
  const balance = Math.max(0, total - Number(order.paid_total || 0));
  const quoted = total > 0 || order.intake_quoted === true;
  const promised = formatServiceDateTime(order.estimated_delivery_at);
  const overdue = promised && !CLOSED_STATUSES.includes(order.status) && serviceInstant(order.estimated_delivery_at).getTime() < Date.now();
  return (
    <button
      className={`service-order-card ${CLOSED_STATUSES.includes(order.status) ? 'service-order-card-closed' : ''}`}
      onClick={open}
    >
      <div className="service-device">
        <span>
          <Smartphone />
        </span>
        <div>
          <b>
            {order.order_number} · {order.device_brand} {order.device_model}
          </b>
          <small>
            {order.customer_name} · {order.customer_phone}
          </small>
        </div>
      </div>
      <div className="service-order-schedule">
        <small>{order.technician_name || 'Sin técnico asignado'}</small>
        <small className={overdue ? 'service-order-overdue' : ''}>{promised ? 'Prometida · ' + promised : 'Sin fecha prometida'}</small>
      </div>
      <span
        className={`service-status status-${String(order.status).replace(/\W/g, '-').toLowerCase()}`}
      >
        {order.status}
      </span>
      <div className="service-money">
        <small>{quoted ? 'Saldo pendiente' : 'Valor estimado'}</small>
        <b>{quoted ? money.format(balance) : 'Por cotizar'}</b>
      </div>
      <ChevronRight />
    </button>
  );
}

function rememberedDeviceValues(orders: any[], field: string) {
  const values = new Map<string, { value: string; count: number; last: number }>();

  orders.forEach((order, index) => {
    const value = String(order[field] || '').trim();
    if (!value) return;
    const key = value.toLocaleLowerCase('es-CO');
    const previous = values.get(key);
    values.set(key, {
      value: previous?.value || value,
      count: (previous?.count || 0) + 1,
      last: index,
    });
  });

  return [...values.values()]
    .sort((a, b) => b.count - a.count || b.last - a.last || a.value.localeCompare(b.value, 'es-CO'))
    .map((entry) => entry.value);
}

function rememberedSupplierValues(orders: any[]) {
  const values = new Map<string, { value: string; count: number; last: number }>();
  orders.forEach((order, orderIndex) => {
    (Array.isArray(order.parts) ? order.parts : []).forEach((part: any, partIndex: number) => {
      const value = String(part?.supplier || '').trim();
      if (!value) return;
      const key = value.toLocaleLowerCase('es-CO');
      const previous = values.get(key);
      values.set(key, { value: previous?.value || value, count: (previous?.count || 0) + 1, last: orderIndex * 1000 + partIndex });
    });
  });
  return [...values.values()].sort((a, b) => b.count - a.count || b.last - a.last || a.value.localeCompare(b.value, 'es-CO')).map((entry) => entry.value);
}

function PartSupplierField({ value, onChange, values }: any) {
  const [open, setOpen] = useState(false);
  const query = String(value || '').trim().toLocaleLowerCase('es-CO');
  const suggestions = values.filter((item: string) => !query || item.toLocaleLowerCase('es-CO').includes(query)).slice(0, 8);
  return <div className="service-memory-field service-part-supplier"><label>Proveedor<input value={value} onFocus={() => setOpen(true)} onBlur={() => window.setTimeout(() => setOpen(false), 150)} onChange={(event) => { onChange(event.target.value); setOpen(true); }} placeholder="Selecciona o escribe un proveedor" autoComplete="off" /></label>{open && values.length > 0 && <div className="service-memory-menu" role="listbox" aria-label="Proveedores usados anteriormente"><small>{query ? 'Coincidencias anteriores' : 'Proveedores más usados'}</small>{suggestions.length ? suggestions.map((item: string) => <button type="button" key={item} role="option" onMouseDown={(event) => event.preventDefault()} onClick={() => { onChange(item); setOpen(false); }}>{item}</button>) : <p>No hay coincidencias guardadas.</p>}</div>}</div>;
}

function DeviceMemoryField({
  field,
  label,
  placeholder,
  values,
  form,
  setForm,
}: any) {
  const [open, setOpen] = useState(false);
  const query = String(form[field] || '').trim().toLocaleLowerCase('es-CO');
  const suggestions = values
    .filter((value: string) => !query || value.toLocaleLowerCase('es-CO').includes(query))
    .slice(0, 8);

  return (
    <div className="service-memory-field">
      <label htmlFor={`service-${field}`}>
        {label} *
      </label>
      <input
        id={`service-${field}`}
        required
        value={form[field]}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onChange={(event) => {
          setForm({ ...form, [field]: event.target.value });
          setOpen(true);
        }}
        placeholder={placeholder}
        autoComplete="off"
      />
      {open && values.length > 0 && (
        <div className="service-memory-menu" role="listbox" aria-label={`${label} usados anteriormente`}>
          <small>{query ? 'Coincidencias anteriores' : 'Usados con frecuencia'}</small>
          {suggestions.length ? (
            suggestions.map((value: string) => (
              <button
                type="button"
                key={value}
                role="option"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setForm({ ...form, [field]: value });
                  setOpen(false);
                }}
              >
                {value}
              </button>
            ))
          ) : (
            <p>No hay coincidencias guardadas.</p>
          )}
        </div>
      )}
    </div>
  );
}

type IntakeCustomer = { name: string; phone: string; document: string };

function IntakeCustomerSearch({ select }: { select: (customer: IntakeCustomer) => void }) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<{ query: string; customers: IntakeCustomer[]; failed?: boolean }>();
  const term = query.trim();
  useEffect(() => {
    if (term.length < 3) return;
    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/auth?resource=service-customers&search=' + encodeURIComponent(term), { signal: request.signal, cache: 'no-store' });
        if (!response.ok) throw new Error();
        const data = await response.json();
        setResult({ query: term, customers: data.customers });
      } catch {
        if (request.signal.aborted) return;
        setResult({ query: term, customers: [], failed: true });
      }
    }, 200);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [term]);
  const matches = result?.query === term ? result : undefined;
  return <div className="service-wide intake-customer-search">
    <label>Buscar cliente existente<input type="search" autoComplete="off" maxLength={100} value={query} onChange={event => setQuery(event.target.value)} placeholder="Nombre, teléfono o documento" /></label>
    {term.length >= 3 && <div className="intake-customer-results" aria-live="polite">
      {!matches && <p>Buscando clientes…</p>}
      {matches?.failed && <p>No se pudo consultar el historial. Puedes ingresar los datos del cliente.</p>}
      {matches && !matches.failed && !matches.customers.length && <p>Sin coincidencias. Puedes ingresar los datos del cliente.</p>}
      {matches?.customers.map(customer => <button type="button" key={JSON.stringify(customer)} onClick={() => { select(customer); setQuery(''); }}>
        <b>{customer.name}</b><small>{[customer.phone, customer.document].filter(Boolean).join(' · ')}</small>
      </button>)}
    </div>}
  </div>;
}

function ServiceForm({ canTakePayment=true, canSetValue=true, form, setForm, orders, close, save, busy, formError, clearFormError }: any) {
  const brands = useMemo(() => rememberedDeviceValues(orders, 'device_brand'), [orders]);
  const models = useMemo(() => rememberedDeviceValues(orders, 'device_model'), [orders]);
  const [showKey, setShowKey] = useState(false);
  const [discard, setDiscard] = useState(false);
  const dirty = Object.entries(form).some(([key, value]) => Array.isArray(value) ? value.length > 0 : Boolean(value) && value !== emptyForm[key as keyof typeof emptyForm]);
  const quoted = String(form.estimatedTotal ?? '') !== '';
  const balance = Math.max(0, Number(form.estimatedTotal || 0) - Number(form.initialPayment || 0));
  const update = (values: Record<string, unknown>) => {
    clearFormError();
    setForm((current: any) => ({ ...current, ...values }));
  };
  const requestClose = () => {
    if (busy) return;
    if (dirty) setDiscard(true);
    else close();
  };
  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy]);
  const field = (key: string, label: string, placeholder = '', required = false, type = 'text') => (
    <label>{label}{required ? ' *' : ''}
      <input required={required} type={type} value={form[key] ?? ''} onChange={event => update({ [key]: event.target.value })} placeholder={placeholder} />
    </label>
  );
  const area = (key: string, label: string, placeholder: string) => (
    <label className="service-wide">{label}<textarea rows={2} value={form[key] || ''} onChange={event => update({ [key]: event.target.value })} placeholder={placeholder} /></label>
  );
  const moneyField = (key: string, label: string, placeholder: string) => (
    <label>{label}<input type="text" inputMode="numeric" value={moneyInput(form[key] ?? '')} onChange={event => update({ [key]: event.target.value.replace(/\D/g, '') })} placeholder={placeholder} /></label>
  );
  return (
    <div className="service-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) requestClose(); }}>
      <form className="service-modal service-intake-modal service-intake-redesign" role="dialog" aria-modal="true" aria-labelledby="service-intake-title"
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); if (discard) setDiscard(false); else requestClose(); } }}
        onSubmit={event => { event.preventDefault(); if (!busy && !discard) void save(); }}>
        <header>
          <div><h3 id="service-intake-title">Nueva orden de servicio</h3><p>Recepción del equipo · Los campos marcados con * son obligatorios.</p></div>
          <button type="button" aria-label="Cerrar" disabled={busy} onClick={requestClose}><X /></button>
        </header>
        <div className="service-form intake-layout">
          <section className="intake-block">
            <h4><UserRound /> Información del cliente</h4>
            <IntakeCustomerSearch select={customer => update({customerName: customer.name, customerPhone: customer.phone, customerDocument: customer.document})} />
            {field('customerName', 'Nombre completo', 'Nombre y apellido', true)}
            {field('customerPhone', 'Teléfono', 'Ej. 315 000 0000', true, 'tel')}
            {field('customerDocument', 'Documento', 'Número de documento', true)}
          </section>
          <section className="intake-block">
            <h4><Smartphone /> Información del equipo</h4>
            <label>Tipo de dispositivo<select value={form.deviceType} onChange={event => update({deviceType: event.target.value})}>
              {['Celular','Computador portátil','Computador de escritorio','Tablet','Consola','Otro'].map(type => <option key={type}>{type}</option>)}
            </select></label>
            {field('deviceIdentifier', 'IMEI o serial', 'Opcional')}
            <DeviceMemoryField field="deviceBrand" label="Marca" placeholder="Ej. Samsung" values={brands} form={form} setForm={setForm} />
            <DeviceMemoryField field="deviceModel" label="Modelo" placeholder="Ej. Galaxy A54" values={models} form={form} setForm={setForm} />
            <div className="intake-key service-wide">
              {field('devicePassword','Clave, patrón o contraseña','Opcional',false,showKey ? 'text' : 'password')}
              <Button type="button" variant="outline" aria-pressed={showKey} onClick={() => setShowKey(value => !value)}>{showKey ? 'Ocultar' : 'Mostrar'}</Button>
            </div>
            {field('accessories','Accesorios recibidos','Cargador, funda, SIM…')}
            {field('physicalCondition','Estado físico al recibir','Rayones, golpes, pantalla…')}
          </section>
          <section className="intake-block">
            <h4><CalendarDays /> Servicio y programación</h4>
            {area('plannedService','Diagnóstico o reparación prevista','Trabajo que se revisará')}
            <ModernDateTimeField value={form.estimatedDeliveryAt || ''} onChange={(estimatedDeliveryAt: string) => update({ estimatedDeliveryAt })} />
            {area('notes','Observaciones internas','Información adicional')}
          </section>
          <section className="intake-block">
            <h4><Banknote /> Valores y recepción</h4>
            {canSetValue && moneyField('estimatedTotal','Valor estimado', 'Por cotizar')}
            {canTakePayment && moneyField('initialPayment','Abono inicial', 'Opcional')}
            {canTakePayment && Number(form.initialPayment) > 0 && <label>Medio de pago<select value={form.initialPaymentMethod || 'Efectivo'} onChange={event => update({initialPaymentMethod: event.target.value})}>
              <option>Efectivo</option><option>Tarjeta</option><option>Transferencia</option>
            </select></label>}
            <p className="intake-balance service-wide" aria-live="polite"><span>{quoted ? 'Saldo pendiente estimado' : 'Estado de la cotización'}</span><b>{quoted ? money.format(balance) : 'Por cotizar'}</b></p>
            <ReceptionPhotos value={form.photos || []} onChange={photos => update({photos})} />
            <label className="service-wide service-payment-print-option">
              <Switch checked={Boolean(form.printReceipt)} onCheckedChange={printReceipt => update({printReceipt})} />
              <span><b>Imprimir dos copias al guardar</b><small>Una para el cliente y otra para el taller.</small></span>
            </label>
          </section>
        </div>
        <footer>
          {formError && <p className="service-form-error intake-footer-message" role="alert">{formError}</p>}
          {discard ? <>
            <p className="intake-footer-message" role="alert">Hay cambios sin guardar. ¿Quieres descartarlos?</p>
            <Button type="button" variant="destructive" onClick={close}>Descartar cambios</Button>
            <Button type="button" autoFocus onClick={() => setDiscard(false)}>Seguir editando</Button>
          </> : <>
            <Button type="button" variant="outline" className="service-cancel-button" disabled={busy} onClick={requestClose}>Cancelar</Button>
            <Button type="submit" className="service-intake-save" disabled={busy}>{busy ? 'Guardando…' : form.printReceipt ? 'Crear e imprimir' : 'Crear orden'}</Button>
          </>}
        </footer>
      </form>
    </div>
  );
}

function IntakeTimeNumber({ label, value, min, max, onChange }: {
  label: string; value: number; min: number; max: number; onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const adjust = (delta: number) => {
    setDraft(null);
    onChange(Math.max(min, Math.min(max, value + delta)));
  };
  return <div className="intake-time-number">
    <label>{label}<input type="number" inputMode="numeric" required min={min} max={max} step={1}
      value={draft ?? String(value).padStart(2, '0')}
      onChange={event => {
        const raw = event.target.value;
        const next = Number(raw);
        setDraft(raw);
        if (/^\d{1,2}$/.test(raw) && next >= min && next <= max) onChange(next);
      }}
      onBlur={() => setDraft(null)}
    /></label>
    <div className="intake-time-arrows">
      <button type="button" aria-label={'Aumentar ' + label.toLowerCase()} disabled={value >= max} onClick={() => adjust(1)}>▴</button>
      <button type="button" aria-label={'Reducir ' + label.toLowerCase()} disabled={value <= min} onClick={() => adjust(-1)}>▾</button>
    </div>
  </div>;
}

function ModernDateTimeField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [day = '', time = '09:00'] = value.split('T');
  const today = serviceDayOffset(0);
  const tomorrow = serviceDayOffset(1);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const calendarDay = (key: string) => new Date(key + 'T12:00:00');
  const calendarKey = (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
  const choose = (next: string) => { onChange(next ? next + 'T' + time : ''); setCalendarOpen(false); };
  const [hour, minute] = time.split(':');
  const pm = Number(hour) >= 12;
  const hour12 = Number(hour) % 12 || 12;
  const setTime = (nextHour: number, nextMinute: string, isPm: boolean) => onChange(day + 'T' + String(nextHour % 12 + (isPm ? 12 : 0)).padStart(2, '0') + ':' + nextMinute);
  return <fieldset className="intake-schedule service-wide">
    <legend>Fecha y hora prometida</legend>
    <div className="intake-date-quick">
      <button type="button" aria-pressed={day === today} onClick={() => choose(today)}>Hoy</button>
      <button type="button" aria-pressed={day === tomorrow} onClick={() => choose(tomorrow)}>Mañana</button>
      <button type="button" aria-pressed={!day} onClick={() => choose('')}>Sin fecha</button>
      <button type="button" aria-expanded={calendarOpen} onClick={() => setCalendarOpen(open => !open)}><CalendarDays aria-hidden /> Calendario</button>
    </div>
    {day && <small className="intake-date-label">{new Intl.DateTimeFormat('es-CO', {dateStyle:'full', timeZone: SERVICE_TIME_ZONE}).format(serviceInstant(day + 'T12:00'))} · Hora de Colombia</small>}
    {calendarOpen && <DayPicker className={calendarStyles.calendar} locale={es} showOutsideDays mode="single" today={calendarDay(today)} defaultMonth={calendarDay(day || today)} selected={day ? calendarDay(day) : undefined} onSelect={date => choose(date ? calendarKey(date) : '')} />}
    {day && <div className="intake-clock">
      <IntakeTimeNumber label="Hora" value={hour12} min={1} max={12} onChange={next => setTime(next, minute, pm)} />
      <IntakeTimeNumber label="Minutos" value={Number(minute)} min={0} max={59} onChange={next => setTime(hour12, String(next).padStart(2, '0'), pm)} />
      <fieldset className="intake-period">
        <legend>Período</legend>
        <div>
          <button type="button" aria-pressed={!pm} onClick={() => setTime(hour12, minute, false)}>a. m.</button>
          <button type="button" aria-pressed={pm} onClick={() => setTime(hour12, minute, true)}>p. m.</button>
        </div>
      </fieldset>
    </div>}
  </fieldset>;
}


function PaymentModal({ order, close, save, busy }: any) {
  const total = Number(order.final_total || order.estimated_total || 0);
  const paid = Number(order.paid_total || 0);
  const balance = Math.max(0, total - paid);
  const [amount, setAmount] = useState(''),
    [method, setMethod] = useState('Efectivo'),
    [printReceipt, setPrintReceipt] = useState(true);
  return (
    <div
      className="service-modal-backdrop payment-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section className="service-modal payment-modal">
        <header>
          <div>
            <h3>Registrar pago</h3>
            <p>Valor {total ? money.format(total) : 'Por cotizar'} · Abonado {money.format(paid)}{total > 0 && ` · Saldo ${money.format(balance)}`}</p>
          </div>
          <button onClick={close}>
            <X />
          </button>
        </header>
        <div className="service-form">
          <label className="service-wide">
            Valor del pago
            <input
              autoFocus
              inputMode="numeric"
              value={moneyInput(amount)}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="Ej. 50.000"
            />
          </label>
          {balance > 0 && <Button type="button" variant="outline" onClick={() => setAmount(String(balance))}>Usar saldo completo</Button>}
          <label className="service-wide">
            Medio de pago
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              <option>Efectivo</option>
              <option>Tarjeta</option>
              <option>Transferencia</option>
            </select>
          </label>
          <label className="service-wide service-payment-print-option">
            <Switch checked={printReceipt} onCheckedChange={setPrintReceipt} />
            <span>
              <b>Imprimir recibo actualizado al guardar</b>
              <small>Incluye este abono, el medio de pago y el saldo pendiente.</small>
            </span>
          </label>
        </div>
        <footer>
          <Button
            variant="outline"
            className="service-cancel-button"
            onClick={close}
          >
            Cancelar
          </Button>
          <Button
            disabled={busy || !amount}
            onClick={() => save(Number(amount), method, printReceipt)}
          >
            <Banknote />
            {printReceipt ? 'Guardar abono e imprimir' : 'Guardar abono'}
          </Button>
        </footer>
      </section>
    </div>
  );
}

function StatusModal({ status, order, close, save, busy, isOwner = false, canTakePayment=true }: any) {
  const [commissionPercent, setLivePercent] = useState<number | null>(null),
    [commissionError, setCommissionError] = useState('');
  useEffect(() => {
    if (status !== 'Entregado' || !order.technician_user_id) {
      setLivePercent(null);
      setCommissionError(
        'La orden debe ser tomada por un técnico durante el proceso técnico.',
      );
      return;
    }
    let active = true;
    setLivePercent(null);
    setCommissionError('');
    fetch(
      '/api/auth?resource=service-technician-commission&technicianId=' +
        order.technician_user_id,
      { cache: 'no-store' },
    )
      .then(async (r) => {
        const d: any = await r.json();
        if (!r.ok || !d.hasCustom)
          throw Error(
            d.error || 'Configura el porcentaje en Pago de técnicos.',
          );
        if (active) setLivePercent(isOwner ? Number(d.commissionPercent) : 0);
      })
      .catch((e) => {
        if (active) setCommissionError(e.message);
      });
    return () => {
      active = false;
    };
  }, [status, order.technician_user_id, isOwner]);

  const [note, setNote] = useState(''),
    [recipient, setRecipient] = useState(''),
    [document, setDocument] = useState(''),
    [deliveryNotes, setDeliveryNotes] = useState(''),
    [finalTotal, setFinalTotal] = useState(
      String(Number(order?.final_total || order?.estimated_total || 0)),
    ),
    [partsCost, setPartsCost] = useState(
      String(Number(order?.parts_cost || 0)),
    ),
    [paymentMethod, setPaymentMethod] = useState('Efectivo');
  const required = ['Cancelado', 'Sin reparación'].includes(status),
    delivery = status === 'Entregado',
    finalValue = Number(finalTotal) || 0,
    partsValue = Number(partsCost) || 0,
    paidBeforeDelivery = Number(order.paid_total || 0),
    balanceToCollect = Math.max(0, finalValue - paidBeforeDelivery),
    base = Math.max(0, finalValue - partsValue),
    commission = Math.round((base * (Number(commissionPercent) || 0)) / 100);
  return (
    <div
      className="service-modal-backdrop payment-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section className="service-modal payment-modal">
        <header>
          <div>
            <h3>
              {delivery ? 'Registrar entrega al cliente' : 'Cambiar estado'}
            </h3>
            <p>
              La orden pasará a: <b>{status}</b>
            </p>
          </div>
          <button onClick={close}>
            <X />
          </button>
        </header>
        <div className="service-form">
          {delivery && (
            <>
              <label>
                Valor final de la reparación *
                <input
                  autoFocus
                  inputMode="numeric"
                  value={moneyInput(finalTotal)}
                  onChange={(e) =>
                    setFinalTotal(e.target.value.replace(/[^0-9]/g, ''))
                  }
                  placeholder="Ej. 250000"
                />
              </label>
              {isOwner && <label>
                Costo real de repuestos
                <input
                  inputMode="numeric"
                  value={moneyInput(partsCost)}
                  onChange={(e) =>
                    setPartsCost(e.target.value.replace(/[^0-9]/g, ''))
                  }
                  placeholder="0"
                />
              </label>}
              <section className="service-wide service-delivery-charge">
                <div className="service-delivery-charge-heading">
                  <span>COBRAR AL CLIENTE AHORA</span>
                  <strong>{money.format(balanceToCollect)}</strong>
                </div>
                <p>
                  {balanceToCollect > 0
                    ? 'Este es el saldo pendiente después de descontar los abonos registrados.'
                    : 'El cliente ya cubrió el valor total. Solo confirma la entrega del equipo.'}
                </p>
                <div className="service-delivery-breakdown">
                  <span>Valor final de la reparación</span>
                  <b>{money.format(finalValue)}</b>
                  <span>Abonos recibidos</span>
                  <b>− {money.format(paidBeforeDelivery)}</b>
                  <span>Saldo a cobrar al entregar</span>
                  <b>{money.format(balanceToCollect)}</b>
                </div>
              </section>
              {Array.isArray(order.payments) && order.payments.length > 0 && (
                <section className="service-wide service-delivery-payment-history">
                  <b>Abonos y pagos ya registrados</b>
                  {order.payments.map((payment: any, index: number) => (
                    <p key={payment.id || `${payment.kind}-${index}`}>
                      <span>
                        {paymentKindLabel(payment.kind)} · {payment.payment_method || 'Medio no registrado'}
                        {payment.created_at ? ` · ${formatServiceDateTime(payment.created_at)}` : ''}
                      </span>
                      <strong>{money.format(Number(payment.amount || 0))}</strong>
                    </p>
                  ))}
                </section>
              )}
              {isOwner && <details className="service-wide service-delivery-internal">
                <summary>Información interna de la reparación</summary>
                <div className="service-settlement">
                  <span>Técnico que tomó la reparación</span>
                  <b>{order.technician_name || 'Sin técnico asignado'}</b>
                  <span>Base de ganancia</span>
                  <b>{money.format(base)}</b>
                  <small>{money.format(finalValue)} − {money.format(partsValue)}</small>
                  <span>
                    {commissionPercent === null
                      ? 'Comisión todavía no habilitada'
                      : `Comisión al confirmar entrega (${commissionPercent}%)`}
                  </span>
                  <b>
                    {commissionPercent === null
                      ? commissionError || 'Consultando porcentaje…'
                      : money.format(commission)}
                  </b>
                </div>
              </details>}
              {balanceToCollect > 0 && !canTakePayment && <p role="status">Una cuenta autorizada debe registrar el saldo antes de entregar el equipo.</p>}
              {balanceToCollect > 0 && canTakePayment && <label>
                Medio de pago del saldo a cobrar
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                >
                  <option>Efectivo</option>
                  <option>Tarjeta</option>
                  <option>Transferencia</option>
                </select>
              </label>}
              <label>
                Recibe el equipo *
                <input
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  placeholder="Nombre de quien recibe"
                />
              </label>
              <label>
                Documento de entrega
                <input
                  value={document}
                  onChange={(e) => setDocument(e.target.value)}
                  placeholder="Opcional"
                />
              </label>
              <label className="service-wide">
                Observaciones de entrega
                <textarea
                  value={deliveryNotes}
                  onChange={(e) => setDeliveryNotes(e.target.value)}
                  placeholder="Estado de entrega, accesorios entregados…"
                />
              </label>
            </>
          )}
          <label className="service-wide">
            Nota del cambio {required ? '*' : '(opcional)'}
            <textarea
              autoFocus={!delivery}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                required
                  ? 'Explica el motivo de este cambio'
                  : 'Ej. Equipo revisado y listo para entregar'
              }
            />
          </label>
        </div>
        <footer>
          <Button
            variant="outline"
            className="service-cancel-button"
            onClick={close}
          >
            Cancelar
          </Button>
          <Button
            disabled={
              busy ||
              (required && !note.trim()) ||
              (delivery &&
                (!recipient.trim() ||
                  !order.technician_user_id ||
                  finalValue <= 0 ||
                  (balanceToCollect > 0 && !canTakePayment) ||
                  commissionPercent === null))
            }
            onClick={() =>
              save(status, note, {
                deliveryRecipient: recipient,
                deliveryDocument: document,
                deliveryNotes,
                finalTotal,
                partsCost,
                paymentMethod,
              })
            }
          >
            {delivery ? 'Confirmar entrega e imprimir recibo' : 'Guardar estado'}
          </Button>
        </footer>
      </section>
    </div>
  );
}

function ProcessModal({ order, technicians, supplierValues, close, save, busy, canSetValue, canRecordPartCosts, canFinalize }: any) {
  const [technicianId, setTechnicianId] = useState(
      String(order.technician_user_id || ''),
    ),
    [diagnosis, setDiagnosis] = useState(order.diagnosis || ''),
    [technicalReport, setTechnicalReport] = useState(
      order.technical_report || '',
    ),
    [partsUsed, setPartsUsed] = useState(order.parts_used || ''),
    [finalTotal, setFinalTotal] = useState(
      String(Number(order.final_total || 0)),
    ),
    [partItems, setPartItems] = useState<any[]>(() => {
      const saved = Array.isArray(order.parts) ? order.parts : [];
      if (saved.length) return saved.map((item: any) => ({ amount: String(Number(item.amount || 0)), paymentMethod: item.payment_method || 'Efectivo', supplier: item.supplier || '', note: item.note || '' }));
      const stockCost = (order.stock_movements || []).reduce((total: number, item: any) => total + (item.source_id ? -1 : 1) * Number(item.quantity) * Number(item.unit_cost), 0);
      const legacyCost = Math.max(0, Number(order.parts_cost || 0) - Math.round(stockCost));
      return legacyCost > 0 ? [{ amount: String(legacyCost), paymentMethod: 'Efectivo', supplier: '', note: 'Costo registrado anteriormente' }] : [];
    });
  const partsCost = partItems.reduce((total, item) => total + (Number(item.amount) || 0), 0);
  const updatePart = (index: number, patch: any) => setPartItems((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  return (
    <div
      className="service-modal-backdrop payment-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section className="service-modal payment-modal">
        <header>
          <div>
            <h3>Finalizar reparación</h3>
            <p>
              El técnico toma la orden, registra el resultado y la deja lista
              para que el cliente la recoja.
            </p>
          </div>
          <button onClick={close}>
            <X />
          </button>
        </header>
        <div className="service-form">
          <label className="service-wide service-delivery-technician">
            Técnico que realizó la reparación *
            <select
              value={technicianId}
              onChange={(e) => setTechnicianId(e.target.value)}
            >
              <option value="">Seleccionar técnico</option>
              {(technicians || []).map((tech: any) => (
                <option key={tech.id} value={tech.id}>
                  {tech.name}
                </option>
              ))}
            </select>
            <small>
              Esta orden quedará a nombre del técnico, pero su comisión solo se
              generará cuando el cliente retire el equipo.
            </small>
          </label>
          <h4>Valores definitivos</h4>
          <label>
            Valor final de la reparación
            <input
              autoFocus
              readOnly={!canSetValue}
              inputMode="numeric"
              value={moneyInput(finalTotal)}
              onChange={(e) =>
                setFinalTotal(e.target.value.replace(/[^0-9]/g, ''))
              }
              placeholder="Ej. 250000"
            />
            <small>
              {canSetValue ? 'Reemplaza el estimado cuando ya conozcas el valor real.' : 'Una cuenta autorizada puede registrar el valor final.'}
            </small>
          </label>
          {canRecordPartCosts && <div className="service-parts-editor service-wide">
            <div className="service-parts-heading">
              <span>
                <b>Costos de la reparación</b>
                <small>Registra repuestos, pegantes, insumos u otro gasto. El total se calcula automáticamente y se descuenta antes de la comisión.</small>
              </span>
              <strong>{money.format(partsCost)}</strong>
            </div>
            {partItems.map((item, index) => (
              <div className="service-part-row" key={index}>
                <label>Concepto / detalle<input value={item.note} onChange={(e) => updatePart(index, { note: e.target.value })} placeholder="Ej. Pantalla, pegante, tornillos" /></label>
                <label>Valor<input inputMode="numeric" value={moneyInput(item.amount)} onChange={(e) => updatePart(index, { amount: e.target.value.replace(/[^0-9]/g, '') })} placeholder="0" /></label>
                <PartSupplierField value={item.supplier} onChange={(supplier: string) => updatePart(index, { supplier })} values={supplierValues} />
                <label>Medio de pago<select value={item.paymentMethod} onChange={(e) => updatePart(index, { paymentMethod: e.target.value })}><option>Efectivo</option><option>Tarjeta</option><option>Transferencia</option><option>Crédito</option><option>Otro</option></select></label>
                <button type="button" className="service-remove-part" onClick={() => setPartItems((items) => items.filter((_, itemIndex) => itemIndex !== index))}>Quitar</button>
              </div>
            ))}
            <button type="button" className="service-add-part" onClick={() => setPartItems((items) => [...items, { amount: '', paymentMethod: 'Efectivo', supplier: '', note: '' }])}><Plus /> Agregar costo</button>
          </div>}
          <label className="service-wide">
            Diagnóstico
            <textarea
              value={diagnosis}
              onChange={(e) => setDiagnosis(e.target.value)}
              placeholder="Resultado de la revisión técnica"
            />
          </label>
          <label className="service-wide">
            Trabajo realizado / notas del técnico
            <textarea
              value={technicalReport}
              onChange={(e) => setTechnicalReport(e.target.value)}
              placeholder="Reparación realizada, pruebas, detalles u observaciones del equipo"
            />
          </label>
          <label>
            Notas adicionales sobre repuestos
            <textarea
              value={partsUsed}
              onChange={(e) => setPartsUsed(e.target.value)}
              placeholder="Detalle de piezas o insumos"
            />
          </label>
        </div>
        <footer>
          <Button
            variant="outline"
            className="service-cancel-button"
            onClick={close}
          >
            Cancelar
          </Button>
          <Button
            disabled={
              busy ||
              !technicianId ||
              (!diagnosis.trim() && !technicalReport.trim()) ||
              (canFinalize && Number(finalTotal) <= 0)
            }
            onClick={() =>
              save({
                technicianUserId: Number(technicianId),
                diagnosis,
                technicalReport,
                partsUsed,
                ...(canSetValue ? {finalTotal:Number(finalTotal)} : {}),
                ...(canRecordPartCosts ? {parts:partItems} : {}),
                markReady: canFinalize,
              })
            }
          >
            {busy ? 'Guardando…' : canFinalize ? 'Tomar orden y dejar lista' : 'Guardar proceso técnico'}
          </Button>
        </footer>
      </section>
    </div>
  );
}

function ServiceDetail({
  order,
  receiptSettings,
  close,
  requestStatus,
  canChangeStatus = true,
  canDeliver = true,
  openPayment,
  openProcess,
  openStockParts,
  onRescheduled,
  busy,
  isOwner,
  showActions = true,
}: any) {
  const [tab, setTab] = useState('Resumen');
  const tabs = ['Resumen', 'Reparación', 'Repuestos y costos', 'Pagos', 'Historial'];
  const paid = Number(order.paid_total || 0),
    total = Number(order.final_total || order.estimated_total || 0),
    balance = Math.max(0, total - paid),
    closed = CLOSED_STATUSES.includes(order.status),
    administrativeStatuses = SERVICE_STATUSES.filter(status => status===order.status || (status==='Entregado' ? canDeliver : status!=='Reparado / listo para entregar' && canChangeStatus));
  return (
    <div
      className="service-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <section
        className={
          'service-modal service-detail ' +
          (closed ? 'service-detail-readonly' : '')
        }
      >
        <header>
          <div>
            <span>{order.status}</span>
            <h3>{order.order_number}</h3>
            <p>
              {order.device_brand} {order.device_model} · {order.customer_name}
            </p>
          </div>
          <button className="print-hide" aria-label="Cerrar detalle" onClick={close}>
            <X />
          </button>
        </header>
        <div className="service-detail-navigation print-hide">
          <div className="service-finance service-detail-totals">
            <p><span>{Number(order.final_total) > 0 ? 'Valor final' : 'Valor estimado'}</span><b>{total > 0 ? money.format(total) : 'Por cotizar'}</b></p>
            <p><span>Abonado</span><b>{money.format(paid)}</b></p>
            <p><span>Saldo pendiente</span><b>{total > 0 ? money.format(balance) : 'Por cotizar'}</b></p>
          </div>
          <nav aria-label="Secciones de la orden" className="service-detail-tabs">
            {tabs.map(item => <Button key={item} type="button" variant="outline" aria-pressed={tab === item} onClick={() => setTab(item)}>{item}</Button>)}
          </nav>
        </div>
        <div className="service-detail-content print-hide">
          {tab === 'Resumen' && <>        <div className="service-detail-grid">
          <article>
            <small>Cliente</small>
            <b>{order.customer_name}</b>
            <p>
              {order.customer_phone}
              {order.customer_document ? ` · ${order.customer_document}` : ''}
            </p>
          </article>
          <article>
            <small>Equipo</small>
            <b>
              {order.device_brand} {order.device_model}
            </b>
            <p>{order.device_identifier || 'Sin IMEI o serial'}</p>
          </article>
          {isOwner && order.has_device_key && <DeviceKeyControl orderId={Number(order.id)} />}
          <article><small>Fecha prometida</small><p>{formatServiceDateTime(order.estimated_delivery_at) || 'Sin programar'}</p>
            {isOwner && !closed && onRescheduled && <RescheduleControl order={order} onSaved={onRescheduled} />}
          </article>
          <article className="service-wide">
            <small>Servicio solicitado</small>
            <p>{order.planned_service || order.reported_issue || 'Pendiente de documentar por el técnico.'}</p>
          </article>
          <article>
            <small>Accesorios</small>
            <p>{order.accessories || 'Ninguno registrado'}</p>
          </article>
          <article>
            <small>Estado físico</small>
            <p>{order.physical_condition || 'Sin observaciones'}</p>
          </article>
        </div>
        <SavedServicePhotos orderId={Number(order.id)} />
</>}
          {tab === 'Reparación' && <>        <div className="service-detail-grid">
          <article>
            <small>Técnico responsable</small>
            <b>
              {order.technician_name ||
                'Pendiente de que un técnico tome la orden'}
            </b>
            <p>
              {order.technician_name
                ? 'La comisión se habilitará cuando el cliente retire el equipo.'
                : 'Se asigna al registrar la reparación terminada.'}
            </p>
          </article>
          <article>
            <small>Reparación terminada</small>
            <b>{order.repair_completed_at ? new Date(order.repair_completed_at).toLocaleString('es-CO') : 'Pendiente'}</b>
            <p>
              Hora registrada automáticamente cuando el técnico dejó listo el equipo.
            </p>
          </article>
          <article className="service-wide">
            <small>Proceso técnico</small>
            <p>
              {order.diagnosis || order.technical_report
                ? `${order.diagnosis || 'Sin diagnóstico.'}${order.technical_report ? ` ${order.technical_report}` : ''}`
                : 'Aún no se ha documentado el diagnóstico.'}
            </p>
          </article>
          {isOwner && <article>
            <small>Comisión</small>
            <b>
              {order.commission_status === 'pending' ||
              order.commission_status === 'paid'
                ? money.format(Number(order.commission_amount || 0))
                : 'Todavía no generada'}
            </b>
            <p>
              {order.commission_percent != null
                ? `${order.commission_percent}% de ${money.format(Number(order.commission_base || 0))}`
                : 'Se genera cuando el cliente retira el equipo'}
            </p>
          </article>}
        </div>
</>}
          {tab === 'Repuestos y costos' && <>        {isOwner && Array.isArray(order.parts) && order.parts.length > 0 && (
          <section className="service-parts-detail">
            <h4>Compras externas e insumos</h4>
            {order.parts.map((part: any) => (
              <p key={part.id}>
                <span><b>{part.note || 'Costo de reparación'}</b>{part.supplier ? ` · ${part.supplier}` : ''} · {part.payment_method}</span>
                <strong>{money.format(Number(part.amount || 0))}</strong>
              </p>
            ))}
          </section>
        )}
        {openStockParts && <div className="print-hide"><Button variant="outline" onClick={openStockParts}>Repuestos de inventario</Button></div>}
</>}
          {tab === 'Pagos' && <>        {Array.isArray(order.payments) && order.payments.length > 0 && (
          <section className="service-payments-detail">
            <h4>Pagos registrados</h4>
            <p className="service-payments-detail-summary">
              <span>Abonos y pagos aplicados a esta reparación</span>
              <strong>{money.format(paid)}</strong>
            </p>
            {order.payments.map((payment: any, index: number) => (
              <p key={payment.id || `${payment.kind}-${index}`}>
                <span>
                  <b>{paymentKindLabel(payment.kind)}</b>
                  <small>
                    {payment.payment_method || 'Medio no registrado'}
                    {payment.created_at
                      ? ` · ${formatServiceDateTime(payment.created_at)}`
                      : ''}
                    {payment.actor_name ? ` · ${payment.actor_name}` : ''}
                  </small>
                </span>
                <strong>{money.format(Number(payment.amount || 0))}</strong>
              </p>
            ))}
          </section>
        )}
        {!order.payments?.length && <p className="service-tab-empty">Todavía no hay pagos registrados.</p>}
</>}
          {tab === 'Historial' && <>        <section className="service-events print-hide">
          <h4>Historial</h4>
          {!order.events?.length && <p>Todavía no hay cambios registrados.</p>}
          {(order.events || []).map((event: any) => (
            <p key={event.id}>
              <b>
                {event.event_type}
                {event.to_status ? ` · ${event.to_status}` : ''}
              </b>
              <span>{event.note}</span>
              <small>
                {event.actor_name} ·{' '}
                {new Date(event.created_at).toLocaleString('es-CO')}
              </small>
            </p>
          ))}
        </section>
</>}
        </div>
                {showActions && <div className="service-controls print-hide">
          <label>
            Seguimiento
            <select
              value={order.status}
              disabled={!requestStatus || busy}
              onChange={(event) => requestStatus?.(event.target.value)}
            >
              {administrativeStatuses.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          {!closed && openProcess && <Button onClick={openProcess} disabled={busy}>
            {order.technician_user_id
              ? 'Editar reparación'
              : 'Completar reparación'}
          </Button>}
          {!closed && openPayment && <Button onClick={openPayment} disabled={busy}>
            <Banknote />
            Registrar pago
          </Button>}
          {isOwner && order.commission_status === 'pending' && (
            <span>Liquida y registra el pago en Pago de técnicos.</span>
          )}
          <Button variant="outline" onClick={() => window.print()}>
            <Printer />
            Imprimir 2 copias
          </Button>
        </div>}
        <ServiceReceipt
          order={order}
          settings={receiptSettings}
          copy="CLIENTE"
        />
        <div className="service-copy-break" />
        <ServiceReceipt order={order} settings={receiptSettings} copy="LOCAL" />
      </section>
    </div>
  );
}

function DeviceKeyControl({ orderId }: { orderId: number }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <article>
    <small>Clave de acceso</small>
    <Button variant="outline" disabled={busy} onClick={async () => {
      if (value) { setValue(''); return; }
      setError('');
      setBusy(true);
      try {
        const response = await fetch('/api/auth?resource=service-device-key&orderId=' + orderId, {cache:'no-store'});
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'No fue posible recuperar la clave.');
        setValue(result.value);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No fue posible recuperar la clave.');
      } finally { setBusy(false); }
    }}>{value ? 'Ocultar clave' : 'Mostrar clave'}</Button>
    {value && <p>{value}</p>}
    {error && <p role="alert">{error}</p>}
  </article>;
}

function RescheduleControl({ order, onSaved }: any) {
  const [date, setDate] = useState(serviceDateTimeInput(order.estimated_delivery_at));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <details><summary>Reprogramar entrega</summary>
    <form className="service-form" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      setBusy(true); setError('');
      try {
        await api({action:'reschedule-service-order',orderId:order.id,estimatedDeliveryAt:date,reason});
        setReason(''); onSaved();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No fue posible reprogramar la orden.');
      } finally { setBusy(false); }
    }}>
      <label className="service-wide">Nueva fecha prometida<input type="datetime-local" required value={date} onChange={event => setDate(event.target.value)} /></label>
      <label className="service-wide">Motivo<input required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
      <Button type="submit" disabled={busy || !date || !reason.trim()}>Guardar fecha</Button>
      {error && <p className="service-wide" role="alert">{error}</p>}
    </form>
  </details>;
}

function ServiceReceipt({ order, settings, copy }: any) {
  const paid = Number(order.paid_total || 0),
    total = Number(order.final_total || order.estimated_total || 0),
    delivered = order.status === 'Entregado',
    payments = Array.isArray(order.payments)
      ? order.payments.filter((payment: any) => Number(payment?.amount || 0) > 0)
      : [],
    advances = payments.filter((payment: any) => payment.kind === 'Anticipo'),
    balancePayments = payments.filter((payment: any) => payment.kind !== 'Anticipo'),
    advanceTotal = advances.reduce(
      (sum: number, payment: any) => sum + Number(payment.amount || 0),
      0,
    ),
    balancePaymentTotal = balancePayments.reduce(
      (sum: number, payment: any) => sum + Number(payment.amount || 0),
      0,
    ),
    formatPaymentDate = (value: any) => {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('es-CO');
    };
  return (
    <section className="service-receipt print-receipt">
      <header>
        <img className="service-receipt-logo" src="/ditapos-logo-oficial.png" alt="Logo de DitaPOS" />
        <b>{settings.businessName}</b>
        {settings.address && <span>{settings.address}</span>}
        {settings.phone && <span>Tel. {settings.phone}</span>}
        <h2>
          {delivered ? 'COMPROBANTE DE ENTREGA' : 'ORDEN DE SERVICIO'}
        </h2>
        <strong>{delivered ? 'ORDEN' : 'CÓDIGO DE RETIRO'}: {order.order_number}</strong>
        <em>COPIA {copy}</em>
        <small>{delivered ? 'Constancia de equipo entregado al cliente.' : 'Presenta este código para identificar y retirar el equipo.'}</small>
        {!delivered && payments.length > 0 && (
          <small>Comprobante actualizado de abonos recibidos.</small>
        )}
      </header>
      <div>
        <p>
          <span>Fecha</span>
          <b>{new Date(delivered ? order.delivered_at : order.created_at).toLocaleString('es-CO')}</b>
        </p>
        <p>
          <span>Cliente</span>
          <b>{order.customer_name}</b>
        </p>
        <p>
          <span>Teléfono</span>
          <b>{demoDocumentPhone(order.customer_phone)}</b>
        </p>
        <p>
          <span>Documento</span>
          <b>{order.customer_document || 'No registrado'}</b>
        </p>
        <p>
          <span>Equipo</span>
          <b>
            {order.device_brand} {order.device_model}
          </b>
        </p>
        {order.device_identifier && (
          <p>
            <span>IMEI/Serial</span>
            <b>{order.device_identifier}</b>
          </p>
        )}
        <p>
          <span>Estado</span>
          <b>{order.status}</b>
        </p>
        {delivered && (
          <p>
            <span>Técnico</span>
            <b>{order.technician_name}</b>
          </p>
        )}
        {delivered && order.repair_completed_at && (
          <p>
            <span>Reparación terminada</span>
            <b>{new Date(order.repair_completed_at).toLocaleString('es-CO')}</b>
          </p>
        )}
        {!delivered && order.estimated_delivery_at && (
          <p>
            <span>Entrega prometida</span>
            <b>
              {formatServiceDateTime(order.estimated_delivery_at)}
            </b>
          </p>
        )}
      </div>
      <section>
        {order.technical_report && (
          <>
            <b>Trabajo realizado</b>
            <p>{order.technical_report}</p>
          </>
        )}
        {delivered && order.delivery_recipient && (
          <>
            <b>Recibe el equipo</b>
            <p>{order.delivery_recipient}</p>
          </>
        )}
        {delivered && order.delivery_document && (
          <>
            <b>Documento de quien recibe</b>
            <p>{order.delivery_document}</p>
          </>
        )}
        {delivered && order.delivery_notes && (
          <>
            <b>Observaciones de entrega</b>
            <p>{order.delivery_notes}</p>
          </>
        )}
        {!delivered && (
          <>
            {(order.planned_service || order.reported_issue) && <><b>Servicio solicitado</b><p>{order.planned_service || order.reported_issue}</p></>}
            {order.accessories && <><b>Accesorios recibidos</b><p>{order.accessories}</p></>}
            {order.physical_condition && <><b>Estado físico</b><p>{order.physical_condition}</p></>}
          </>
        )}
      </section>
      {payments.length > 0 && (
        <div className="service-receipt-payments">
          <b>{delivered ? 'DETALLE DE PAGOS' : 'ABONOS RECIBIDOS'}</b>
          {payments.map((payment: any, index: number) => {
            const isAdvance = payment.kind === 'Anticipo';
            const paymentDate = formatPaymentDate(payment.created_at);
            return (
              <p key={payment.id || `${payment.kind}-${index}`}>
                <span>
                  {paymentKindLabel(payment.kind)}
                  {payment.payment_method ? ` · ${payment.payment_method}` : ''}
                  {paymentDate ? ` · ${paymentDate}` : ''}
                </span>
                <b>{money.format(Number(payment.amount || 0))}</b>
              </p>
            );
          })}
        </div>
      )}
      <div className="service-receipt-values">
        <p>
          <span>
            {delivered ? 'Valor final' : 'Valor estimado'}
          </span>
          <b>{money.format(total)}</b>
        </p>
        {advanceTotal > 0 && (
          <p>
            <span>Total abonado antes de entrega</span>
            <b>{money.format(advanceTotal)}</b>
          </p>
        )}
        {delivered && balancePaymentTotal > 0 && (
          <p>
            <span>Pago de saldo al entregar</span>
            <b>{money.format(balancePaymentTotal)}</b>
          </p>
        )}
        <p>
          <span>{delivered ? 'Total pagado' : 'Abonos recibidos'}</span>
          <b>{money.format(paid)}</b>
        </p>
        <p>
          <span>
            {delivered ? 'Saldo después de entrega' : 'Saldo estimado'}
          </span>
          <b>{money.format(Math.max(0, total - paid))}</b>
        </p>
      </div>
      <footer>
        {!delivered && (
          <>
            <p>
              El valor es estimado y puede cambiar después del diagnóstico y
              autorización del cliente.
            </p>
            <section className="service-receipt-policies">
              <b>CONDICIONES DE RECEPCIÓN Y GARANTÍA</b>
              <ol>
                <li>Pasados 60 días, no se asumirá responsabilidad por equipos no reclamados.</li>
                <li>{settings.repairWarranty || "Las garantías explicadas por el personal no cubren golpes ni humedad, sin importar la reparación realizada."}</li>
                <li>Ningún equipo será entregado sin este recibo o sin el documento del cliente dejado en el establecimiento.</li>
                <li>Los datos personales se tratan conforme a la Ley 1581 de 2012.</li>
              </ol>
            </section>
          </>
        )}
        <div className="service-signatures">
          <span>Firma de quien recibe</span>
          <span>Firma del responsable</span>
        </div>
      </footer>
    </section>
  );
}
