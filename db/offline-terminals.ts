import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { env } from '@/db/railway';
import { receiptSettings } from '../app/receipt-settings';

type Database = Pick<typeof env.DB, 'prepare'>;
type Actor = { id: number | string; businessId: number; role: string; permissions: string[] };
type Turn = {
  id: number | string; opened_at: string; opened_by_user_id: number | string; status: string;
  reconciliation_started_at?: string | null; parked_at?: string | null;
};
type Terminal = { terminal_id: string; user_id: number | string; credential_hash: string; label: string; last_seen: string; drained_at: string | null; accepted_sequence: number };
type ProductTerms = { id: string | number; name: string; barcode: string; sku: string; price: number; cost: number | null };
type Policy = Pick<ReturnType<typeof receiptSettings>, 'restrictPriceEdits' | 'maxDiscountPercent' | 'blockBelowCost'> & { canDiscount: boolean };
type Terms = { products: Record<string, ProductTerms>; policy: Policy };
type Catalog = { version: string; start_sequence: number; issued_at: string; expires_at: string; terms: Terms; digest: string; session_digest: string };

const maxSequence = 2147483647;
const leaseMs = 12 * 60 * 60 * 1000;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const defaultLabel = (id: string) => 'Terminal ' + id.slice(0, 8).toUpperCase();
const time = () => new Date().toISOString();
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const saleSequence = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= maxSequence ? value : 0;
const canReconcile = (shift: Turn) => shift.status === 'open' || shift.status === 'parked';

export class OfflineTerminalError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

export async function initializeOfflineTerminals() {
  await env.DB.transaction(async db => {
    await db.prepare('SELECT pg_advisory_xact_lock(67513924)').first();
    await db.prepare('ALTER TABLE pos_cash_shifts ADD COLUMN IF NOT EXISTS reconciliation_started_at TEXT, ADD COLUMN IF NOT EXISTS parked_at TEXT, ADD COLUMN IF NOT EXISTS parked_by BIGINT, ADD COLUMN IF NOT EXISTS park_reason TEXT').run();
    const openIndex = await db.prepare("SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND tablename='pos_cash_shifts' AND indexname='idx_pos_cash_shifts_single_open'").first<{ indexdef: string }>();
    if (openIndex && !openIndex.indexdef.includes('(business_id)')) {
      await db.prepare('DROP INDEX idx_pos_cash_shifts_single_open').run();
    }
    await db.prepare("UPDATE pos_cash_shifts SET status='parked' WHERE status='open' AND parked_at IS NOT NULL").run();
    await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_cash_shifts_single_open ON pos_cash_shifts(business_id) WHERE status='open'").run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_pos_cash_shifts_parked ON pos_cash_shifts(business_id,id) WHERE parked_at IS NOT NULL').run();
    await db.prepare(
      "CREATE TABLE IF NOT EXISTS pos_offline_terminals (business_id BIGINT NOT NULL, shift_id BIGINT NOT NULL REFERENCES pos_cash_shifts(id) ON DELETE CASCADE, terminal_id TEXT NOT NULL, user_id BIGINT NOT NULL, credential_hash TEXT NOT NULL, label TEXT NOT NULL, last_seen TEXT NOT NULL, drained_at TEXT, accepted_sequence INTEGER NOT NULL DEFAULT 0 CHECK (accepted_sequence>=0), PRIMARY KEY (business_id,shift_id,terminal_id))"
    ).run();
    await db.prepare(
      "CREATE TABLE IF NOT EXISTS pos_offline_catalogs (id BIGSERIAL PRIMARY KEY, version TEXT NOT NULL UNIQUE, business_id BIGINT NOT NULL, shift_id BIGINT NOT NULL, terminal_id TEXT NOT NULL, start_sequence INTEGER NOT NULL CHECK (start_sequence>0), issued_at TEXT NOT NULL, expires_at TEXT NOT NULL, digest TEXT NOT NULL, session_digest TEXT NOT NULL, terms JSONB NOT NULL, FOREIGN KEY (business_id,shift_id,terminal_id) REFERENCES pos_offline_terminals(business_id,shift_id,terminal_id) ON DELETE CASCADE)"
    ).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_pos_offline_catalogs_sequence ON pos_offline_catalogs(business_id,shift_id,terminal_id,start_sequence DESC,id DESC)").run();
    await db.prepare(
      "CREATE TABLE IF NOT EXISTS pos_offline_sale_sequences (business_id BIGINT NOT NULL, shift_id BIGINT NOT NULL, terminal_id TEXT NOT NULL, sequence_no INTEGER NOT NULL CHECK (sequence_no>0), client_id TEXT NOT NULL, digest TEXT NOT NULL, outcome TEXT NOT NULL CHECK (outcome IN ('applied','rejected')), PRIMARY KEY (business_id,shift_id,terminal_id,sequence_no), UNIQUE (business_id,client_id), FOREIGN KEY (business_id,shift_id,terminal_id) REFERENCES pos_offline_terminals(business_id,shift_id,terminal_id) ON DELETE CASCADE)"
    ).run();
    await db.prepare(
      "CREATE TABLE IF NOT EXISTS pos_offline_sale_conflicts (business_id BIGINT NOT NULL, shift_id BIGINT NOT NULL, terminal_id TEXT NOT NULL, sequence_no INTEGER NOT NULL, client_id TEXT NOT NULL, user_id BIGINT NOT NULL, digest TEXT NOT NULL, reason TEXT NOT NULL, submitted_at TEXT NOT NULL, payload JSONB NOT NULL, resolved_at TEXT, resolved_by BIGINT, resolution_reason TEXT, PRIMARY KEY (business_id,client_id), UNIQUE (business_id,shift_id,terminal_id,sequence_no), FOREIGN KEY (business_id,shift_id,terminal_id) REFERENCES pos_offline_terminals(business_id,shift_id,terminal_id) ON DELETE CASCADE)"
    ).run();
  });
}

