type Account = { role?: string; permissions?: string[] };
export const maySeeCost = (user: Account | null | undefined) => user?.role === 'owner' ||
  Boolean(user?.permissions?.includes('Ver costos y márgenes') || user?.permissions?.includes('Editar costos y precios'));

const economicKeys = new Set([
  'cost','unit_cost','unitCost','totalCost','total_cost','parts_cost','partsCost','margin','profit',
  'commission_delta','commission_amount','commission_base','commission_percent','commission_mode',
  'commission_paid_at','commission_paid_by_name','commission_settled_at','technician_commissions',
]);
const credentialKeys=new Set(['device_password','devicePassword','password_hash','passwordHash','code_hash']);

export function publicFinancialFields(value: any, showCosts: boolean, showCommissions: boolean): any {
  if (Array.isArray(value)) return value.map(entry=>publicFinancialFields(entry,showCosts,showCommissions));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key])=>{
    if (credentialKeys.has(key)) return false;
    if (key.startsWith('commission_') || key === 'technician_commissions') return showCommissions;
    return showCosts || !economicKeys.has(key);
  }).map(([key,entry])=>[key,publicFinancialFields(entry,showCosts,showCommissions)]));
}
