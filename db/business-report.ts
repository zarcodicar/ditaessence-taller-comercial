import { receiptSettings } from '@/app/receipt-settings';
import { serviceDay } from '@/app/service-time';

export type ReportPeriod = { from: string; to: string };

const dayMs = 86_400_000;

export function reportPeriods(from: string, to: string) {
  function parse(value: string) {
    const timestamp = Date.parse(value + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(timestamp) ||
        new Date(timestamp).toISOString().slice(0, 10) !== value) return NaN;
    return timestamp;
  }
  const start = parse(from);
  const end = parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start >= 366 * dayMs) return null;
  const day = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10);
  return {
    current: { from, to },
    previous: { from: day(start - (end - start) - dayMs), to: day(start - dayMs) },
  };
}

export const operationDay = (timestamp: string | null | undefined) => timestamp ? serviceDay(timestamp) : '';
export const inPeriod = (day: string, period: ReportPeriod) => day >= period.from && day <= period.to;
export const sum = <T>(rows: readonly T[], amount: (row: T) => number) => rows.reduce((total, row) => total + amount(row), 0);
export const amount = (value: unknown) => Number(value) || 0;
export const measured = (value: unknown): number | null => {
  if (value == null || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) && result >= 0 ? result : null;
};

type ServiceOrder = {
  order_number: string;
  id: string;
  status: string;
  final_total: number | null;
  estimated_total: number | null;
  parts_cost: number | null;
  created_at: string;
  delivered_at: string | null;
  repair_completed_at: string | null;
  commission_settled_at: string | null;
  commission_status: string;
  commission_amount: number | null;
  commission_deltas: number;
  paid: number;
  before_delivery_refund: number;
  projected_percent: number | null;
  projected_mode: string | null;
  receivedDay?: string;
  deliveredDay?: string;
  completedDay?: string;
  commissionDay?: string;
};

export function repairMetrics(
  orders: ServiceOrder[],
  period: ReportPeriod,
  movements: { collected: number; refunded: number; commissionAdjustment: number; recognizedRefund: number; missingRecognition: boolean },
) {
  const received = orders.filter(order => inPeriod(order.receivedDay ?? operationDay(order.created_at), period));
  const delivered = orders.filter(order => inPeriod(order.deliveredDay ?? operationDay(order.delivered_at), period));
  const completed = orders.filter(order => inPeriod(order.completedDay ?? operationDay(order.repair_completed_at), period));
  const active = orders.filter(order => !['Cancelado', 'Sin reparación', 'Entregado'].includes(order.status));
  const generated = orders.filter(order => inPeriod(order.commissionDay ?? operationDay(order.commission_settled_at), period));
  const originalCommissionMissing = generated.some(order => measured(order.commission_amount) === null);
  const generatedCommission = originalCommissionMissing ? null :
    sum(generated, order => amount(order.commission_amount) - amount(order.commission_deltas));
  const commissionExpense = generatedCommission === null ? null : generatedCommission + movements.commissionAdjustment;
  const deliveredAmountMissing = delivered.some(order => measured(order.final_total) === null);
  const credited = deliveredAmountMissing || movements.missingRecognition ? null :
    sum(delivered, order => amount(order.final_total) - amount(order.before_delivery_refund)) - movements.recognizedRefund;
  const parts = delivered.some(order => measured(order.parts_cost) === null) ? null : sum(delivered, order => amount(order.parts_cost));
  const elapsed = completed.flatMap(order => {
    const duration = Date.parse(order.repair_completed_at || '') - Date.parse(order.created_at);
    return Number.isFinite(duration) && duration >= 0 ? [duration / 3_600_000] : [];
  });

  return {
    received: received.length,
    delivered: delivered.length,
    completed: completed.length,
    active: active.length,
    collected: movements.collected - movements.refunded,
    credited,
    parts,
    generatedCommission,
    commissionExpense,
    commissionAdjustment: movements.commissionAdjustment,
    refundablePaid: movements.refunded,
    averageHours: elapsed.length ? sum(elapsed, value => value) / elapsed.length : null,
    repairTimeSamples: elapsed.length,
    profit: credited === null || parts === null || commissionExpense === null ? null : credited - parts - commissionExpense,
    // These balances describe the orders as they stand today.
    outstanding: sum(orders.filter(order => !['Cancelado', 'Sin reparación'].includes(order.status)), order =>
      Math.max(0, amount(order.final_total) - amount(order.paid))),
    stateCounts: received.reduce<Record<string, number>>((counts, order) => {
      counts[order.status] = (counts[order.status] || 0) + 1;
      return counts;
    }, {}),
  };
}