function terminalCredential(data: any) {
  const id = typeof data.terminalId === 'string' ? data.terminalId.toLowerCase() : '';
  const secret = data.terminalSecret;
  if (!uuid.test(id) || typeof secret !== 'string' || !/^[0-9a-f]{64}$/i.test(secret)) {
    throw new OfflineTerminalError('Esta terminal debe autorizarse en línea.', 400, 'TERMINAL_REQUIRED');
  }
  return { id, digest: hash(secret) };
}

async function authenticatedTerminal(db: Database, actor: Actor, shiftId: number | string, data: any, lock = false) {
  const credential = terminalCredential(data);
  const terminal = await db.prepare('SELECT * FROM pos_offline_terminals WHERE business_id=? AND shift_id=? AND terminal_id=?' + (lock ? ' FOR UPDATE' : ''))
    .bind(actor.businessId, shiftId, credential.id).first<Terminal>();
  if (!terminal || Number(terminal.user_id) !== Number(actor.id) ||
    !timingSafeEqual(Buffer.from(terminal.credential_hash, 'hex'), Buffer.from(credential.digest, 'hex'))) {
    throw new OfflineTerminalError('La terminal no está autorizada para este turno y usuario.', 403, 'TERMINAL_DENIED');
  }
  return terminal;
}

export async function lockOfflineTurn(db: Database, businessId: number, shiftId: number) {
  if (!Number.isSafeInteger(shiftId) || shiftId < 1) throw new OfflineTerminalError('Selecciona un turno válido.', 400, 'SHIFT_REQUIRED');
  const shift = await db.prepare('SELECT * FROM pos_cash_shifts WHERE business_id=? AND id=? FOR UPDATE').bind(businessId, shiftId).first<Turn>();
  if (!shift) throw new OfflineTerminalError('El turno no está disponible.', 404, 'SHIFT_NOT_FOUND');
  return shift;
}

function catalogTerms(state: { products: string; receipt_settings: string } | null, actor: Actor): Terms {
  const settings = receiptSettings(JSON.parse(state?.receipt_settings || '{}'));
  const products = JSON.parse(state?.products || '[]');
  return {
    products: Object.fromEntries(products.filter((p: any) =>
      !p.archivedAt && !p.serialized && p.usage !== 'repair' && Number.isSafeInteger(p.price) && p.price >= 0
    ).map((p: any) => [String(p.id), {
      id: p.id, name: String(p.name), barcode: String(p.barcode || ''), sku: String(p.sku || ''),
      price: p.price, cost: typeof p.cost === 'number' && Number.isFinite(p.cost) && p.cost >= 0 ? p.cost : null,
    }])),
    policy: {
      restrictPriceEdits: settings.restrictPriceEdits,
      maxDiscountPercent: settings.maxDiscountPercent,
      blockBelowCost: settings.blockBelowCost,
      canDiscount: !settings.blockBelowCost && (!settings.restrictPriceEdits || actor.role === 'owner' || actor.permissions.includes('Aplicar descuentos en ventas')),
    },
  };
}

