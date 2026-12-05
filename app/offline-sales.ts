export type PendingSaleLine = { id: number; name: string; qty: number; price: number; originalPrice: number; valuationRef?: string; unitIdentifiers?: string[] };
export type PendingSale = {
  clientId: string;
  shiftId: number;
  offline: boolean;
  terminalId?: string;
  terminalSecret?: string;
  catalogVersion?: string;
  sequence?: number;
  occurredAt?: string;
  sale: {
    clientId: string;
    actorUserId: number;
    createdAt: string;
    items?: PendingSaleLine[];
    [key:string]: unknown;
  };
};

const entryPrefix = (key: string) => `${key}:entry:`;
const legacyPrefix = 'cellhouse-offline-sales-v2:';
const legacyQueue = (name: string, key: string) => name.startsWith(legacyPrefix) && name.endsWith(key.slice(key.indexOf(':')));

export const saleQueueKey = (account: { id:number; businessId?:number }) => `cellhouse-offline-sales-v3:${account.businessId || 1}:${account.id}`;
export const tracksSaleQueue = (name: string, key: string) => name.startsWith(entryPrefix(key)) || legacyQueue(name,key);

export function pendingSalesFor(key: string): PendingSale[] {
  let storage: Storage;
  try { storage=window.localStorage; } catch { return []; }
  const entries = new Map<string, PendingSale>();
  function add(value: unknown) {
    if (value && typeof value === 'object' && 'clientId' in value && typeof value.clientId === 'string') {
      entries.set(value.clientId, value as PendingSale);
    }
  }
  function read(name: string) {
    try { return JSON.parse(storage.getItem(name) || 'null'); } catch { return null; }
  }
  const prefix = entryPrefix(key);
  for (const name of Object.keys(storage)) {
    if (name.startsWith(prefix)) add(read(name));
    else if (legacyQueue(name,key)) {
      const previous=read(name);
      if (Array.isArray(previous)) previous.forEach(add);
    }
  }
  return Array.from(entries.values());
}

// Saving each operation separately avoids two tabs overwriting the same queue.
export function retainPendingSale(key: string, sale: PendingSale) {
  window.localStorage.setItem(entryPrefix(key) + sale.clientId, JSON.stringify(sale));
}

export function forgetConfirmedSale(key: string, clientId: string) {
  const storage = window.localStorage;
  storage.removeItem(entryPrefix(key) + clientId);
  for (const name of Object.keys(storage)) {
    if (!legacyQueue(name,key)) continue;
    let previous;
    try { previous=JSON.parse(storage.getItem(name) || '[]'); } catch { continue; }
    if (Array.isArray(previous) && previous.some(entry => entry?.clientId === clientId)) {
      storage.setItem(name, JSON.stringify(previous.filter(entry => entry?.clientId !== clientId)));
    }
  }
}