type SaleItem = { id: string | number; name: string; qty: number; price: number; cost?: number; discount?: number; originalPrice?: number };
export type ReportSale = {
  number: string;
  clientId?: string;
  date?: string;
  createdAt?: string;
  voidedAt?: string;
  status?: string;
  total: number;
  payment?: string;
  paymentBreakdown?: Record<string, number>;
  voidAdjustment?: { amountsByMethod?: Record<string, number> };
  items?: SaleItem[];
};
export type ReportReturn = {
  source_type: string;
  source_id: string;
  source_number: string;
  amount: number;
  created_at: string;
  commission_delta: number;
  compensates_id: number | null;
  original_restock: number;
  items: string;
};
export type VoidStock = { request_id: string; quantity: number; created_at: string };

export function merchandiseMetrics(sales: ReportSale[], returns: ReportReturn[], voidStock: VoidStock[], period: ReportPeriod, saleSources?: ReadonlyMap<string,ReportSale>) {
  const validSales = sales.filter(sale => sale.status !== 'voided' || sale.voidAdjustment?.amountsByMethod);
  const periodSales = validSales.filter(sale => inPeriod(sale.date?.slice(0, 10) || operationDay(sale.createdAt), period));
  const voids = sales.filter(sale => sale.status === 'voided' && inPeriod(operationDay(sale.voidedAt), period));
  const uncertainSales = sales.some(sale => sale.status === 'voided' && !sale.voidAdjustment?.amountsByMethod &&
    (voids.includes(sale) || inPeriod(sale.date?.slice(0, 10) || operationDay(sale.createdAt), period)));
  const purchases = new Map<string, { units: number; revenue: number; cost: number | null; name: string }>();
  const byMethod: Record<string, number> = {};
  let cost = 0;
  let missingCost = false;
  let missingDiscount = false;
  let discounts = 0;
  let units = 0;
  for (const sale of periodSales) {
    const methods = Object.entries(sale.paymentBreakdown || {});
    for (const [method, value] of methods.length ? methods : [[sale.payment || 'Sin desglose', sale.total]] as const) {
      byMethod[method] = (byMethod[method] || 0) + amount(value);
    }
    if (!sale.items?.length) {
      missingCost = true;
      missingDiscount = true;
    }
    for (const item of sale.items || []) {
      const recorded = measured(item.cost);
      const product = purchases.get(String(item.id)) || { units: 0, revenue: 0, cost: 0, name: item.name };
      product.units += amount(item.qty);
      product.revenue += amount(item.qty) * amount(item.price);
      product.cost = recorded === null || product.cost === null ? null : product.cost + recorded * amount(item.qty);
      purchases.set(String(item.id), product);
      if (recorded === null) missingCost = true;
      else cost += recorded * amount(item.qty);
      const originalPrice = measured(item.originalPrice);
      const discount = measured(item.discount) ?? (originalPrice === null ? null : Math.max(0, originalPrice - amount(item.price)));
      if (discount === null) missingDiscount = true;
      else discounts += discount * amount(item.qty);
      units += amount(item.qty);
    }
  }
  const source = saleSources ?? new Map(sales.flatMap(sale => [[sale.number, sale], [sale.clientId || sale.number, sale]] as const));
  const relevantReturns = returns.filter(row => row.source_type === 'sale' && inPeriod(operationDay(row.created_at), period));
  let refunded = 0;
  let compensated = 0;
  for (const row of relevantReturns) {
    const sign = row.compensates_id ? -1 : 1;
    if (sign === 1) refunded += amount(row.amount);
    else compensated += amount(row.amount);
    const sale = source.get(row.source_number) || source.get(row.source_id);
    for (const item of JSON.parse(row.items || '[]')) {
      if (item.destination !== 'available' && (item.destination || !row.original_restock)) continue;
      const unitCost = measured(item.cost ?? sale?.items?.find(entry => String(entry.id) === String(item.id))?.cost);
      if (unitCost === null) missingCost = true;
      else cost -= sign * amount(item.qty) * unitCost;
    }
  }
  const voidMovements = new Map(voidStock.filter(row => inPeriod(operationDay(row.created_at), period)).map(row => [row.request_id, row.quantity]));
  for (const sale of voids) {
    for (const item of sale.items || []) {
      const quantity = amount(voidMovements.get('void:' + sale.number + ':' + item.id));
      if (!quantity) continue;
      const unitCost = measured(item.cost);
      if (unitCost === null) missingCost = true;
      else cost -= quantity * unitCost;
    }
  }
  const collected = sum(periodSales, sale => amount(sale.total));
  const voided = sum(voids, sale => sum(Object.values(sale.voidAdjustment?.amountsByMethod || {}), amount));
  const net = uncertainSales ? null : collected - refunded + compensated - voided;
  return {
    gross: uncertainSales || missingDiscount ? null : collected + discounts,
    discounts: missingDiscount ? null : discounts,
    net,
    cost: missingCost ? null : cost,
    profit: net === null || missingCost ? null : net - cost,
    refunded, compensated, voided, sales: periodSales.length, units,
    ticket: !uncertainSales && periodSales.length ? collected / periodSales.length : null,
    byMethod,
    products: [...purchases].map(([id, item]) => ({ id, ...item, profit: item.cost === null ? null : item.revenue - item.cost })),
  };
}