export async function authorizeOfflineTerminal(db: Database, actor: Actor, data: any, device: string | null, session: { digest: string; expiresAt: string }) {
  const shiftId = Number(data.shiftId);
  const credential = terminalCredential(data);
  const state = await db.prepare('SELECT products,receipt_settings FROM pos_business_state WHERE business_id=? FOR SHARE')
    .bind(actor.businessId).first<{ products: string; receipt_settings: string }>();
  const shift = await lockOfflineTurn(db, actor.businessId, shiftId);
  if (shift.status !== 'open' || shift.parked_at || shift.reconciliation_started_at) {
    throw new OfflineTerminalError('Este turno ya no admite nuevas autorizaciones.', 409, 'SHIFT_NOT_ADMITTING');
  }
  const stamp = time();
  const label = device ? device + ' · ' + defaultLabel(credential.id) : defaultLabel(credential.id);
  await db.prepare('INSERT INTO pos_offline_terminals(business_id,shift_id,terminal_id,user_id,credential_hash,label,last_seen) VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING terminal_id')
    .bind(actor.businessId, shiftId, credential.id, actor.id, credential.digest, label, stamp).run();
  const terminal = await authenticatedTerminal(db, actor, shiftId, data, true);
  if (terminal.drained_at) throw new OfflineTerminalError('La terminal ya concilió este turno.', 409, 'TERMINAL_RECONCILED');
  const scope = [actor.businessId, shiftId, terminal.terminal_id] as const;
  const acceptedSequence = Number(terminal.accepted_sequence);
  let catalog = await db.prepare('SELECT version,start_sequence,issued_at,expires_at,terms,digest,session_digest FROM pos_offline_catalogs WHERE business_id=? AND shift_id=? AND terminal_id=? ORDER BY start_sequence DESC,id DESC LIMIT 1')
    .bind(...scope).first<Catalog>();
  const latest = catalog;
  if (!latest || data.lastSequence === acceptedSequence) {
    const terms = catalogTerms(state, actor);
    const encoded = JSON.stringify(terms);
    const digest = hash(encoded);
    if (latest?.digest !== digest || latest.expires_at <= stamp || latest.session_digest !== session.digest) {
      catalog = {
        version: randomUUID(), start_sequence: acceptedSequence + 1, issued_at: stamp,
        expires_at: new Date(Math.min(Date.parse(stamp) + leaseMs, Date.parse(session.expiresAt))).toISOString(),
        terms, digest, session_digest: session.digest,
      };
      // La versión se fija al primer número de secuencia que aún no fue recibido.
      // El cliente actualiza la concesión únicamente bajo el bloqueo de su cola local.
      await db.prepare('INSERT INTO pos_offline_catalogs(version,business_id,shift_id,terminal_id,start_sequence,issued_at,expires_at,digest,session_digest,terms) VALUES (?,?,?,?,?,?,?,?,?,?::text::jsonb) RETURNING version')
        .bind(catalog.version, ...scope, catalog.start_sequence, catalog.issued_at, catalog.expires_at, digest, session.digest, encoded).run();
    }
  }
  if (!catalog) throw new OfflineTerminalError('El catálogo no está disponible.', 409, 'CATALOG_UNAVAILABLE');
  await db.prepare('UPDATE pos_offline_terminals SET last_seen=? WHERE business_id=? AND shift_id=? AND terminal_id=?').bind(stamp, ...scope).run();
  const latestProducts = new Map<string, { stock: number; category: string }>(JSON.parse(state?.products || '[]')
    .filter((p: any) => !p.archivedAt && !p.serialized && p.usage !== 'repair').map((p: any) => [String(p.id), { stock: Number(p.stock || 0), category: String(p.category || '') }]));
  const products = Object.values(catalog.terms.products).filter(product => latestProducts.has(String(product.id)) &&
    (!catalog.terms.policy.blockBelowCost || (product.cost != null && product.price >= product.cost)))
    .map(({ cost: _cost, ...product }) => ({ ...product, ...latestProducts.get(String(product.id)) }));
  return {
    shiftId, terminalId: terminal.terminal_id, catalogVersion: catalog.version, firstSequence: catalog.start_sequence,
    lastSyncedSequence: acceptedSequence, state: 'authorized', issuedAt: catalog.issued_at, expiresAt: catalog.expires_at,
    products, policy: catalog.terms.policy, canDiscount: catalog.terms.policy.canDiscount,
  };
}

