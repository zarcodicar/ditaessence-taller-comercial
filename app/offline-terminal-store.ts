import type { PendingSale } from './offline-sales';

export type TerminalGrant = {
  terminalId: string;
  shiftId: number;
  catalogVersion: string;
  issuedAt: string;
  expiresAt: string;
  firstSequence: number;
  lastSyncedSequence: number;
  state: string;
  products: Array<{ id: number; name: string; barcode?: string; sku?: string; price: number; stock: number; category?: string; serialized?: boolean }>;
  policy: { maxDiscountPercent: number; canDiscount?: boolean; blockBelowCost: boolean };
};

type TerminalData = {
  scope: string;
  terminalId: string;
  terminalSecret: string;
  grant?: TerminalGrant;
  frozen?: boolean;
  lastSequence: number;
  confirmedQuantities?: Record<string, number>;
  sales: PendingSale[];
};

export const offlineStoreEvent = 'tech-offline-terminal-updated';

let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('ditapos-tech-offline', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('terminals', { keyPath: 'scope' });
    request.onsuccess = () => {
      const connection = request.result;
      connection.onversionchange = () => { connection.close(); database = undefined; };
      resolve(connection);
    };
    request.onerror = () => { database = undefined; reject(request.error); };
  });
  return database;
}

function newTerminal(scope: string): TerminalData {
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, '0')).join('');
  return { scope, terminalId: crypto.randomUUID(), terminalSecret: secret, lastSequence: 0, sales: [] };
}

export async function readOfflineTerminal(scope: string): Promise<TerminalData | null> {
  const connection = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = connection.transaction('terminals').objectStore('terminals').get(scope);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
}

async function updateTerminal(scope: string, update: (previous: TerminalData) => TerminalData): Promise<TerminalData> {
  const connection = await openDatabase();
  return new Promise((resolve, reject) => {
    // The sequence, local balance and sale commit together, including across tabs.
    const transaction = connection.transaction('terminals', 'readwrite', { durability: 'strict' });
    const objectStore = transaction.objectStore('terminals');
    const request = objectStore.get(scope);
    let value: TerminalData;
    let issue: unknown;
    request.onsuccess = () => {
      try {
        value = update(request.result ?? newTerminal(scope));
        objectStore.put(value);
      } catch (error) {
        issue = error;
        transaction.abort();
      }
    };
    transaction.onabort = () => reject(issue ?? transaction.error);
    transaction.oncomplete = () => {
      window.dispatchEvent(new Event(offlineStoreEvent));
      try { localStorage.setItem(offlineStoreEvent, crypto.randomUUID()); } catch { /* IndexedDB already committed. */ }
      resolve(value);
    };
  });
}

export const terminalIdentity = (scope: string) => updateTerminal(scope, previous => previous);

export function installTerminalGrant(scope: string, grant: TerminalGrant) {
  return updateTerminal(scope, previous => {
    if (previous.sales.length || previous.terminalId !== grant.terminalId) throw new Error('Hay operaciones pendientes en el dispositivo.');
    if (previous.grant?.shiftId === grant.shiftId && previous.frozen) throw new Error('Esta terminal ya detuvo las ventas de ese turno.');
    return { ...previous, grant, frozen: false, lastSequence: grant.lastSyncedSequence, confirmedQuantities: {} };
  });
}

export function grantAvailable(terminal: TerminalData | null, shiftId: number, time = Date.now()) {
  return Boolean(terminal?.grant && terminal.grant.shiftId === shiftId && !terminal.frozen &&
    time >= Date.parse(terminal.grant.issuedAt) && time < Date.parse(terminal.grant.expiresAt));
}

export function terminalProducts(terminal: TerminalData | null) {
  const quantities = { ...terminal?.confirmedQuantities };
  for (const entry of terminal?.sales ?? []) {
    for (const item of entry.sale.items ?? []) {
      const key = String(item.id);
      quantities[key] = (quantities[key] || 0) + item.qty;
    }
  }
  return (terminal?.grant?.products ?? []).map(product => ({
    ...product, stock: Math.max(0, product.stock - (quantities[product.id] || 0)),
  }));
}

export async function withTerminalLock<T>(scope: string, run: () => Promise<T>): Promise<T> {
  if (!navigator.locks) throw new Error('Abre DitaPOS en un navegador actualizado para preparar o registrar ventas sin conexión.');
  return await navigator.locks.request('ditapos-tech-terminal:' + scope, run);
}

export function queueTerminalSale(scope: string, entry: PendingSale) {
  return withTerminalLock(scope, () => updateTerminal(scope, previous => {
    if (previous.sales.some(item => item.clientId === entry.clientId)) return previous;
    if (!grantAvailable(previous, entry.shiftId)) throw new Error('La autorización de venta sin conexión venció o la terminal ya está conciliando.');
    const grant = previous.grant!;
    const items = entry.sale.items ?? [];
    if (!items.length || items.length > 200) throw new Error('La venta debe incluir entre 1 y 200 referencias.');
    const products = new Map(terminalProducts(previous).map(product => [String(product.id), product]));
    for (const item of items) {
      const product = products.get(String(item.id));
      if (!product || product.serialized || !Number.isSafeInteger(item.qty) || item.qty < 1 || product.stock < item.qty || product.price !== item.originalPrice) {
        throw new Error('El producto o su disponibilidad cambió en otra pestaña. Revisa el carrito.');
      }
      const discount = item.originalPrice - item.price;
      if (!Number.isSafeInteger(item.price) || item.price < 0 || discount < 0 ||
          (discount > 0 && !grant.policy.canDiscount) || discount * 100 > item.originalPrice * grant.policy.maxDiscountPercent) {
        throw new Error('El descuento no coincide con las reglas autorizadas para la terminal. Revisa el carrito.');
      }
    }
    const total = items.reduce((sum, item) => sum + item.price * item.qty, 0);
    if (!Number.isSafeInteger(total) || total > 2147483647 || total !== entry.sale.total) {
      throw new Error('El importe de la venta no coincide con el carrito o supera el límite permitido.');
    }
    const sequence = previous.lastSequence + 1;
    const sale = { ...entry, terminalId: previous.terminalId, catalogVersion: grant.catalogVersion, sequence, occurredAt: entry.sale.createdAt };
    return { ...previous, lastSequence: sequence, sales: [...previous.sales, sale] };
  }));
}

export function resolveTerminalSale(scope: string, clientId: string, applied: boolean) {
  return updateTerminal(scope, previous => {
    const entry = previous.sales.find(sale => sale.clientId === clientId);
    if (!entry) return previous;
    const quantities = { ...previous.confirmedQuantities };
    if (applied) for (const item of entry.sale.items ?? []) quantities[item.id] = (quantities[item.id] || 0) + item.qty;
    return { ...previous, confirmedQuantities: quantities, sales: previous.sales.filter(sale => sale.clientId !== clientId) };
  });
}

export function freezeTerminal(scope: string, shiftId: number) {
  return updateTerminal(scope, previous => previous.grant?.shiftId === shiftId ? { ...previous, frozen: true } : previous);
}