export type ReportProduct = {
  id: string | number;
  name: string;
  category?: string;
  stock?: number;
  min?: number;
  cost?: number;
  price?: number;
  usage?: string;
  archivedAt?: string;
};

export function inventoryMetrics(products: ReportProduct[], sold: { id: string }[]) {
  const active = products.filter(product => !product.archivedAt);
  const soldIds = new Set(sold.map(product => product.id));
  const categories = new Map<string, number | null>();
  let capital: number | null = 0;
  let potential: number | null = 0;
  let saleCapital: number | null = 0;
  let repairOnly = 0;
  for (const item of active) {
    const units = amount(item.stock);
    if (!units) continue;
    const category = item.category || 'Sin categoría';
    const cost = measured(item.cost);
    const price = measured(item.price);
    const previous = categories.has(category) ? categories.get(category)! : 0;
    categories.set(category, previous === null || cost === null ? null : previous + cost * units);
    capital = capital === null || cost === null ? null : capital + cost * units;
    if (item.usage === 'repair') {
      repairOnly += units;
      continue;
    }
    potential = potential === null || price === null ? null : potential + price * units;
    saleCapital = saleCapital === null || cost === null ? null : saleCapital + cost * units;
  }
  return {
    capital,
    potential,
    margin: potential === null || saleCapital === null ? null : potential - saleCapital,
    repairOnly,
    categories: [...categories].map(([name, value]) => ({ name, value })),
    depleted: active.filter(item => amount(item.stock) <= 0).map(({id,name})=>({id,name})),
    low: active.filter(item => amount(item.stock) > 0 && amount(item.stock) <= amount(item.min)).map(({id,name,stock})=>({id,name,stock})),
    idle: active.filter(item => amount(item.stock) > 0 && item.usage !== 'repair' && !soldIds.has(String(item.id))).map(({id,name,stock})=>({id,name,stock})),
  };
}
import type { env } from './railway';

type ReportAccess = { costs: boolean; financial: boolean; technicians: boolean; export: boolean };
type DayAmount = { day: string; total: number };
const bogotaDate = (column: string) => `(${column}::timestamptz AT TIME ZONE 'America/Bogota')::date`;