function safeInteger(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= maxSequence ? value : null;
}

function submittedSale(entry: any) {
  const sale = entry.sale || {};
  return {
    catalogVersion: String(entry.catalogVersion || '').slice(0, 36),
    occurredAt: String(entry.occurredAt || sale.createdAt || '').slice(0, 40),
    total: safeInteger(sale.total), cashTendered: safeInteger(sale.cashTendered),
    payment: String(sale.payment || '').slice(0, 24),
    paymentBreakdown: Object.fromEntries(['Efectivo', 'Tarjeta', 'Transferencia'].map(method => [method, safeInteger(sale.paymentBreakdown?.[method])])),
    items: Array.isArray(sale.items) ? sale.items.slice(0, 200).map((item: any) => ({
      id: String(item?.id ?? '').slice(0, 120), name: String(item?.name || '').slice(0, 160),
      quantity: safeInteger(item?.qty), price: safeInteger(item?.price), originalPrice: safeInteger(item?.originalPrice), discount: safeInteger(item?.discount),
    })) : [],
  };
}

function requestDigest(entry: any) { return hash(JSON.stringify(submittedSale(entry))); }

export async function lockOfflineSale(db: Database, actor: Actor, shift: Turn, entry: any, clientId: string, sessionDigest: string) {
  const terminal = await authenticatedTerminal(db, actor, shift.id, entry, true);
  const sequence = saleSequence(entry.sequence);
  if (!sequence) throw new OfflineTerminalError('La venta no incluye una secuencia válida.', 400, 'SEQUENCE_REQUIRED');
  const scope = [actor.businessId, shift.id, terminal.terminal_id] as const;
  const existing = await db.prepare('SELECT client_id,digest,outcome FROM pos_offline_sale_sequences WHERE business_id=? AND shift_id=? AND terminal_id=? AND sequence_no=?')
    .bind(...scope, sequence).first<{ client_id: string; digest: string; outcome: string }>();
  if (existing) {
    if (existing.client_id !== clientId || existing.digest !== requestDigest(entry)) {
      throw new OfflineTerminalError('La secuencia ya corresponde a otra operación.', 409, 'SEQUENCE_CONFLICT');
    }
    return { terms: null, repeated: true, rejected: existing.outcome === 'rejected' } as const;
  }
  if (!canReconcile(shift) || terminal.drained_at) {
    throw new OfflineTerminalError('El turno original ya fue conciliado. Conserva la operación para revisión.', 409, 'SHIFT_NOT_ADMITTING');
  }
  if (sequence !== Number(terminal.accepted_sequence) + 1) {
    throw new OfflineTerminalError('Primero sincroniza o resuelve la venta anterior de esta terminal.', 409, 'SEQUENCE_GAP');
  }
  const pending = await db.prepare('SELECT client_id,digest FROM pos_offline_sale_conflicts WHERE business_id=? AND shift_id=? AND terminal_id=? AND sequence_no=? AND resolved_at IS NULL')
    .bind(...scope, sequence).first<{ client_id: string; digest: string }>();
  if (pending && (pending.client_id !== clientId || pending.digest !== requestDigest(entry))) {
    throw new OfflineTerminalError('La secuencia ya está reservada para otra operación en revisión.', 409, 'SEQUENCE_CONFLICT');
  }
  const catalog = await db.prepare('SELECT version,issued_at,expires_at,terms,session_digest FROM pos_offline_catalogs WHERE business_id=? AND shift_id=? AND terminal_id=? AND start_sequence<=? ORDER BY start_sequence DESC,id DESC LIMIT 1')
    .bind(...scope, sequence).first<Catalog>();
  if (!catalog || catalog.version !== entry.catalogVersion) {
    throw new OfflineTerminalError('La versión comercial no está autorizada para esta secuencia.', 409, 'CATALOG_CONFLICT');
  }
  if (catalog.session_digest !== sessionDigest) {
    throw new OfflineTerminalError('La sesión que autorizó esta venta ya no está vigente. La operación requiere revisión.', 409, 'OFFLINE_SESSION_REVOKED');
  }
  const occurredAt = Date.parse(entry.occurredAt || entry.sale?.createdAt);
  if (!Number.isFinite(occurredAt) || occurredAt !== Date.parse(entry.sale?.createdAt) || occurredAt < Date.parse(catalog.issued_at) - 60_000 ||
    occurredAt < Date.parse(shift.opened_at) || occurredAt > Date.parse(catalog.expires_at) ||
    occurredAt > Date.now() + 60_000) {
    throw new OfflineTerminalError('La fecha queda fuera de la autorización original de esta terminal.', 409, 'SALE_TIME_CONFLICT');
  }
  return { terms: catalog.terms, repeated: false, rejected: false } as const;
}

