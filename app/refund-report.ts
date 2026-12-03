import { serviceDay } from './service-time.ts';

type Sale = { number?: string; clientId?: string; status?: string; date?: string; createdAt?: string; voidedAt?: string; total?: number; items?: any[]; voidAdjustment?: {amountsByMethod?: Record<string,number>} };

function historicalCost(value: unknown): number | null {
  if (value == null || value === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

export function reconcileRefundPeriods(sales: Sale[], adjustments: {returns:any[];voidStock:any[]}, from: string, to: string) {
  const within = (day: string) => !!day && (!from || day >= from) && (!to || day <= to);
  const result = { sale: 0, repair: 0, cost: 0, missingCost: false, missingRevenue: false };
  const source = new Map<string, Sale>();
  for (const sale of sales) {
    if (sale.number) source.set(String(sale.number),sale);
    if (sale.clientId) source.set(String(sale.clientId),sale);
    if (sale.status === 'voided' && !sale.voidAdjustment?.amountsByMethod
      && (within(String(sale.date || '').slice(0,10) || serviceDay(sale.createdAt)) || within(serviceDay(sale.voidedAt)))) result.missingRevenue = true;
  }
  const applyCost = (quantity:number,cost:unknown) => {
    if (!quantity) return;
    const originalCost = historicalCost(cost);
    if (originalCost === null) result.missingCost = true;
    else result.cost += quantity * originalCost;
  };
  for (const row of adjustments.returns) {
    const sign = row.compensates_id ? -1 : 1;
    if (row.source_type === 'service_order') {
      result.repair += sign * Number(row.amount);
      continue;
    }
    const sale = source.get(String(row.source_number)) || source.get(String(row.source_id));
    if (sale?.status === 'voided' && !sale.voidAdjustment?.amountsByMethod) {
      result.missingRevenue = true;
      continue;
    }
    result.sale += sign * Number(row.amount);
    for (const item of JSON.parse(row.items || '[]')) {
      if (item.destination !== 'available' && (item.destination || !row.original_restock)) continue;
      applyCost(sign * Number(item.qty), item.cost ?? sale?.items?.find(entry => String(entry.id) === String(item.id))?.cost);
    }
  }
  const movements = new Map(adjustments.voidStock.map(row=>[row.request_id,row]));
  for (const sale of sales) {
    const amounts = sale.voidAdjustment?.amountsByMethod;
    if (sale.status !== 'voided' || !amounts || !within(serviceDay(sale.voidedAt))) continue;
    result.sale += Object.values(amounts).reduce((sum, amount)=>sum+Number(amount),0);
    for (const item of sale.items || []) {
      const movement = movements.get('void:'+sale.number+':'+item.id);
      applyCost(Number(movement?.quantity || 0),item.cost);
    }
  }
  return result;
}

export { historicalCost };