export async function readBusinessReport(db: typeof env.DB, businessId: number, periods: NonNullable<ReturnType<typeof reportPeriods>>, access: ReportAccess) {
  const oldest = periods.previous.from;
  const newest = periods.current.to;
  const [state, orders, payments, returns, voidStock, settlements, recoveries, unavailable] = await Promise.all([
    db.prepare(`SELECT s.sales,s.products,s.receipt_settings,b.name FROM pos_business_state s JOIN pos_businesses b ON b.id=s.business_id
      WHERE s.business_id=?`).bind(businessId).first<{ sales: string; products: string; receipt_settings: string; name: string }>(),
    db.prepare(`SELECT o.id,o.order_number,o.status,o.final_total,o.estimated_total,o.parts_cost,o.created_at,o.delivered_at,o.repair_completed_at,
      o.commission_settled_at,o.commission_status,o.commission_amount,o.technician_name,o.technician_user_id,
      COALESCE(r.total,0) AS commission_deltas,COALESCE(p.total,0) AS paid,
      COALESCE(r.before_delivery_refund,0) AS before_delivery_refund,
      t.commission_percent AS projected_percent, settings.commission_mode AS projected_mode
      FROM pos_service_orders o
      LEFT JOIN (
        SELECT r.source_id,SUM(r.commission_delta) AS total,
          SUM(CASE WHEN r.compensates_id IS NULL THEN r.amount ELSE -r.amount END)
            FILTER (WHERE r.created_at::timestamptz <= delivered.delivered_at::timestamptz) AS before_delivery_refund
        FROM pos_returns r LEFT JOIN pos_service_orders delivered ON delivered.business_id=r.business_id AND delivered.id::text=r.source_id
        WHERE r.business_id=? AND r.source_type='service_order' GROUP BY r.source_id
      ) r ON r.source_id=o.id::text
      LEFT JOIN (SELECT order_id,SUM(amount) AS total FROM pos_service_payments WHERE business_id=? GROUP BY order_id) p ON p.order_id=o.id
      LEFT JOIN pos_service_technician_commissions t ON t.business_id=o.business_id AND t.technician_id=o.technician_user_id
      LEFT JOIN pos_service_settings settings ON settings.business_id=o.business_id
      WHERE o.business_id=? AND (o.status NOT IN ('Cancelado','Sin reparación','Entregado')
      OR GREATEST(o.created_at,o.delivered_at,o.repair_completed_at,o.commission_settled_at) >= ?
      OR o.commission_status='pending' OR r.total IS NOT NULL
      OR (o.status='Entregado' AND o.final_total>COALESCE(p.total,0)))`).bind(businessId,businessId,businessId,oldest).all<ServiceOrder & { technician_name: string; technician_user_id: number }>(),
    db.prepare(`SELECT ${bogotaDate('created_at')}::text AS day,SUM(amount) AS total FROM pos_service_payments WHERE business_id=?
      AND ${bogotaDate('created_at')} BETWEEN ?::date AND ?::date GROUP BY 1`).bind(businessId,oldest,newest).all<DayAmount>(),
    db.prepare(`SELECT r.source_type,r.source_id,r.source_number,r.amount,r.created_at,r.items,r.compensates_id,r.commission_delta,
      COALESCE(original.restock,r.restock) AS original_restock
      FROM pos_returns r LEFT JOIN pos_returns original ON original.business_id=r.business_id AND original.id=r.compensates_id
      WHERE r.business_id=? AND ${bogotaDate('r.created_at')} BETWEEN ?::date AND ?::date`).bind(businessId,oldest,newest).all<ReportReturn>(),
    db.prepare(`SELECT request_id,created_at,after_stock-before_stock AS quantity FROM pos_inventory_adjustments
      WHERE business_id=? AND kind='Anulación' AND request_id LIKE 'void:%' AND ${bogotaDate('created_at')} BETWEEN ?::date AND ?::date`).bind(businessId,oldest,newest).all<VoidStock>(),
    db.prepare(`SELECT id AS reference,technician_id,technician_name,total,${bogotaDate('paid_at')}::text AS day
      FROM pos_technician_settlements WHERE business_id=? AND paid_at IS NOT NULL AND ${bogotaDate('paid_at')} BETWEEN ?::date AND ?::date`)
      .bind(businessId,oldest,newest).all<DayAmount & { technician_id: number; technician_name: string; reference: number }>(),
    db.prepare(`SELECT c.id AS reference,s.technician_id,s.technician_name,c.amount AS total,${bogotaDate('c.created_at')}::text AS day
      FROM pos_technician_settlement_compensations c JOIN pos_technician_settlements s ON s.business_id=c.business_id AND s.id=c.settlement_id
      WHERE c.business_id=? AND ${bogotaDate('c.created_at')} BETWEEN ?::date AND ?::date`)
      .bind(businessId,oldest,newest).all<DayAmount & { technician_id: number; technician_name: string; reference: number }>(),
    db.prepare("SELECT COUNT(*) AS total FROM pos_inventory_units WHERE business_id=? AND status='returned'")
      .bind(businessId).first<{ total:number }>(),
  ]);
  const sales: ReportSale[] = JSON.parse(state?.sales || '[]');
  for (const order of orders.results) {
    order.receivedDay = operationDay(order.created_at);
    order.deliveredDay = operationDay(order.delivered_at);
    order.completedDay = operationDay(order.repair_completed_at);
    order.commissionDay = operationDay(order.commission_settled_at);
  }
  const saleSources = new Map(sales.flatMap(sale => [[sale.number,sale],[sale.clientId || sale.number,sale]] as const));
  const products: ReportProduct[] = JSON.parse(state?.products || '[]');
  const repairsReturns = returns.results.filter(row => row.source_type === 'service_order');
  const ordersById = new Map(orders.results.map(order => [String(order.id),order]));
  const signedRefund = (row: ReportReturn) => (row.compensates_id ? -1 : 1) * amount(row.amount);
  const recognitionAdjustments = (rows: ReportReturn[]) => ({
    recognizedRefund: sum(rows.filter(row => {
      const delivered = ordersById.get(String(row.source_id))?.delivered_at;
      return Boolean(delivered && Date.parse(row.created_at) > Date.parse(delivered));
    }), signedRefund),
    missingRecognition: rows.some(row => {
      const order=ordersById.get(String(row.source_id));
      return !order || (order.status === 'Entregado' && !order.delivered_at);
    }),
  });
  const byPeriod = (period: ReportPeriod) => {
    const merchandise = merchandiseMetrics(sales, returns.results, voidStock.results, period, saleSources);
    const repairReturns = repairsReturns.filter(row => inPeriod(operationDay(row.created_at), period));
    const workshop = repairMetrics(orders.results, period, {
      collected: sum(payments.results.filter(row => inPeriod(row.day, period)), row => amount(row.total)),
      refunded: sum(repairReturns, signedRefund),
      commissionAdjustment: sum(repairReturns, row => amount(row.commission_delta)),
      ...recognitionAdjustments(repairReturns),
    });
    return { merchandise, workshop };
  };
  const current = byPeriod(periods.current);
  const previous = byPeriod(periods.previous);
  const start = Date.parse(periods.current.from + 'T00:00:00Z');
  const days = Math.round((Date.parse(periods.current.to + 'T00:00:00Z') - start) / dayMs) + 1;
  const step = Math.max(1, Math.ceil(days / 8));
  const dayAt = (offset: number) => new Date(start + offset * dayMs).toISOString().slice(0, 10);
  const series = [];
  for (let offset = 0; offset < days; offset += step) {
    const period = { from: dayAt(offset), to: dayAt(Math.min(days - 1, offset + step - 1)) };
    series.push({ period, ...byPeriod(period) });
  }
  const inventory = inventoryMetrics(products, current.merchandise.products);
  const technicianGroups = new Map<string, { name: string; orders: typeof orders.results; paid: number; recovered: number; operations: {day:string;label:string;reference:string;value:number|null}[] }>();
  const addTechnician = (id: number, name: string) => {
    const key = String(id);
    const group = technicianGroups.get(key) || { name, orders: [], paid: 0, recovered: 0, operations: [] };
    technicianGroups.set(key, group);
    return group;
  };
  if (access.technicians) {
    for (const order of orders.results) {
      if (order.technician_user_id) addTechnician(order.technician_user_id,order.technician_name).orders.push(order);
    }
    for (const row of settlements.results) {
      if (inPeriod(row.day,periods.current)) {
        const group = addTechnician(row.technician_id,row.technician_name);
        group.paid += amount(row.total);
        group.operations.push({day:row.day,label:"Liquidación pagada",reference:String(row.reference),value:amount(row.total)});
      }
    }
    for (const row of recoveries.results) {
      if (inPeriod(row.day,periods.current)) {
        const group = addTechnician(row.technician_id,row.technician_name);
        group.recovered += amount(row.total);
        group.operations.push({day:row.day,label:"Recuperación",reference:String(row.reference),value:amount(row.total)});
      }
    }
  }
  const returnByOrder = new Map<string, ReportReturn[]>();
  for (const row of repairsReturns) {
    if (!inPeriod(operationDay(row.created_at), periods.current)) continue;
    const key = String(row.source_id);
    const entries = returnByOrder.get(key) || [];
    entries.push(row);
    returnByOrder.set(key, entries);
  }
  const technicians = [...technicianGroups.values()].map(group => {
    const adjustments = group.orders.flatMap(order => returnByOrder.get(String(order.id)) || []);
    const metrics = repairMetrics(group.orders, periods.current, {
      collected: 0,
      refunded: sum(adjustments, signedRefund),
      commissionAdjustment: sum(adjustments, row => amount(row.commission_delta)),
      ...recognitionAdjustments(adjustments),
    });
    const operations = [
      ...group.operations,
      ...group.orders.filter(order=>inPeriod(order.commissionDay ?? '',periods.current)).map(order=>({
        day:order.commissionDay ?? '',label:'Comisión generada',reference:order.order_number,
        value:measured(order.commission_amount) === null ? null : amount(order.commission_amount)-amount(order.commission_deltas),
      })),
      ...adjustments.map(row=>({day:operationDay(row.created_at),label:'Ajuste de comisión',reference:row.source_number,value:amount(row.commission_delta)})),
    ].sort((a,b)=>b.day.localeCompare(a.day));
    return { operations, id: group.orders[0]?.technician_user_id ?? group.name, name: group.name, delivered: metrics.delivered, revenue: metrics.credited, generated: metrics.generatedCommission,
      pending: sum(group.orders.filter(order => order.commission_status === 'pending'), order => amount(order.commission_amount)),
      paid: group.paid, recovered: group.recovered, adjusted: metrics.commissionAdjustment,
      refund: metrics.refundablePaid, hours: metrics.averageHours, samples: metrics.repairTimeSamples, profit: metrics.profit };
  });
  const hideCosts = !access.costs || !access.financial;
  const openOrders = orders.results.filter(order => !['Cancelado','Sin reparación','Entregado'].includes(order.status));
  const projectable = openOrders.flatMap(order => {
    const price = amount(order.final_total) || amount(order.estimated_total);
    const parts = measured(order.parts_cost);
    const percent = measured(order.projected_percent);
    if (!price || parts === null || percent === null) return [];
    const base = Math.max(0, price - (order.projected_mode === 'net' ? 0 : parts));
    return [price - parts - Math.round(base * percent / 100)];
  });
  const sanitize = ({ merchandise, workshop }: typeof current) => ({
    merchandise: { ...merchandise, cost: hideCosts ? null : merchandise.cost, profit: hideCosts ? null : merchandise.profit,
      products: merchandise.products.map(product => ({ ...product, cost: hideCosts ? null : product.cost, profit: hideCosts ? null : product.profit })) },
    workshop: { ...workshop, parts: hideCosts ? null : workshop.parts, profit: hideCosts || !access.technicians ? null : workshop.profit,
      generatedCommission: access.technicians ? workshop.generatedCommission : null,
      commissionExpense: access.technicians ? workshop.commissionExpense : null,
      commissionAdjustment: access.technicians ? workshop.commissionAdjustment : null,
      outstanding: access.financial ? workshop.outstanding : null },
  });
  return { businessId, logo:access.export ? receiptSettings(JSON.parse(state?.receipt_settings || "{}")).logo : "", projection: hideCosts || !access.technicians ? null : {
      value: projectable.length ? sum(projectable,amount) : null,
      eligible:projectable.length,total:openOrders.length,
    }, business: (state?.receipt_settings ? JSON.parse(state.receipt_settings).businessName : '') || state?.name || 'DitaPOS Tech', generatedAt: new Date().toISOString(), periods, access,
    current: sanitize(current), previous: sanitize(previous), series: series.map(({period,...data}) => {
      const {merchandise,workshop} = sanitize(data);
      const workshopActivity = [workshop.received,workshop.completed,workshop.delivered,workshop.collected,workshop.credited,workshop.parts,workshop.refundablePaid].some(Boolean);
      return { period, workshopActivity, businessActivity: workshopActivity || [merchandise.sales,merchandise.refunded,merchandise.voided,merchandise.compensated].some(Boolean), sales:merchandise.net, repairs:workshop.credited, collectedRepairs:workshop.collected,
        salesProfit:merchandise.profit, repairProfit:workshop.profit,
        cost: [merchandise.cost,workshop.parts,workshop.commissionExpense].some(value=>value===null) ? null : sum([merchandise.cost,workshop.parts,workshop.commissionExpense],amount) };
    }), inventory: {
      ...inventory, unavailableSerialized: amount(unavailable?.total), potential:access.financial ? inventory.potential : null, capital: hideCosts ? null : inventory.capital, margin: hideCosts ? null : inventory.margin,
      categories: hideCosts ? [] : inventory.categories,
    }, technicians };
}