export async function recordOfflineSale(db: Database, actor: Actor, entry: any, clientId: string) {
  const credential = terminalCredential(entry);
  const sequence = saleSequence(entry.sequence);
  const scope = [actor.businessId, Number(entry.shiftId), credential.id] as const;
  await db.prepare("INSERT INTO pos_offline_sale_sequences(business_id,shift_id,terminal_id,sequence_no,client_id,digest,outcome) VALUES (?,?,?,?,?,?,'applied') RETURNING sequence_no")
    .bind(...scope, sequence, clientId, requestDigest(entry)).run();
  await db.prepare('UPDATE pos_offline_terminals SET accepted_sequence=?,last_seen=? WHERE business_id=? AND shift_id=? AND terminal_id=?')
    .bind(sequence, time(), ...scope).run();
  await db.prepare("UPDATE pos_offline_sale_conflicts SET resolved_at=?,resolved_by=?,resolution_reason='Sincronizada en un reintento validado' WHERE business_id=? AND client_id=? AND resolved_at IS NULL")
    .bind(time(), actor.id, actor.businessId, clientId).run();
}

export async function registerOfflineConflict(actor: Actor, entry: any, clientId: string, reason: string) {
  const sequence = saleSequence(entry?.sequence);
  if (!sequence || !clientId || clientId.length > 120 || entry?.offline !== true || Number(entry.sale?.actorUserId) !== Number(actor.id)) return false;
  try {
    return await env.DB.transaction(async db => {
      const shift = await lockOfflineTurn(db, actor.businessId, Number(entry.shiftId));
      const terminal = await authenticatedTerminal(db, actor, shift.id, entry, true);
      if (terminal.drained_at || !canReconcile(shift) || sequence !== Number(terminal.accepted_sequence) + 1) return false;
      return persistOfflineConflict(db, actor, shift, terminal, entry, clientId, reason);
    });
  } catch (error) {
    if (error instanceof OfflineTerminalError) return false;
    throw error;
  }
}

async function persistOfflineConflict(db: Database, actor: Actor, shift: Turn, terminal: Terminal, entry: any, clientId: string, reason: string) {
  const sequence = saleSequence(entry.sequence), digest = requestDigest(entry);
  const scope = [actor.businessId, shift.id, terminal.terminal_id] as const;
  const result = await db.prepare('INSERT INTO pos_offline_sale_conflicts(business_id,shift_id,terminal_id,sequence_no,client_id,user_id,digest,reason,submitted_at,payload) VALUES (?,?,?,?,?,?,?,?,?,?::text::jsonb) ON CONFLICT DO NOTHING RETURNING client_id')
    .bind(...scope, sequence, clientId, actor.id, digest, reason.slice(0, 240), time(), JSON.stringify(submittedSale(entry))).run();
  if (result.meta.changes) return true;
  const previous = await db.prepare('SELECT 1 FROM pos_offline_sale_conflicts WHERE business_id=? AND shift_id=? AND terminal_id=? AND sequence_no=? AND client_id=? AND digest=? AND resolved_at IS NULL')
    .bind(...scope, sequence, clientId, digest).first();
  return Boolean(previous);
}

