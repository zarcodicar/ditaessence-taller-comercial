export const refundMethods = ['Efectivo', 'Tarjeta', 'Transferencia'] as const;
type RefundMethod = typeof refundMethods[number];
type Amounts = Record<RefundMethod, number>;
type RefundRow = { amount: number; payment_method: string; payment_breakdown?: string | null };

export function refundBreakdown(value: unknown, method: string, total: number): Amounts | null {
  const source = value ?? { [method]: total };
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  if (Object.keys(source).some(key => !refundMethods.includes(key as RefundMethod))) return null;
  const result = { Efectivo: 0, Tarjeta: 0, Transferencia: 0 };
  for (const key of refundMethods) {
    const amount = Number((source as Record<string, unknown>)[key] ?? 0);
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > total) return null;
    result[key] = amount;
  }
  return Object.values(result).reduce((sum, amount) => sum + amount, 0) === total ? result : null;
}

export function recordedRefund(row: RefundRow): Amounts | null {
  return refundBreakdown(row.payment_breakdown ? JSON.parse(row.payment_breakdown) : null, row.payment_method, Number(row.amount));
}

export function remainingRefundMethods(original: Amounts, rows: RefundRow[]): Amounts {
  const remaining = { ...original };
  for (const row of rows) {
    const breakdown = recordedRefund(row);
    let overflow = breakdown ? 0 : Number(row.amount);
    for (const method of refundMethods) {
      const requested = breakdown?.[method] || 0;
      const used = Math.min(requested, remaining[method]);
      remaining[method] -= used;
      overflow += requested - used;
    }
    for (const method of ['Tarjeta', 'Transferencia', 'Efectivo'] as const) {
      const applied = Math.min(overflow, remaining[method]);
      remaining[method] -= applied;
      overflow -= applied;
    }
  }
  return remaining;
}