export async function reviewOfflineTerminalSale(db: Database, actor: Actor, entry: any) {
  const clientId = typeof entry?.clientId === 'string' ? entry.clientId.trim() : '';
  const sequence = saleSequence(entry?.sequence);
  if (!clientId || clientId.length > 120 || !sequence || entry?.offline !== true ||
    Number(entry.sale?.actorUserId) !== Number(actor.id) || !uuid.test(String(entry.catalogVersion || ''))) {
    throw new OfflineTerminalError('No se pudo comprobar la identificación original de la operación.', 400, 'INVALID_REVIEW_REQUEST');
  }
  const shift = await lockOfflineTurn(db, actor.businessId, Number(entry.shiftId));
  const terminal = await authenticatedTerminal(db, actor, shift.id, entry, true);
  const scope = [actor.businessId, shift.id, terminal.terminal_id] as const;
  const previous = await db.prepare('SELECT client_id,digest,outcome FROM pos_offline_sale_sequences WHERE business_id=? AND shift_id=? AND terminal_id=? AND sequence_no=?')
    .bind(...scope, sequence).first<{ client_id: string; digest: string; outcome: 'applied' | 'rejected' }>();
  if (previous) {
    if (previous.client_id === clientId && previous.digest === requestDigest(entry)) return { outcome: previous.outcome, clientId };
    throw new OfflineTerminalError('La secuencia ya corresponde a otra operación.', 409, 'SEQUENCE_CONFLICT');
  }
  const catalog = await db.prepare('SELECT 1 FROM pos_offline_catalogs WHERE business_id=? AND shift_id=? AND terminal_id=? AND version=? AND start_sequence<=?')
    .bind(...scope, entry.catalogVersion, sequence).first();
  if (!catalog) throw new OfflineTerminalError('No se encontró la autorización original de la terminal.', 409, 'CATALOG_CONFLICT');
  if (!canReconcile(shift) || terminal.drained_at) throw new OfflineTerminalError('El turno original ya se concilió. Conserva el expediente local.', 409, 'SHIFT_NOT_ADMITTING');
  if (sequence !== Number(terminal.accepted_sequence) + 1) {
    throw new OfflineTerminalError('Resuelve primero la operación anterior de esta terminal.', 409, 'SEQUENCE_GAP');
  }
  const registered = await persistOfflineConflict(db, actor, shift, terminal, entry, clientId, 'La operación requiere revisión por pérdida de la autorización de venta en la sesión.');
  if (!registered) throw new OfflineTerminalError('La secuencia ya corresponde a otro expediente.', 409, 'SEQUENCE_CONFLICT');
  return { outcome: 'review', clientId };
}

export async function offlineTerminalStatus(db: Database, actor: Actor, data: any, drain: boolean) {
  const shift = await lockOfflineTurn(db, actor.businessId, Number(data.shiftId));
  const terminal = await authenticatedTerminal(db, actor, shift.id, data, true);
  const lastSyncedSequence = Number(terminal.accepted_sequence);
  const scope = [actor.businessId, shift.id, terminal.terminal_id] as const;
  const stamp = time();
  if (drain) {
    if (!shift.reconciliation_started_at || data.lastSequence !== lastSyncedSequence) {
      throw new OfflineTerminalError('La secuencia local de ventas todavía no está conciliada.', 409, 'TERMINAL_NOT_DRAINED');
    }
    if (terminal.drained_at) return { state: 'reconciled', reconciled: true, shiftId: Number(shift.id), terminalId: terminal.terminal_id, lastSyncedSequence };
    if (!canReconcile(shift) || await pendingOfflineReview(db, actor.businessId, shift.id, terminal.terminal_id)) {
      throw new OfflineTerminalError('Resuelve primero las operaciones pendientes de esta terminal.', 409, 'OFFLINE_REVIEW_PENDING');
    }
    await db.prepare('UPDATE pos_offline_terminals SET drained_at=?,last_seen=? WHERE business_id=? AND shift_id=? AND terminal_id=?')
      .bind(stamp, stamp, ...scope).run();
  } else if (canReconcile(shift) && Date.parse(stamp) - Date.parse(terminal.last_seen) >= 30_000) {
    await db.prepare('UPDATE pos_offline_terminals SET last_seen=? WHERE business_id=? AND shift_id=? AND terminal_id=?')
      .bind(stamp, ...scope).run();
  }
  return {
    shiftId: Number(shift.id), terminalId: terminal.terminal_id, lastSyncedSequence, reconciled: drain || Boolean(terminal.drained_at),
    state: !canReconcile(shift) ? 'closed' : drain || terminal.drained_at ? 'reconciled' : shift.parked_at ? 'parked' : shift.reconciliation_started_at ? 'reconciling' : 'authorized',
    reconciliationStartedAt: shift.reconciliation_started_at || null,
  };
}

async function pendingOfflineReview(db: Database, businessId: number, shiftId: number | string, terminalId?: string) {
  const scope = terminalId == null ? [businessId, shiftId] : [businessId, shiftId, terminalId];
  return Boolean(await db.prepare('SELECT 1 FROM pos_offline_sale_conflicts WHERE business_id=? AND shift_id=? AND resolved_at IS NULL' + (terminalId == null ? '' : ' AND terminal_id=?') + ' LIMIT 1')
    .bind(...scope).first());
}

export async function cashReconciliationStatus(db: Database, actor: Actor, shift: Turn) {
  const terminals = await db.prepare('SELECT terminal_id,label,last_seen,drained_at FROM pos_offline_terminals WHERE business_id=? AND shift_id=? ORDER BY label,terminal_id')
    .bind(actor.businessId, shift.id).all<Pick<Terminal, 'terminal_id' | 'label' | 'last_seen' | 'drained_at'>>();
  const conflicts = actor.role === 'owner' ? await db.prepare(
    'SELECT c.client_id,c.reason,c.submitted_at,c.payload,t.label,u.name AS worker FROM pos_offline_sale_conflicts c JOIN pos_offline_terminals t ON t.business_id=c.business_id AND t.shift_id=c.shift_id AND t.terminal_id=c.terminal_id LEFT JOIN pos_users u ON u.business_id=c.business_id AND u.id=c.user_id WHERE c.business_id=? AND c.shift_id=? AND c.resolved_at IS NULL ORDER BY c.submitted_at,c.client_id LIMIT 100'
  ).bind(actor.businessId, shift.id).all<{ client_id: string; reason: string; submitted_at: string; payload: ReturnType<typeof submittedSale>; label: string; worker: string | null }>() : null;
  return {
    shiftId: Number(shift.id), startedAt: shift.reconciliation_started_at || null, parkedAt: shift.parked_at || null,
    pendingReview: Boolean(conflicts?.results.length) || (conflicts == null && await pendingOfflineReview(db, actor.businessId, shift.id)),
    terminals: terminals.results.map(row => ({ id: row.terminal_id, label: row.label, lastSeen: row.last_seen, reconciled: Boolean(row.drained_at) })),
    ...(conflicts ? { conflicts: conflicts.results.map(row => ({ clientId: row.client_id, reason: row.reason, submittedAt: row.submitted_at, terminal: row.label, worker: row.worker, sale: row.payload })) } : {}),
  };
}

export async function startCashReconciliation(db: Database, actor: Actor, shift: Turn) {
  const scope = [actor.businessId, shift.id] as const;
  const status = await cashReconciliationStatus(db, actor, shift);
  if (!status.terminals.length || shift.reconciliation_started_at) return status;
  const startedAt = time();
  await db.prepare('UPDATE pos_cash_shifts SET reconciliation_started_at=? WHERE business_id=? AND id=?').bind(startedAt, ...scope).run();
  return { ...status, startedAt };
}

export async function parkOfflineShift(db: Database, actor: Actor, shift: Turn, reason: string, confirmed: boolean) {
  if (actor.role !== 'owner') throw new OfflineTerminalError('Solo el propietario puede resguardar el turno.', 403, 'OWNER_REQUIRED');
  if (reason.trim().length < 10 || reason.length > 240 || !confirmed) {
    throw new OfflineTerminalError('Confirma el resguardo y escribe un motivo descriptivo.', 400, 'REASON_REQUIRED');
  }
  if (shift.status === 'parked') return;
  if (shift.status !== 'open' || !shift.reconciliation_started_at) throw new OfflineTerminalError('Solo puede resguardarse un turno en conciliación.', 409, 'SHIFT_NOT_RECONCILING');
  const stamp = time();
  await db.prepare("UPDATE pos_cash_shifts SET status='parked',parked_at=?,parked_by=?,park_reason=? WHERE business_id=? AND id=?")
    .bind(stamp, actor.id, reason.trim(), actor.businessId, shift.id).run();
  await db.prepare("INSERT INTO pos_admin_activity(business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,'park-offline-shift',?)")
    .bind(actor.businessId, actor.id, shift.id, stamp).run();
}

export async function rejectOfflineConflict(db: Database, actor: Actor, shift: Turn, data: any) {
  if (actor.role !== 'owner') throw new OfflineTerminalError('Solo el propietario puede resolver el conflicto.', 403, 'OWNER_REQUIRED');
  const reason = typeof data.reason === 'string' ? data.reason.trim() : '';
  if (reason.length < 10 || reason.length > 240 || data.confirm !== true) {
    throw new OfflineTerminalError('Confirma la resolución y escribe un motivo descriptivo.', 400, 'REASON_REQUIRED');
  }
  if (!canReconcile(shift)) throw new OfflineTerminalError('El turno original ya está cerrado.', 409, 'SHIFT_CLOSED');
  const row = await db.prepare('SELECT terminal_id,sequence_no,digest,resolved_at,resolution_reason FROM pos_offline_sale_conflicts WHERE business_id=? AND shift_id=? AND client_id=?')
    .bind(actor.businessId, shift.id, String(data.clientId || '').slice(0, 120)).first<{ terminal_id: string; sequence_no: number; digest: string; resolved_at: string | null; resolution_reason: string | null }>();
  if (!row) throw new OfflineTerminalError('No se encontró la venta pendiente.', 404, 'REVIEW_NOT_FOUND');
  if (row.resolved_at) {
    if (row.resolution_reason === reason) return;
    throw new OfflineTerminalError('La venta ya tiene una resolución registrada.', 409, 'REVIEW_ALREADY_RESOLVED');
  }
  const terminal = await db.prepare('SELECT accepted_sequence,drained_at FROM pos_offline_terminals WHERE business_id=? AND shift_id=? AND terminal_id=? FOR UPDATE')
    .bind(actor.businessId, shift.id, row.terminal_id).first<Pick<Terminal, 'accepted_sequence' | 'drained_at'>>();
  const applied = await db.prepare('SELECT client_id FROM pos_synced_sales WHERE business_id=? AND client_id=?').bind(actor.businessId, data.clientId).first();
  const sequence = Number(row.sequence_no);
  if (!terminal || terminal.drained_at || sequence !== Number(terminal.accepted_sequence) + 1 || applied) {
    throw new OfflineTerminalError('La operación cambió de estado. Actualiza la conciliación.', 409, 'REVIEW_CHANGED');
  }
  const stamp = time();
  await db.prepare("INSERT INTO pos_offline_sale_sequences(business_id,shift_id,terminal_id,sequence_no,client_id,digest,outcome) VALUES (?,?,?,?,?,?,'rejected') RETURNING sequence_no")
    .bind(actor.businessId, shift.id, row.terminal_id, sequence, data.clientId, row.digest).run();
  await db.prepare('UPDATE pos_offline_terminals SET accepted_sequence=? WHERE business_id=? AND shift_id=? AND terminal_id=?')
    .bind(sequence, actor.businessId, shift.id, row.terminal_id).run();
  await db.prepare('UPDATE pos_offline_sale_conflicts SET resolved_at=?,resolved_by=?,resolution_reason=? WHERE business_id=? AND client_id=?')
    .bind(stamp, actor.id, reason, actor.businessId, data.clientId).run();
  await db.prepare("INSERT INTO pos_admin_activity(business_id,actor_id,target_id,action,created_at) VALUES (?,?,?,'reject-offline-sale',?)")
    .bind(actor.businessId, actor.id, shift.id, stamp).run();
}
