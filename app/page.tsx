'use client';
import { allowsOperation, editablePermissions, dependentPermissions, missingPermissionParent, accessVersion, type OperationPermission } from './operation-permissions';
import './permissions.css';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BarChart3, Bell, Box, CheckCircle2, ChevronRight, CircleDollarSign, CloudUpload, CreditCard, DatabaseBackup, Download, LockKeyhole, Menu, Minus, PackagePlus, Plus, ReceiptText, Search, Settings, ShieldCheck, ShoppingBag, Smartphone, TrendingUp, Undo2, Upload, UserRound, UsersRound, WifiOff, Wrench, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from "@/components/ui/switch";
import { InventoryControl } from './InventoryControl';
import { categoryDirectory, type CategoryDirectory } from './category-preferences';
import { PointOfSale } from './PointOfSale';
import { ReportsDashboard } from './ReportsDashboard';
import { CashManagement } from './CashManagement';
import { SalesHistory } from './SalesHistory';
import { NotificationBell, NotificationsCenter, NotificationSettings, type NotificationCounts, type PosNotification } from './NotificationsCenter';
import { TechSidebar } from "./TechSidebar";
import "./tech-sidebar.css";
import { PwaInstallButton } from './PwaInstall';
import { forgetConfirmedSale, pendingSalesFor, retainPendingSale, saleQueueKey, tracksSaleQueue, type PendingSale as OfflineSale, type PendingSaleLine } from './offline-sales';
import { freezeTerminal, grantAvailable, installTerminalGrant, offlineStoreEvent, queueTerminalSale, readOfflineTerminal, resolveTerminalSale, terminalIdentity, terminalProducts, withTerminalLock, type TerminalGrant } from './offline-terminal-store';
import { serviceDay } from './service-time';
import './offline-terminal.css';
import { demoDocumentEmail, demoDocumentPhone, isTechDemoDocument, showTechDemoContactNotice, useTechDemoPrivacy } from './demo-privacy';
import { TECH_DEMO_CONTACT_NOTICE, TECH_DEMO_STAMP } from './demo-catalog';
import { maySeeCost, publicFinancialFields } from './financial-visibility';
import { ServiceOrders } from './ServiceOrders';
import { EmployeePayroll } from './EmployeePayroll';
import { ReturnsAdjustments } from './ReturnsAdjustments';
import { DEFAULT_RECEIPT_SETTINGS, receiptSettings as normalizeReceiptSettings, type ReceiptSettings } from './receipt-settings';

type Product = { id: number; name: string; sku: string; barcode?: string; price: number; cost?: number; valuationRef?: string; stock: number; min: number; category: string; image?: string; archivedAt?: string; usage?: "both" | "sale" | "repair" };
type SaleSyncReply = { error?: string; code?: string; rejected?: { clientId: string }; reviewPending?: boolean; businessState?: { synced: { clientId: string }[]; sales: { clientId: string }[]; products: Product[]; updatedAt?: string }; syncedSales?: { clientId: string }[]; cashShift?: unknown };
type Permission = OperationPermission | typeof accessVersion | 'Aplicar descuentos en ventas' | 'Punto de venta' | 'Inventario' | 'Recibir mercancía' | 'Ajustar existencias' | 'Archivar productos' | 'Consultar movimientos de inventario' | 'Importar inventario' | 'Exportar inventario' | 'Editar costos y precios' | 'Editar productos' | 'Gestionar repuestos de inventario' | 'Caja y movimientos' | 'Ventas' | 'Anular ventas' | 'Órdenes de servicio' | 'Devoluciones y ajustes' | 'Registrar devoluciones' | 'Reportes' | 'Exportar reportes' | 'Ver costos y márgenes' | 'Ver indicadores financieros';
type Repair = { id: string; customer: string; phone: string; device: string; problem: string; tech: string; status: 'Recibido' | 'Diagnóstico' | 'En reparación' | 'Listo'; total: number; deposit: number };

const currency = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const localDateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const initialProducts: Product[] = [];
const initialRepairs: Repair[] = [];
const categoryNames = (_products: Product[], saved: string[] = []) => Array.from(new Set(saved.map(value => String(value || '').trim()).filter(value => value && value !== 'Sin categoría'))).sort((a, b) => a.localeCompare(b, 'es'));
const OFFLINE_SNAPSHOT = 'cellhouse-offline-snapshot-v2';
const OFFLINE_SALES = 'cellhouse-offline-sales-v2';
const PENDING_LOGOUT = 'cellhouse-offline-logout-v2';
const connectionRequest = (path: string, options: RequestInit = {}) => fetch(path,{...options, cache:'no-store', signal:AbortSignal.timeout(7000)});
const sendLogout = () => connectionRequest('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'logout'})});
const sendTerminalAction = (action: string, details: Record<string, unknown>) => connectionRequest('/api/auth', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...details }),
});
const sendSales = (sales: OfflineSale[]) => connectionRequest('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'sync-sales',sales})});

function purgeLegacyStorage() {
  try {
    const keys = Object.keys(window.localStorage);
    for (const key of keys.filter(key=>key.startsWith('cellhouse-offline-sales-v1:'))) {
      const suffix=key.slice('cellhouse-offline-sales-v1:'.length);
      const snapshot=localValue<any>('cellhouse-offline-snapshot-v1:'+suffix,null);
      let previous: unknown;
      try { previous=JSON.parse(window.localStorage.getItem(key) || 'null'); } catch { continue; }
      if (!Array.isArray(previous) || previous.some(entry=>typeof entry?.clientId!=='string')) continue;
      const entries=publicFinancialFields(previous,false,false);
      if (entries.length) {
        const base=OFFLINE_SALES+':'+suffix;
        const target=snapshot?.account?.id ? base+':'+(snapshot.account.businessId || 1)+':'+snapshot.account.id : base+':sin-usuario';
        const latest=localValue<OfflineSale[]>(target,[]);
        const merged=new Map([...latest,...entries].map(entry=>[entry.clientId,entry]));
        window.localStorage.setItem(target,JSON.stringify([...merged.values()]));
      }
      window.localStorage.removeItem(key);
    }
    for (const key of keys.filter(key=>key.startsWith('cellhouse-offline-snapshot-v1:') || key.startsWith('cellhouse-service-orders-v2:') || key === 'cellhouse-service-orders-v1')) window.localStorage.removeItem(key);
  } catch { /* Se vuelve a intentar al abrir la aplicación. */ }
}
const scopedStorageKey = (key: string) => {
  if (typeof window === 'undefined') return `${key}:default`;
  const code = new URLSearchParams(window.location.search).get('business')?.trim().toUpperCase() || 'default';
  return `${key}:${code}`;
};
const businessStateSignature = (products: Product[], sales: any[], categories: string[], receiptSettings: ReceiptSettings) => JSON.stringify({ products:products.map(({valuationRef,...product})=>product), sales, categories, receiptSettings });

function localValue<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try { return JSON.parse(window.localStorage.getItem(key) || '') as T; } catch { return fallback; }
}

function saveLocal(key: string, value: unknown) {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* El navegador puede bloquear el almacenamiento privado. */ }
}

function mergePendingSales(products: Product[], sales: any[], pending: OfflineSale[]) {
  let mergedProducts = products;
  const mergedSales = [...sales];
  for (const entry of pending) {
    if (!entry.offline || mergedSales.some(sale => sale.clientId === entry.clientId)) continue;
    const quantities = new Map((entry.sale.items || []).map(item => [String(item.id), Number(item.qty) || 0]));
    mergedProducts = mergedProducts.map(product => quantities.has(String(product.id)) ? { ...product, stock: Math.max(0, product.stock - Number(quantities.get(String(product.id)) || 0)) } : product);
    mergedSales.unshift(entry.sale);
  }
  return { products: mergedProducts, sales: mergedSales };
}

export default function Home() {
  const [isDemo, setIsDemo] = useState(false);
  const [account, setAccount] = useState<any>(null);
  useTechDemoPrivacy(account?.demo ?? isDemo);
  const [authReady, setAuthReady] = useState(false);
  const [section, setSection] = useState('Punto de venta');
  const [openProductOnEntry, setOpenProductOnEntry] = useState(false);
  const [products, setProducts] = useState(initialProducts);
  const [categories, setCategories] = useState<string[]>([]);
  const [categoryPrefs,setCategoryPrefs]=useState<CategoryDirectory>({showQuick:true,categories:[]});
  const [receiptSettings, setReceiptSettings] = useState<ReceiptSettings>(DEFAULT_RECEIPT_SETTINGS);
  const [repairs, setRepairs] = useState(initialRepairs);
  const [cart, setCart] = useState<Record<number, number>>({});
  const [cartPrices, setCartPrices] = useState<Record<number, number>>({});
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');
  const [accessError, setAccessError] = useState('');
  const [cash, setCash] = useState(0);
  const [cashShift, setCashShift] = useState<any>(null);
  const [salesHistory, setSalesHistory] = useState<any[]>([]);
  const [activeRole, setActiveRole] = useState<'owner' | 'worker'>('owner');
  const [workers, setWorkers] = useState<any[]>([]);
  const [notificationCounts, setNotificationCounts] = useState<NotificationCounts>({unread:0,critical:0,warning:0});
  const [notificationSource,setNotificationSource] = useState<PosNotification|null>(null);
  const [notificationPreferencesOpen,setNotificationPreferencesOpen] = useState(false);
  const [businessReady, setBusinessReady] = useState(false);
  const [showRepair, setShowRepair] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed,setSidebarCollapsed] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const sidebarKey = account ? `ditapos-tech-sidebar:${account.businessId || 1}:${account.id}` : '';
  useEffect(()=>{setSidebarCollapsed(sidebarKey && localValue(sidebarKey,false) ? true : false);},[sidebarKey]);
  const closeMobileNav = () => {
    setMobileNavOpen(false);
    requestAnimationFrame(()=>menuTrigger.current?.focus());
  };
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [pendingSales, setPendingSales] = useState<OfflineSale[]>([]);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'running' | 'error'>('idle');
  const [offlineTerminal, setOfflineTerminal] = useState<Awaited<ReturnType<typeof readOfflineTerminal>>>(null);
  const [preparingTerminal, setPreparingTerminal] = useState(false);
  const [syncRetry, setSyncRetry] = useState(0);
  const terminalRequest = useRef(false);
  const checkoutSending = useRef(false);
  const activeQueue = useRef('');
  activeQueue.current = account ? saleQueueKey(account) : '';
  const syncingSales = useRef(false);
  const savingBusiness = useRef(false);
  const [settingsStatus,setSettingsStatus]=useState('');
  const saveQueued = useRef(false);
  const lastSavedState = useRef('');
  const [saveCycle, setSaveCycle] = useState(0);
  const serverUpdatedAt = useRef('');
  const workspaceVersion = useRef('');
  const lastValuationRefresh = useRef(Date.now());
  const [repairForm, setRepairForm] = useState({ customer: '', phone: '', device: '', problem: '', deposit: '' });
  const nav = [{ label: 'Punto de venta', icon: <ShoppingBag /> }, { label: 'Caja y movimientos', icon: <ReceiptText /> }, { label: 'Ventas', icon: <ReceiptText /> }, { label: 'Inventario', icon: <Box /> }, { label: 'Órdenes de servicio', icon: <Wrench /> }, { label: 'Devoluciones y ajustes', icon: <Undo2 /> }, ...(activeRole === 'owner' ? [{ label: 'Pago de técnicos', icon: <CircleDollarSign /> }] : []), { label: 'Reportes', icon: <BarChart3 /> }, ...(activeRole === 'owner' ? [{ label: 'Notificaciones', icon: <Bell /> }] : [])];
  const workerPermissions: Permission[] = ['Punto de venta', 'Inventario', 'Caja y movimientos'];
  const currentWorkerPermissions: Permission[] = account?.permissions || workers[0]?.permissions || workerPermissions;
  const onlineSession = online && !account?.offlineOnly;
  const availableNav = activeRole === 'owner' ? nav : nav.filter((item) =>
    currentWorkerPermissions.includes(item.label as Permission)
    || (item.label === 'Devoluciones y ajustes' && currentWorkerPermissions.includes('Registrar devoluciones'))
  );
  const visibleNav = onlineSession ? availableNav : availableNav.filter(item=>item.label==='Punto de venta');
  const selectSection = (label: string) => { setNotificationSource(null); setNotificationPreferencesOpen(false); setOpenProductOnEntry(false); setSection(label); setMobileNavOpen(false); };
  useEffect(() => {
    let live = true;
    let checking = false;
    const connected = async () => {
      if (!navigator.onLine || checking) return;
      checking = true;
      try {
        const response = await connectionRequest('/api/healthz');
        if (live) setOnline(response.ok && navigator.onLine);
      } catch { if (live) setOnline(false); }
      finally { checking = false; }
    };
    const disconnected = () => setOnline(false);
    window.addEventListener('online', connected);
    window.addEventListener('offline', disconnected);
    const probe = window.setInterval(() => { if (!online && document.visibilityState==='visible') void connected(); },8000);
    const onVisible = () => { if (!online && document.visibilityState==='visible') void connected(); };
    document.addEventListener('visibilitychange',onVisible);
    return () => { live=false; window.clearInterval(probe); window.removeEventListener('online', connected); window.removeEventListener('offline', disconnected); document.removeEventListener('visibilitychange',onVisible); };
  }, [online]);
  useEffect(() => {
    purgeLegacyStorage();
    const cached = localValue<any>(scopedStorageKey(OFFLINE_SNAPSHOT), null);
    const params = new URLSearchParams(window.location.search);
    const demoRequested = params.get('demo') === '1';
    setIsDemo(demoRequested);
    const requestedBusinessCode = params.get('business')?.trim() || '';
    let mayResume = true;
    const openSession: Promise<Response | undefined> = demoRequested
      ? connectionRequest('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'demo-login' }) })
      : Promise.resolve(undefined);
    const preflight = localValue(PENDING_LOGOUT,false) && !demoRequested ? sendLogout().then(response=>{
      if (!response.ok) throw new Error('Sesión pendiente de cerrar');
      saveLocal(PENDING_LOGOUT,false);
    }) : Promise.resolve();
    preflight.then(()=>openSession).then(response => {
      if (response && !response.ok) throw new Error('No fue posible abrir la demostración');
      return connectionRequest(`/api/auth${requestedBusinessCode ? `?business=${encodeURIComponent(requestedBusinessCode)}` : ''}`);
    }).then(async response => {
      mayResume=response.status>=500;
      if (!response.ok) throw new Error('Sin conexión');
      return response.json() as Promise<{accessStatus?:string;user:any;workers?:any[];notificationCounts?:NotificationCounts;cashShift?:any;businessState?:any;workspaceVersion?:string}>;
    }).then(data => {
      if (!data.user && data.accessStatus === 'suspended') setAccessError('Tu acceso está suspendido. Actualiza tu método de pago o comunícate con DitaEssence para reactivarlo.');
      else if (data.user) setAccessError('');
      if (!data.user) saveLocal(scopedStorageKey(OFFLINE_SNAPSHOT),null);
      setOnline(true);
      setAccount(data.user);
      setWorkers(data.workers || []);
      setNotificationCounts(data.notificationCounts || {unread:0,critical:0,warning:0});
      setCashShift(data.cashShift || null);
      workspaceVersion.current = data.workspaceVersion || '';
      if (data.businessState) {
        serverUpdatedAt.current = data.businessState.updatedAt || '';
        const loadedProducts = data.businessState.products || [];
        const pending = data.user ? pendingSalesFor(saleQueueKey(data.user)) : [];
        if (demoRequested && data.user?.demo) {
          pending.forEach(entry=>forgetConfirmedSale(saleQueueKey(data.user),entry.clientId));
          pending.length=0;
        }
        setPendingSales(pending);
        setProducts(loadedProducts);
        setSalesHistory(data.businessState.sales || []);
        setCategoryPrefs(categoryDirectory(data.businessState.categoryPreferences,[]));
        setCategories(categoryNames(loadedProducts, data.businessState.categories || []));
        setReceiptSettings(normalizeReceiptSettings(data.businessState.receiptSettings));
        lastSavedState.current = businessStateSignature(loadedProducts, data.businessState.sales || [], categoryNames(loadedProducts, data.businessState.categories || []), normalizeReceiptSettings(data.businessState.receiptSettings));
      } else { setProducts([]); setSalesHistory([]); setCategories([]); setReceiptSettings(DEFAULT_RECEIPT_SETTINGS); }
      if (data.user?.role === 'worker') setActiveRole('worker');
      setBusinessReady(Boolean(data.user));
      setAuthReady(true);
    }).catch(() => {
      if (mayResume && (!demoRequested || cached?.account?.demo) && !localValue(PENDING_LOGOUT,false) && cached?.account && Date.now() < Number(cached.validUntil)) {
        const pending=pendingSalesFor(saleQueueKey(cached.account));
        setPendingSales(pending);
        const merged = mergePendingSales(cached.products || [], [], pending);
        setAccount(cached.account);
        setWorkers(cached.workers || []);
        setNotificationCounts({unread:0,critical:0,warning:0});
        setCashShift(cached.cashShift || null);
        setProducts(merged.products);
        setSalesHistory(merged.sales);
        setCategoryPrefs(categoryDirectory(cached.categoryPrefs,[]));
        setCategories(cached.categories || []);
        setReceiptSettings(normalizeReceiptSettings(cached.receiptSettings));
        lastSavedState.current = businessStateSignature(cached.products || [], cached.sales || [], cached.categories || [], normalizeReceiptSettings(cached.receiptSettings));
        setActiveRole(cached.account.role === 'worker' ? 'worker' : 'owner');
        setBusinessReady(true);
        setNotice('Puedes consultar el catálogo preparado y organizar el carrito. Conéctate para confirmar el cobro.');
      }
      setOnline(false);
      setAuthReady(true);
    });
  }, []);
  useEffect(() => {
    if (!businessReady || !account || !online || account.offlineOnly || pendingSales.length) return;
    if (account.role!=='owner' && !account.permissions?.includes('Punto de venta')) {
      saveLocal(scopedStorageKey(OFFLINE_SNAPSHOT),null);
      return;
    }
    const offlineProducts = products.map(({ valuationRef: _reference, ...product }) => ({ ...publicFinancialFields(product,false,false), image: '' }));
    const offlineAccount = { id:account.id, businessId:account.businessId, name:account.name, demo:account.demo, role:'worker', offlineOnly:true, permissions:['Punto de venta'] };
    const offlineShift = cashShift ? { id:cashShift.id, status:cashShift.status, opened_at:cashShift.opened_at, reconciliationStartedAt:cashShift.reconciliationStartedAt, parked_at:cashShift.parked_at } : null;
    saveLocal(scopedStorageKey(OFFLINE_SNAPSHOT), { account:offlineAccount, validUntil:Date.now()+12*60*60*1000, cashShift:offlineShift, products:offlineProducts, categories, categoryPrefs, receiptSettings });
  }, [account, businessReady, cashShift, categories, categoryPrefs, online, pendingSales.length, products, receiptSettings]);
  useEffect(() => {
    if (!businessReady || !account || !onlineSession || (pendingSales.length && syncStatus!=='error') || syncingSales.current) return;
    const snapshot = businessStateSignature(products, salesHistory, categories, receiptSettings);
    if (snapshot === lastSavedState.current) return;
    if (savingBusiness.current) { saveQueued.current = true; return; }
    const timer = window.setTimeout(() => {
      savingBusiness.current = true;
      if(section==='Configuración')setSettingsStatus('Guardando cambios…');
      fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save-business-state', products, categories, receiptSettings, baseUpdatedAt: serverUpdatedAt.current }) }).then(async response => {
        if (!response.ok) {
          const details = await response.json().catch(() => ({}));
          throw { message: details.error || 'No fue posible guardar los cambios del negocio.', conflict: response.status === 409 };
        }
        return response.json();
      }).then(data => {
        serverUpdatedAt.current = data.updatedAt || serverUpdatedAt.current;
        lastSavedState.current = snapshot;
        if(section==='Configuración')setSettingsStatus('Cambios guardados.');
        if (data.businessState?.products) {
          const references = new Map<number,string | undefined>(data.businessState.products.map((product:Product)=>[product.id,product.valuationRef]));
          setProducts(current=>current.map(product=>references.has(product.id) ? {...product,valuationRef:references.get(product.id)} : product));
        }
      }).catch(async (error: any) => {
        if(section==='Configuración')setSettingsStatus('No se guardaron los cambios.');
        if (error?.conflict) {
          try {
            const businessCode = new URLSearchParams(window.location.search).get('business')?.trim() || '';
            const response = await fetch(`/api/auth${businessCode ? `?business=${encodeURIComponent(businessCode)}` : ''}`, { cache: 'no-store' });
            const latest = await response.json();
            const state = latest.businessState;
            const serverProducts = state?.products || [];
            const serverIds = new Set(serverProducts.map((product: any) => String(product.id)));
            const allLocalProductsPersisted = products.every(product => serverIds.has(String(product.id)));
            if (state && allLocalProductsPersisted) {
              const serverCategories = categoryNames(serverProducts, state.categories || []);
              const serverSettings = normalizeReceiptSettings(state.receiptSettings);
              serverUpdatedAt.current = state.updatedAt || serverUpdatedAt.current;
              lastSavedState.current = businessStateSignature(serverProducts, state.sales || [], serverCategories, serverSettings);
              setProducts(serverProducts);
              setSalesHistory(state.sales || []);
              setCategories(serverCategories);
              setReceiptSettings(serverSettings);
              return;
            }
          } catch { /* Se muestra la indicación de seguridad a continuación. */ }
        }
        setNotice(error?.message || 'No fue posible guardar los cambios del negocio.');
      }).finally(() => { savingBusiness.current = false; if (saveQueued.current) { saveQueued.current = false; setSaveCycle(value => value + 1); } });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [products, salesHistory, categories, receiptSettings, businessReady, account, onlineSession, pendingSales.length, saveCycle, syncStatus]);
  useEffect(() => {
    if (!account) return;
    const key=saleQueueKey(account);
    const syncQueue = (event: StorageEvent) => {
      if (!event.key || tracksSaleQueue(event.key,key)) setPendingSales(pendingSalesFor(key));
    };
    window.addEventListener('storage',syncQueue);
    return () => window.removeEventListener('storage',syncQueue);
  }, [account]);
  const queueScope = account ? saleQueueKey(account) : '';
  useEffect(() => {
    setOfflineTerminal(null);
    if (!queueScope || account?.demo) return;
    let alive = true;
    const refresh = () => {
      void readOfflineTerminal(queueScope).then(value => { if (alive) setOfflineTerminal(value); }).catch(() => {});
    };
    const storage = (event: StorageEvent) => { if (event.key === offlineStoreEvent) refresh(); };
    refresh();
    window.addEventListener(offlineStoreEvent, refresh);
    window.addEventListener('storage', storage);
    return () => { alive = false; window.removeEventListener(offlineStoreEvent, refresh); window.removeEventListener('storage', storage); };
  }, [queueScope, account?.demo]);

  useEffect(() => {
    if (!businessReady || !queueScope || !onlineSession || (!pendingSales.length && !offlineTerminal?.sales.length)) return;
    const sync = async () => {
      if (syncingSales.current || checkoutSending.current || activeQueue.current !== queueScope) return;
      syncingSales.current = true;
      setSyncStatus('running');
      let confirmed = 0;
      let rejected = 0;
      let issue = '';
      let disconnected = false;
      try {
        const terminal = account.demo ? null : await readOfflineTerminal(queueScope).catch(() => null);
        const entries = [...pendingSalesFor(queueScope), ...(terminal?.sales ?? [])];
        for (const entry of entries.slice(0, 20)) {
          if (activeQueue.current !== queueScope) break;
          const submitted = entry.terminalId ? { ...entry, terminalSecret: terminal?.terminalSecret } : entry;
          const response = await sendSales([submitted]);
          if (response.status >= 500) { disconnected = true; break; }
          const data = await response.json() as SaleSyncReply;
          const authorizedForSales = account.role === 'owner' || account.permissions?.includes('Punto de venta');
          if (entry.terminalId && (data.code === 'OFFLINE_SESSION_REVOKED' || (!authorizedForSales && response.status === 403))) {
            const reviewResponse = await sendTerminalAction('offline-terminal-review', { entry: submitted });
            if (reviewResponse.ok) {
              const resolution = await reviewResponse.json() as { clientId: string; outcome: 'applied' | 'rejected' | 'review' };
              if (resolution.clientId === entry.clientId && resolution.outcome !== 'review') {
                await resolveTerminalSale(queueScope, entry.clientId, resolution.outcome === 'applied');
                if (resolution.outcome === 'applied') confirmed++;
                else rejected++;
                continue;
              }
              issue = 'La operación quedó en revisión del propietario. La sesión que autorizó el cobro terminó o cambió de permisos.';
              break;
            }
          }
          if (entry.terminalId && data.rejected?.clientId === entry.clientId) {
            await resolveTerminalSale(queueScope, entry.clientId, false);
            rejected++;
            continue;
          }
          if (!response.ok || !data.businessState?.synced?.some(sale => sale.clientId === entry.clientId)) {
            issue ||= data.error || 'El servidor no confirmó la referencia de la operación.';
            if (entry.terminalId || response.status === 401 || response.status === 403) break;
            continue;
          }
          if (entry.terminalId) await resolveTerminalSale(queueScope, entry.clientId, true);
          else forgetConfirmedSale(queueScope, entry.clientId);
          confirmed++;
          if (activeQueue.current !== queueScope) break;
          applyBusinessState(data.businessState);
          setCashShift(data.cashShift || null);
        }
      } catch { disconnected = true; }
      finally {
        syncingSales.current = false;
        if (activeQueue.current === queueScope) {
          setPendingSales(pendingSalesFor(queueScope));
          setSyncStatus(issue || disconnected ? 'error' : 'idle');
          if (disconnected) setOnline(false);
          if (issue) setNotice(issue + ' La operación sigue guardada en este dispositivo. Evita repetir el pago.');
          else if (rejected) setNotice('Caja rechazó una operación pendiente. Consulta el expediente de conciliación.');
          else if (confirmed) setNotice(confirmed === 1 ? 'Se confirmó una venta pendiente.' : 'Se confirmaron ' + confirmed + ' ventas pendientes.');
        }
      }
    };
    void sync();
    const retry = window.setInterval(() => void sync(), 30000);
    return () => window.clearInterval(retry);
  }, [account, businessReady, onlineSession, queueScope, offlineTerminal?.sales.length, pendingSales.length, syncRetry]);

  useEffect(() => {
    const grant = offlineTerminal?.grant;
    if (!onlineSession || !queueScope || !grant || account?.demo) return;
    let alive = true;
    const check = async () => {
      if (terminalRequest.current || !alive || activeQueue.current !== queueScope) return;
      terminalRequest.current = true;
      try {
        const terminal = await readOfflineTerminal(queueScope);
        if (!terminal?.grant || terminal.grant.shiftId !== grant.shiftId) return;
        const identity = { terminalId: terminal.terminalId, terminalSecret: terminal.terminalSecret, shiftId: grant.shiftId };
        const response = await sendTerminalAction('offline-terminal-status', identity);
        if (!response.ok || !alive || activeQueue.current !== queueScope) return;
        const status = await response.json() as { state: string };
        if (!['reconciling', 'parked', 'reconciled', 'closed'].includes(status.state)) return;
        const frozen = await freezeTerminal(queueScope, grant.shiftId);
        if (status.state === 'reconciled' || status.state === 'closed' || frozen.sales.length || pendingSalesFor(queueScope).some(entry => entry.shiftId === grant.shiftId)) return;
        await sendTerminalAction('offline-terminal-drain', { ...identity, lastSequence: frozen.lastSequence });
      } catch { /* La terminal se conserva para el próximo intento de conciliación. */ }
      finally { terminalRequest.current = false; }
    };
    void check();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void check(); }, cashShift?.reconciliationStartedAt ? 4000 : 10000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [account?.demo, onlineSession, queueScope, offlineTerminal?.grant?.shiftId, offlineTerminal?.sales.length, pendingSales.length, cashShift?.reconciliationStartedAt]);

  async function prepareOfflineTerminal() {
    if (terminalRequest.current || !queueScope || !cashShift || !onlineSession || account?.demo) return;
    terminalRequest.current = true;
    setPreparingTerminal(true);
    try {
      await withTerminalLock(queueScope, async () => {
        const identity = await terminalIdentity(queueScope);
        if (identity.sales.length || pendingSalesFor(queueScope).length) throw new Error('Sincroniza las ventas pendientes antes de actualizar la autorización.');
        if (identity.grant && identity.grant.shiftId !== Number(cashShift.id)) {
          const previous = { terminalId: identity.terminalId, terminalSecret: identity.terminalSecret, shiftId: identity.grant.shiftId };
          const response = await sendTerminalAction('offline-terminal-status', previous);
          if (!response.ok) throw new Error('No se pudo verificar la conciliación del turno anterior de esta terminal.');
          const status = await response.json() as { state: string };
          if (status.state !== 'closed' && status.state !== 'reconciled') {
            throw new Error('Termina de conciliar el turno anterior de esta terminal antes de prepararla para otro turno.');
          }
        }
        const response = await sendTerminalAction('offline-terminal-authorize', {
          terminalId: identity.terminalId, terminalSecret: identity.terminalSecret, lastSequence: identity.grant?.shiftId === Number(cashShift.id) ? identity.lastSequence : 0,
          shiftId: Number(cashShift.id), label: 'Terminal de ' + account.name,
        });
        if (!response.ok) {
          const result = await response.json() as { error?: string };
          throw new Error(result.error || 'No se pudo preparar la terminal.');
        }
        await installTerminalGrant(queueScope, await response.json() as TerminalGrant);
        void navigator.storage?.persist?.().catch(() => {});
      });
      setNotice('Terminal autorizada para registrar ventas de mercancía sin conexión en este turno.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'No se pudo preparar la terminal.');
    } finally {
      terminalRequest.current = false;
      setPreparingTerminal(false);
    }
  }

  useEffect(() => {
    if (!businessReady || !account || !online) return;
    const refresh = async () => {
      if (document.visibilityState !== 'visible' || syncingSales.current || savingBusiness.current) return;
      try {
        const requestedBusinessCode = new URLSearchParams(window.location.search).get('business')?.trim() || '';
        const query = new URLSearchParams();
        if (requestedBusinessCode) query.set('business', requestedBusinessCode);
        if (workspaceVersion.current && !account.offlineOnly) query.set('knownState', workspaceVersion.current);
        const response = await connectionRequest('/api/auth?' + query);
        if (response.status>=500) { setOnline(false); return; }
        if (!response.ok) return;
        const data = await response.json() as { user?: { id:number; businessId:number; role:'owner'|'worker'; permissions:string[] }; businessState?: any; accessStatus?: string; cashShift?: any; workers?: any[]; notificationCounts?: NotificationCounts; workspaceVersion?: string };
        if (!data.user) {
          workspaceVersion.current = '';
          setAccessError(data.accessStatus === 'suspended'
            ? 'Tu acceso está suspendido. Actualiza tu método de pago o comunícate con DitaEssence para reactivarlo.'
            : 'Tu sesión finalizó. Inicia sesión nuevamente para continuar.');
          saveLocal(scopedStorageKey(OFFLINE_SNAPSHOT),null);
          setPendingSales([]);
          setSyncStatus('idle');
          setBusinessReady(false);
          setAccount(null);
          setProducts([]);
          setCategories([]);
          setSalesHistory([]);
          setNotificationCounts({unread:0,critical:0,warning:0});
          setWorkers([]);
          setCashShift(null);
          setCart({});
          setCartPrices({});
          return;
        }
        setCashShift(data.cashShift || null);
        setWorkers(data.workers || []);
        setNotificationCounts(data.notificationCounts || {unread:0,critical:0,warning:0});
        workspaceVersion.current = data.workspaceVersion || '';
        const remoteUpdate = data.businessState?.updatedAt || '';
        const identityChanged = Number(data.user.id)!==Number(account.id) || Number(data.user.businessId)!==Number(account.businessId);
        const permissionsChanged = Boolean(account.offlineOnly) || data.user.role!==account.role || JSON.stringify(data.user.permissions)!==JSON.stringify(account.permissions);
        if (identityChanged || permissionsChanged) {
          setAccount(data.user);
          setActiveRole(data.user.role==='owner'?'owner':'worker');
          setSection('Punto de venta');
          setCart({});
          setCartPrices({});
          setPendingSales(pendingSalesFor(saleQueueKey(data.user)));
          setSyncStatus('idle');
          saveLocal(scopedStorageKey(OFFLINE_SNAPSHOT),null);
        }
        if (!remoteUpdate) return;
        if (!identityChanged && !permissionsChanged && remoteUpdate === serverUpdatedAt.current) {
          if (pendingSales.length || Date.now()-lastValuationRefresh.current < 60*60*1000) return;
          const references = new Map<number,string | undefined>(data.businessState.products.map((product:Product)=>[product.id,product.valuationRef]));
          setProducts(current=>current.map(product=>references.has(product.id) ? {...product,valuationRef:references.get(product.id)} : product));
          lastValuationRefresh.current=Date.now();
          return;
        }
        lastValuationRefresh.current=Date.now();
        serverUpdatedAt.current = remoteUpdate;
        const loadedProducts = data.businessState.products || [];
        setProducts(loadedProducts);
        setSalesHistory(data.businessState.sales || []);
        setCategories(categoryNames(loadedProducts, data.businessState.categories || []));
        setReceiptSettings(normalizeReceiptSettings(data.businessState.receiptSettings));
        lastSavedState.current = businessStateSignature(loadedProducts, data.businessState.sales || [], categoryNames(loadedProducts, data.businessState.categories || []), normalizeReceiptSettings(data.businessState.receiptSettings));
      } catch { setOnline(false); }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const interval = window.setInterval(() => void refresh(), 10000);
    document.addEventListener('visibilitychange', onVisible);
    void refresh();
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', onVisible); };
  }, [account, businessReady, online, pendingSales.length]);
  const terminalInScope = offlineTerminal?.scope === queueScope ? offlineTerminal : null;
  const terminalPendingCount = terminalInScope?.sales.length || 0;
  const pendingCount = pendingSales.length + terminalPendingCount;
  const offlineGrant = terminalInScope?.grant;
  const offlineAvailable = !onlineSession && !account?.demo && !cashShift?.parked_at && !cashShift?.reconciliationStartedAt && grantAvailable(terminalInScope, Number(cashShift?.id));
  const cashOpen = Boolean(cashShift);
  const cashReconciling = Boolean(cashShift?.reconciliationStartedAt);
  const posProducts: Product[] = onlineSession || !offlineAvailable ? products : terminalProducts(terminalInScope).map(product => ({
    ...product, sku: product.sku || '', category: product.category || '', min: 0,
  }));
  const todayLabel = new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: section === 'Órdenes de servicio' ? 'America/Bogota' : undefined }).format(new Date());
  const lines = posProducts.filter((p) => cart[p.id]);
  const total = useMemo(() => lines.reduce((sum, p) => sum + (cartPrices[p.id] ?? p.price) * cart[p.id], 0), [cart, cartPrices, lines]);
  const setQty = (id: number, qty: number) => {
    const available = posProducts.find(product => product.id === id)?.stock || 0;
    setCart((old) => {
      const next = { ...old };
      if (qty <= 0) delete next[id]; else next[id] = Math.min(qty, available);
      return next;
    });
    if (qty <= 0) setCartPrices(prices => { const updated = { ...prices }; delete updated[id]; return updated; });
  };
  function applyBusinessState(state: any) {
    const currentProducts = state.products || [];
    const currentSales = state.sales || [];
    const currentCategories = categoryNames(currentProducts, state.categories || []);
    const currentSettings = normalizeReceiptSettings(state.receiptSettings);
    serverUpdatedAt.current = state.updatedAt || serverUpdatedAt.current;
    lastSavedState.current = businessStateSignature(currentProducts, currentSales, currentCategories, currentSettings);
    setProducts(currentProducts);
    setSalesHistory(currentSales);
    setCategories(currentCategories);
    if(state.categoryPreferences) setCategoryPrefs(categoryDirectory(state.categoryPreferences,[]));
    setReceiptSettings(currentSettings);
  }
  async function voidSale(sale: { number: string }, reason: string, returnedPhysically?: boolean) {
    const response = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'void-sale', saleNumber: sale.number, reason, returnedPhysically }),
    });
    const result = await response.json() as { error?: string; businessState?: any; cashShift?: any };
    if (!response.ok || !result.businessState) throw new Error(result.error || 'No fue posible anular la venta.');
    applyBusinessState(result.businessState);
    setCashShift(result.cashShift ?? null);
    setNotice('Venta anulada. Los ajustes quedaron registrados.');
  }
  const checkoutAttempt = useRef<{ key: string; id: string } | null>(null);
  const addSale = async (payment = 'Efectivo', soldItems: PendingSaleLine[] = lines.map((p) => ({ id: p.id, name: p.name, qty: cart[p.id], price: cartPrices[p.id] ?? p.price, originalPrice: p.price, discount: Math.max(0, p.price - (cartPrices[p.id] ?? p.price)), isGift: (cartPrices[p.id] ?? p.price) === 0, valuationRef: p.valuationRef })), paymentBreakdown: Record<string, number> = { [payment]: total }, cashExchange?: { cashTendered: number; change: number }, manualPaymentConfirmed = false) => {
    if (!lines.length || checkoutSending.current) return false;
    if (!cashOpen) { setNotice('La caja está cerrada. Abre caja antes de registrar cualquier venta.'); return false; }
    const offline = !onlineSession || !navigator.onLine;
    if (offline && !offlineAvailable) { setNotice('Conéctate para autorizar esta terminal antes de recibir el pago.'); return false; }
    if (!offline && cashReconciling) { setNotice('La caja está en conciliación. Los nuevos cobros están detenidos.'); return false; }
    const queue=saleQueueKey(account);
    if ((!offline && terminalPendingCount > 0) || (pendingSalesFor(queue).length && (offline || syncStatus!=='error')) || syncingSales.current) { setNotice('Espera la confirmación del cobro pendiente antes de iniciar otro.'); return false; }
    const serializedSale = soldItems.some(item => item.unitIdentifiers?.length);
    const saleMoment = new Date();
    const key = JSON.stringify([account?.id, cashShift.id, soldItems, paymentBreakdown, cashExchange]);
    if (checkoutAttempt.current?.key !== key) {
      checkoutAttempt.current = { key, id: globalThis.crypto?.randomUUID?.() || (Date.now().toString() + '-' + Math.random().toString(16).slice(2)) };
    }
    const clientId = checkoutAttempt.current.id;
    const lastNumber = salesHistory.reduce((highest, sale) => Math.max(highest, Number(String(sale.number || '').replace(/\D/g, '')) || 0), 0);
    const sale = { clientId, actorUserId:Number(account.id), number: `V-${String(lastNumber + 1).padStart(5, '0')}`, createdAt: saleMoment.toISOString(), date: localDateKey(saleMoment), payment, paymentBreakdown, total, items: soldItems, actorName: account.name, ...cashExchange };
    const cashReceived = Number(paymentBreakdown.Efectivo || 0);
    const entry: OfflineSale = { clientId, shiftId: Number(cashShift.id), offline, sale };
    if (offline) {
      const hasExternalMethod = Number(paymentBreakdown.Tarjeta || paymentBreakdown.Transferencia || 0) > 0;
      if (serializedSale || (hasExternalMethod && !manualPaymentConfirmed)) return false;
      checkoutSending.current = true;
      try {
        await queueTerminalSale(queue, { ...entry, sale: {
          ...publicFinancialFields(sale, false, false), date: serviceDay(saleMoment),
          paymentVerification: hasExternalMethod ? 'manual' : 'cash',
        } });
        if (activeQueue.current !== queue) return false;
        checkoutAttempt.current = null;
        setCart({});
        setCartPrices({});
        setNotice('Venta guardada en esta terminal. Recibirá un número de comprobante al sincronizar.');
        return { pending: true };
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'El navegador no pudo guardar la venta. Revisa el carrito.');
        return false;
      } finally { checkoutSending.current = false; }
    }
    try {
      // Se conserva la referencia antes de enviar el cobro. Para unidades identificadas
      // la recuperación consulta la confirmación previa sin guardar IMEI en el navegador.
      const recoverable = serializedSale ? { clientId, actorUserId:Number(account.id), createdAt:sale.createdAt } : publicFinancialFields(sale,false,false);
      retainPendingSale(queue,{...entry,sale:recoverable});
    } catch {
      setNotice('El navegador no permite conservar la referencia del cobro. El carrito sigue disponible.');
      return false;
    }
    checkoutSending.current=true;
    try {
      const response=await sendSales([entry]);
      if (response.status>=500) throw Error('Servidor no disponible.');
      const data=await response.json() as SaleSyncReply;
      if (!response.ok) {
        forgetConfirmedSale(queue,clientId);
        if (activeQueue.current===queue) setNotice(data.error || 'No fue posible registrar la venta.');
        return false;
      }
      if (!data.businessState?.synced?.some(item=>item.clientId===clientId)) throw Error('El cobro aún no tiene confirmación.');
      forgetConfirmedSale(queue,clientId);
      if (activeQueue.current!==queue) return false;
      applyBusinessState(data.businessState);
      setCashShift(data.cashShift ?? null);
      if (cashReceived > 0) setCash((value) => value + cashReceived);
      checkoutAttempt.current = null;
      setCart({});
      setCartPrices({});
      setNotice(`Venta registrada por ${currency.format(total)}. Inventario y caja actualizados.`);
      return data.syncedSales?.find(item => item.clientId === clientId) || data.businessState?.sales?.find(item=>item.clientId===clientId) || sale;
    } catch {
      if (activeQueue.current===queue) {
        setOnline(false);
        setSyncStatus('error');
        setCart({});
        setCartPrices({});
        checkoutAttempt.current=null;
        setNotice('No llegó la confirmación del cobro. Se conserva la referencia para comprobarla al recuperar la conexión. Evita repetir este pago.');
      }
      return false;
    } finally {
      checkoutSending.current=false;
      if (activeQueue.current===queue) setPendingSales(pendingSalesFor(queue));
    }
  };
  const addRepair = () => { if (!repairForm.customer || !repairForm.device || !repairForm.problem) return; setRepairs((old) => [{ id: `R-${1050 + old.length}`, customer: repairForm.customer, phone: repairForm.phone || 'Sin teléfono', device: repairForm.device, problem: repairForm.problem, tech: 'Por asignar', status: 'Recibido', total: 0, deposit: Number(repairForm.deposit) || 0 }, ...old]); setCash((v) => v + (Number(repairForm.deposit) || 0)); setShowRepair(false); setRepairForm({ customer: '', phone: '', device: '', problem: '', deposit: '' }); setNotice('Orden de reparación creada y anticipo registrado.'); };
  const changeRepair = (id: string) => setRepairs((old) => old.map((r) => r.id === id ? { ...r, status: r.status === 'Recibido' ? 'Diagnóstico' : r.status === 'Diagnóstico' ? 'En reparación' : r.status === 'En reparación' ? 'Listo' : 'Listo' } : r));

  if (!authReady) return isDemo ? <main className="auth-shell demo-boot" aria-label="Abriendo demostración" /> : <main className="auth-shell"><div className="auth-card"><img className="auth-brand" src="/ditapos-logo-oficial.png" alt="DitaPOS" /><b>DitaPOS Tech</b><p>Preparando acceso seguro…</p></div></main>;
  if (!account) return <Login online={online} initialError={accessError} onLogin={(user, activeShift, sessionData) => { const loadedProducts = sessionData?.businessState?.products || []; const loadedSales = sessionData?.businessState?.sales || []; const loadedCategories = categoryNames(loadedProducts, sessionData?.businessState?.categories || []); const loadedSettings = normalizeReceiptSettings(sessionData?.businessState?.receiptSettings); serverUpdatedAt.current = sessionData?.businessState?.updatedAt || ''; lastSavedState.current = businessStateSignature(loadedProducts, loadedSales, loadedCategories, loadedSettings); setAccessError(''); workspaceVersion.current = ''; saveLocal(PENDING_LOGOUT,false); setPendingSales(pendingSalesFor(saleQueueKey(user))); setAccount(user); setActiveRole(user.role === 'worker' ? 'worker' : 'owner'); setCashShift(activeShift || null); setWorkers(sessionData?.workers || []); setNotificationCounts({unread:0,critical:0,warning:0}); setProducts(loadedProducts); setSalesHistory(loadedSales); setCategories(loadedCategories); setCategoryPrefs(categoryDirectory(sessionData?.businessState?.categoryPreferences,[])); setReceiptSettings(loadedSettings); setBusinessReady(true); }} />;
  const workspaceSection=onlineSession ? section : 'Punto de venta';
  const connectionLabel=!onlineSession ? 'Sin conexión' : syncStatus==='running' ? 'Sincronizando' : pendingCount && syncStatus==='error' ? 'Error de sincronización' : pendingCount ? 'Operaciones pendientes' : 'En línea';
  const unconfirmedCheckout = terminalPendingCount > 0 || Boolean(pendingSales.length && syncStatus !== 'error');
  const logout = async () => { saveLocal(PENDING_LOGOUT,true); try { if ((await sendLogout()).ok) saveLocal(PENDING_LOGOUT,false); } catch { /* Se cierra en el servidor al volver a conectarse. */ } window.localStorage.removeItem(scopedStorageKey(OFFLINE_SNAPSHOT)); setPendingSales([]); setBusinessReady(false); setAccount(null); setProducts([]); setCategories([]); setCategoryPrefs({showQuick:true,categories:[]}); setReceiptSettings(DEFAULT_RECEIPT_SETTINGS); setSalesHistory([]); setCart({}); setCartPrices({}); };
  return <main className="app-shell min-h-screen bg-[#f5f7fa] text-slate-950">
    <TechSidebar items={visibleNav} current={workspaceSection} businessName={receiptSettings.businessName || 'Mi negocio'} owner={onlineSession && activeRole==='owner'} onSelect={selectSection} collapsed={sidebarCollapsed} onToggle={()=>{
      const next = !sidebarCollapsed;
      setSidebarCollapsed(next);
      saveLocal(sidebarKey,next);
    }}/>
    {mobileNavOpen && <>
      <button className="mobile-nav-backdrop" aria-label="Cerrar navegación" onClick={closeMobileNav} />
      <TechSidebar mobile items={visibleNav} current={workspaceSection} businessName={receiptSettings.businessName || 'Mi negocio'} owner={onlineSession && activeRole==='owner'} onSelect={label=>{selectSection(label);closeMobileNav();}} onClose={closeMobileNav} onLogout={()=>{setMobileNavOpen(false);void logout();}}/>
    </>}
    <section className={`app-main tech-workspace ${sidebarCollapsed?"tech-workspace-wide":""}`}><header className="app-header flex h-20 items-center justify-between border-b border-slate-200 bg-white px-5 sm:px-8"><div className="flex min-w-0 gap-3"><Button ref={menuTrigger} aria-label="Abrir menú" aria-expanded={mobileNavOpen} aria-controls={mobileNavOpen?"tech-mobile-navigation":undefined} variant="ghost" size="icon" className="mobile-menu-button lg:hidden" onClick={() => setMobileNavOpen(true)}><Menu /></Button><div className="min-w-0"><p className="header-date text-xs capitalize text-slate-500">{todayLabel}</p><h1 className="truncate text-lg font-bold">{workspaceSection}</h1></div></div><div className="header-actions flex items-center gap-3 text-sm"><span role="status" aria-label={connectionLabel+(pendingCount ? ' · '+pendingCount+' pendientes' : '')} title={connectionLabel} className={`sync-status ${!onlineSession || syncStatus==='error' ? 'is-offline' : pendingCount ? 'is-pending' : 'is-online'}`}>{!onlineSession ? <WifiOff /> : <CloudUpload />}<b>{connectionLabel}</b>{pendingCount > 0 && <small>{pendingCount}</small>}</span><span className={`cash-status ${cashOpen ? 'is-open' : ''}`}>Caja · {cashReconciling ? 'En conciliación' : cashOpen ? 'Abierta' : 'Cerrada'}</span><PwaInstallButton />{onlineSession && activeRole === 'owner' && <div className="notification-wrap"><NotificationBell pending={notificationCounts.unread} onOpen={() => selectSection('Notificaciones')} /></div>}<span className="hidden text-slate-400 md:block">{account.name}</span><button onClick={logout} className="desktop-logout rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-300 hover:text-white">Salir</button><div className="account-avatar grid size-9 place-items-center rounded-full bg-slate-900 font-bold text-slate-100">{account.name.slice(0, 2).toUpperCase()}</div></div></header>
      <div className="app-content mx-auto max-w-[1600px] p-4 sm:p-6 xl:p-8">{notice && <div role="status" className="app-notice mb-5 flex items-center justify-between rounded-xl border border-lime-200 bg-lime-50 p-3 text-sm text-lime-800"><span><CheckCircle2 className="mr-2 inline size-4" />{notice}</span><button aria-label="Cerrar aviso" onClick={() => setNotice('')}><X className="size-4" /></button></div>}
        {pendingSales.length>0 && syncStatus==='error' && <p className="pos-cash-required workflow-inline" role="status">Hay operaciones pendientes en este equipo. Evita cobrar esos pagos nuevamente.</p>}
        {!account.demo && (pendingCount > 0 || (workspaceSection === 'Punto de venta' && cashOpen && (activeRole === 'owner' || currentWorkerPermissions.includes('Punto de venta')))) && (
          <section className="tech-offline-status" aria-label="Ventas sin conexión">
            <div><strong>{offlineAvailable ? 'Terminal operando sin conexión' : terminalInScope?.frozen && offlineGrant?.shiftId === Number(cashShift?.id) ? 'Terminal en conciliación' : 'Ventas sin conexión'}</strong>
              <p>{pendingCount ? pendingCount + (pendingCount === 1 ? ' operación pendiente' : ' operaciones pendientes') :
                offlineAvailable ? 'Mercancía por cantidad · La sincronización se realizará al reconectar.' :
                offlineGrant?.shiftId === Number(cashShift?.id) && grantAvailable(terminalInScope, Number(cashShift?.id))
                  ? 'Terminal preparada para este turno.' : 'Prepara el catálogo de este turno para operar durante una desconexión.'}</p>
            </div>
            {onlineSession && pendingCount > 0 && <Button type="button" variant="outline" disabled={syncStatus === 'running'} onClick={() => setSyncRetry(value => value + 1)}>Reintentar sincronización</Button>}
            {onlineSession && workspaceSection === 'Punto de venta' && (activeRole === 'owner' || currentWorkerPermissions.includes('Punto de venta')) && cashOpen && !cashReconciling && !pendingCount && !(terminalInScope?.frozen && offlineGrant?.shiftId === Number(cashShift?.id)) &&
              <Button type="button" variant="outline" disabled={preparingTerminal} onClick={() => void prepareOfflineTerminal()}>{preparingTerminal ? 'Preparando…' : grantAvailable(terminalInScope, Number(cashShift?.id)) ? 'Actualizar catálogo offline' : 'Preparar ventas sin conexión'}</Button>}
          </section>
        )}
        {workspaceSection === 'Punto de venta' && (activeRole==='owner' || currentWorkerPermissions.includes('Punto de venta')) && <PointOfSale canDeliverService={onlineSession && allowsOperation(account,"Entregar equipos")} canTakeServicePayment={allowsOperation(account,"Registrar pagos de reparaciones")} canCheckout={onlineSession ? !unconfirmedCheckout && !cashReconciling : offlineAvailable && !pendingSales.length} offlineCheckout={offlineAvailable} checkoutMessage={cashReconciling ? 'La caja está en conciliación. Los nuevos cobros están detenidos.' : unconfirmedCheckout && onlineSession ? 'Espera la confirmación de las operaciones pendientes antes de iniciar otro cobro.' : 'Conéctate para preparar esta terminal antes de recibir el pago.'} categoryPrefs={categoryDirectory(categoryPrefs,[...categories,...products.map(product=>product.category)])} canAdjustPrice={onlineSession ? (!receiptSettings.restrictPriceEdits || activeRole==="owner" || currentWorkerPermissions.includes("Aplicar descuentos en ventas")) : offlineAvailable && !!offlineGrant?.policy.canDiscount} canSeeCosts={onlineSession && maySeeCost(account)} onFirstProduct={onlineSession && (activeRole==='owner' || (currentWorkerPermissions.includes('Inventario') && currentWorkerPermissions.includes('Editar productos') && currentWorkerPermissions.includes('Editar costos y precios'))) ? () => { selectSection('Inventario'); setOpenProductOnEntry(true); } : undefined} onOpenCash={onlineSession && allowsOperation(account,'Abrir caja') ? () => { selectSection('Caja y movimientos'); requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.cash-open input')?.focus()); } : undefined} receiptSettings={offlineAvailable && offlineGrant ? { ...receiptSettings, ...offlineGrant.policy } : receiptSettings} cashOpen={cashOpen} products={posProducts.filter((product: Product & { archivedAt?: string }) => !product.archivedAt && product.usage !== "repair")} cart={cart} cartPrices={cartPrices} setCartPrice={(id: number, price: number) => setCartPrices(old => ({ ...old, [id]: Math.max(0, Math.round(price) || 0) }))} total={total} search={search} setSearch={setSearch} add={(id: number) => setQty(id, (cart[id] || 0) + 1)} setQty={setQty} checkout={addSale} onNotice={setNotice} onCashShift={setCashShift} />}
        {workspaceSection === 'Ventas' && <SalesHistory initialSale={notificationSource?.entity_id}
          sales={salesHistory}
          products={products}
          receiptSettings={receiptSettings}
          canExport={activeRole === 'owner' || currentWorkerPermissions.includes('Ventas')}
          canVoid={online && !pendingSales.length && (activeRole === 'owner' || (currentWorkerPermissions.includes('Ventas') && currentWorkerPermissions.includes('Anular ventas')))}
          onVoid={voidSale}
        />}
        {workspaceSection === 'Inventario' && <Inventory initialProduct={notificationSource?.entity_type==="producto"?notificationSource.entity_id:undefined} canImport={online && (activeRole === "owner" || (currentWorkerPermissions.includes("Importar inventario") && currentWorkerPermissions.includes("Editar costos y precios")))} canExport={activeRole === "owner" || currentWorkerPermissions.includes("Exportar inventario")} canEditPrices={activeRole === "owner" || currentWorkerPermissions.includes("Editar costos y precios")} canSeeHistory={online && (activeRole === "owner" || currentWorkerPermissions.includes("Consultar movimientos de inventario"))} canAdjust={online && (activeRole === "owner" || currentWorkerPermissions.includes("Ajustar existencias"))} onInventoryChange={async (movement: any) => { const response = await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(movement) }); const result = await response.json() as any; if (!response.ok) throw new Error(result.error); applyBusinessState(result.businessState); }} canReceive={online && (activeRole === 'owner' || currentWorkerPermissions.includes('Recibir mercancía'))} onReceived={(state: any) => { applyBusinessState(state); setNotice('Recepción de mercancía registrada.'); }} openOnEntry={openProductOnEntry} products={products} categories={categories} onNotice={setNotice} canManage={online && (activeRole === 'owner' || currentWorkerPermissions.includes('Editar productos'))} canDelete={online && (activeRole === 'owner' || currentWorkerPermissions.includes('Archivar productos'))} canEditCategories={online && activeRole === 'owner'} canDeleteCategories={online && activeRole === 'owner'} canSeeCosts={maySeeCost(account)} canSeeFinancials={activeRole === 'owner' || currentWorkerPermissions.includes('Ver indicadores financieros')} manageCategories={async (input:any) => {
   const response=await fetch("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...input,action:"manage-inventory-categories"})});
   const result=await response.json() as {error?:string;businessState?:any;categoryPreferences?:CategoryDirectory};if(!response.ok)throw Error(result.error);
   if(result.businessState)applyBusinessState(result.businessState);
   return categoryDirectory(result.categoryPreferences || result.businessState?.categoryPreferences,[]);
 }} add={async (product: Product, units: string[] = []) => {
          if (!units.length) { setProducts(old => [...old, product]); return; }
          const response = await fetch("/api/auth", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"save-business-state",products:[...products,product],categories:categoryNames([...products,product],categories),receiptSettings,baseUpdatedAt:serverUpdatedAt.current,initialProductId:product.id,initialUnits:units})});
          const result = await response.json() as {error?:string;businessState?:unknown};
          if (!response.ok || !result.businessState) throw new Error(result.error || "No fue posible guardar las unidades.");
          applyBusinessState(result.businessState);
        }} update={(product: Product) => setProducts((old) => old.map((p) => p.id === product.id ? product : p))} remove={(id: number) => setProducts((old) => old.filter((p) => p.id !== id))} />}
        {workspaceSection === 'Órdenes de servicio' && <ServiceOrders initialSearch={notificationSource?.entity_id} canCreate={allowsOperation(account,"Crear órdenes de servicio")} canProcess={allowsOperation(account,"Procesar reparaciones")} canChangeStatus={allowsOperation(account,"Cambiar estado de órdenes")} canTakePayment={allowsOperation(account,"Registrar pagos de reparaciones")} canSetValue={allowsOperation(account,"Definir valores de reparación")} canRecordPartCosts={allowsOperation(account,"Registrar repuestos comprados")} canFinalize={allowsOperation(account,"Finalizar reparaciones")} canDeliver={allowsOperation(account,"Entregar equipos")} key={saleQueueKey(account)} storageScope={saleQueueKey(account)} inventoryProducts={products} canManageStockParts={online && (activeRole === 'owner' || currentWorkerPermissions.includes('Gestionar repuestos de inventario'))} onInventoryChanged={applyBusinessState} receiptSettings={receiptSettings} onNotice={setNotice} onCashShift={setCashShift} isOwner={activeRole === 'owner'} />}
        {workspaceSection === 'Devoluciones y ajustes' && <ReturnsAdjustments initialReturnId={notificationSource?.entity_id} isOwner={activeRole === 'owner'} canRegister={activeRole === 'owner' || currentWorkerPermissions.includes('Registrar devoluciones')} receiptSettings={receiptSettings} onNotice={setNotice} onCashShift={setCashShift} onBusinessState={(state: any) => { if (state) applyBusinessState(state); }} />}
        {onlineSession && <div className={workspaceSection === 'Caja y movimientos' ? '' : 'hidden'}><CashManagement notificationReference={notificationSource?.entity_id} notificationEntity={notificationSource?.entity_type} shift={cashShift} paper={receiptSettings.paper} canSeeFinancials={Boolean(cashShift && cashShift.opening_amount !== undefined)} canManageCash={activeRole === 'owner'} canOpen={allowsOperation(account,'Abrir caja')} canClose={allowsOperation(account,'Cerrar caja')} canRecordMovements={allowsOperation(account,'Registrar movimientos de caja')} onShiftChange={setCashShift} onNotice={setNotice} /></div>}
        {workspaceSection === 'Reportes' && <ReportsDashboard />}
        {workspaceSection === 'Pago de técnicos' && activeRole === 'owner' && <EmployeePayroll initialSettlementId={notificationSource?.entity_id} onNotice={setNotice} onCashShift={setCashShift} receiptSettings={receiptSettings} />}
        {workspaceSection === 'Notificaciones' && activeRole === 'owner' && <NotificationsCenter counts={notificationCounts} onCounts={setNotificationCounts} onPreferences={()=>{selectSection('Configuración');setNotificationPreferencesOpen(true);}} onSource={item=>{
          const destinations:Record<string,string> = {'venta':'Ventas','orden de servicio':'Órdenes de servicio','devolución de reparación':'Órdenes de servicio','devolución de mercancía':'Ventas','devolución':'Devoluciones y ajustes','producto':'Inventario','recepción':'Inventario','turno de caja':'Caja y movimientos','movimiento de caja':'Caja y movimientos','equipo':'Configuración','trabajador':'Configuración','cuenta':'Configuración','liquidación':'Pago de técnicos'};
          const destination=destinations[item.entity_type||''];
          if(destination){selectSection(destination);setNotificationSource(item);}
        }} />}
        {workspaceSection === 'Configuración' && activeRole === 'owner' && <Config4 initialSection={notificationPreferencesOpen?"Preferencias de notificaciones":["trabajador","equipo"].includes(notificationSource?.entity_type||"")?"Equipo y permisos":notificationSource?.entity_type==="cuenta"?"Mi cuenta":"Mi negocio"} settingsStatus={online ? settingsStatus : 'Sin conexión. Los cambios no se han confirmado.'} account={account} setAccount={setAccount} notice={setNotice} workers={workers} setWorkers={setWorkers} receiptSettings={receiptSettings} setReceiptSettings={setReceiptSettings} />}
      </div></section>
    {showRepair && <RepairModal form={repairForm} setForm={setRepairForm} close={() => setShowRepair(false)} save={addRepair} />}
  </main>;
}

function Dashboard({ products, sales, cashOpen, go }: { products: Product[]; sales: any[]; cashOpen: boolean; go: (s: string) => void }) { const totalSales = sales.reduce((sum, sale) => sum + sale.total, 0); const unitsSold = sales.reduce((sum, sale) => sum + sale.items.reduce((items: number, item: any) => items + item.qty, 0), 0); const inventoryValue = products.reduce((sum, product) => sum + (product.cost || 0) * product.stock, 0); const alerts = products.filter((product) => product.stock <= product.min); return <><div className="mb-6"><h2 className="text-2xl font-black">Resumen del día</h2><p className="mt-1 text-sm text-slate-500">Tu operación de DitaPOS Tech en tiempo real.</p></div><div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4"><Metric label="Ventas realizadas" value={currency.format(totalSales)} note={`${sales.length} ventas registradas`} icon={<TrendingUp />} /><Metric label="Productos vendidos" value={`${unitsSold} unidades`} note="Acumulado del turno" icon={<ShoppingBag />} /><Metric label="Capital en inventario" value={currency.format(inventoryValue)} note={`${products.length} productos registrados`} icon={<Box />} /><Metric label="Estado de caja" value={cashOpen ? 'Abierta' : 'Cerrada'} note={cashOpen ? 'Lista para registrar ventas' : 'Abre caja antes de cobrar'} icon={<CircleDollarSign />} /></div><div className="grid gap-6 lg:grid-cols-[1.15fr_.85fr]"><Panel title="Acciones rápidas"><div className="grid gap-3 sm:grid-cols-2"><Action label="Nueva venta" text="Escanear y cobrar productos" icon={<ShoppingBag />} go={() => go('Punto de venta')} /><Action label="Ver ventas" text="Recibos y detalle de cada venta" icon={<ReceiptText />} go={() => go('Ventas')} /><Action label="Agregar producto" text="Inventario y código de barras" icon={<PackagePlus />} go={() => go('Inventario')} /><Action label={cashOpen ? 'Gestionar caja' : 'Abrir caja'} text={cashOpen ? 'Movimientos y cierre del turno' : 'Registra el fondo inicial'} icon={<CircleDollarSign />} go={() => go('Caja y movimientos')} /></div></Panel><Panel title={alerts.length ? 'Atención requerida' : 'Inventario al día'}>{alerts.length ? <div className="space-y-3">{alerts.map((product) => <div key={product.id} className="flex items-center justify-between rounded-xl bg-amber-50 p-3"><div><p className="font-semibold">{product.name}</p><p className="text-xs text-amber-700">{product.stock === 0 ? 'Producto agotado' : `Stock bajo · mínimo ${product.min}`}</p></div><span className="font-bold text-amber-700">{product.stock} unid.</span></div>)}</div> : <div className="rounded-xl bg-lime-50 p-5 text-center"><CheckCircle2 className="mx-auto size-7 text-lime-600" /><p className="mt-2 font-bold text-lime-900">Todo en orden</p><p className="mt-1 text-sm text-lime-700">No hay productos con stock bajo.</p></div>}</Panel></div></> }
function Sales({ products, cart, total, search, setSearch, add, setQty, checkout }: any) { const list = products.filter((p: Product) => p.name.toLowerCase().includes(search.toLowerCase()) || (p.barcode || p.sku).includes(search)); const scan = (event: React.KeyboardEvent<HTMLInputElement>) => { if (event.key !== 'Enter') return; const product = products.find((p: Product) => (p.barcode || p.sku) === search.trim()); if (product && product.stock > 0) { add(product.id); setSearch(''); } }; const lines = products.filter((p: Product) => cart[p.id]); return <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_390px]"><section><div className="mb-5 flex items-end justify-between"><div><h2 className="text-xl font-bold">Nueva venta</h2><p className="text-sm text-slate-500">Escanea un código de barras para agregar el producto al carrito.</p></div><Button variant="outline"><PackagePlus /> Nuevo producto</Button></div><div className="relative mb-4"><Search className="absolute left-3 top-3 size-4 text-slate-400" /><input className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 outline-none focus:ring-2 focus:ring-lime-300" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={scan} placeholder="Escanea o escribe código de barras" /></div><div className="grid gap-3 sm:grid-cols-2">{list.map((p: Product) => <button key={p.id} onClick={() => add(p.id)} className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-lime-400"><div className="grid size-11 place-items-center rounded-xl bg-lime-100 text-lime-700"><Smartphone /></div><div className="min-w-0 flex-1"><p className="truncate font-semibold">{p.name}</p><p className="text-xs text-slate-500">{p.barcode || p.sku} · {p.stock} disponibles</p><b>{currency.format(p.price)}</b></div><Plus className="text-slate-400" /></button>)}</div></section><aside className="h-fit rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="flex justify-between border-b p-5"><div><b>Venta actual</b><p className="text-xs text-slate-500">Cliente de mostrador</p></div><button onClick={() => Object.keys(cart).forEach((id) => setQty(Number(id), 0))}><X className="size-5" /></button></div><div className="min-h-56 space-y-4 p-5">{lines.length ? lines.map((p: Product) => <div key={p.id} className="flex gap-3"><div className="grid size-9 place-items-center rounded-lg bg-slate-100"><Smartphone className="size-4" /></div><div className="flex-1"><b className="text-sm">{p.name}</b><p className="text-xs text-slate-500">{currency.format(p.price)}</p><div className="mt-2 flex gap-2"><button className="qty" onClick={() => setQty(p.id, cart[p.id] - 1)}><Minus /></button><span>{cart[p.id]}</span><button className="qty" onClick={() => setQty(p.id, cart[p.id] + 1)}><Plus /></button></div></div><b>{currency.format(p.price * cart[p.id])}</b></div>) : <p className="py-16 text-center text-sm text-slate-400">El carrito está vacío.</p>}</div><div className="border-t p-5"><div className="mb-4 flex justify-between"><span className="text-slate-500">Total</span><b className="text-2xl">{currency.format(total)}</b></div><Button onClick={checkout} disabled={!lines.length} className="h-11 w-full bg-lime-400 font-bold text-slate-950 hover:bg-lime-300"><CreditCard /> Cobrar venta</Button></div></aside></div> }
function Repairs({ repairs, open, advance }: any) { return <><div className="mb-6 flex items-end justify-between"><div><h2 className="text-xl font-bold">Órdenes de reparación</h2><p className="text-sm text-slate-500">Controla el equipo desde el recibo hasta la entrega.</p></div><Button onClick={open} className="bg-lime-400 font-bold text-slate-950 hover:bg-lime-300"><Plus /> Nueva reparación</Button></div><div className="overflow-hidden rounded-2xl border border-slate-200 bg-white"><table><thead><tr><th>Orden / cliente</th><th>Equipo y falla</th><th>Técnico</th><th>Estado</th><th>Saldo</th><th></th></tr></thead><tbody>{repairs.map((r: Repair) => <tr key={r.id}><td><b>{r.id}</b><br /><span>{r.customer}<br />{r.phone}</span></td><td><b>{r.device}</b><br /><span>{r.problem}</span></td><td>{r.tech}</td><td><Status value={r.status} /></td><td>{currency.format(Math.max(0, r.total - r.deposit))}</td><td><Button size="sm" variant="outline" onClick={() => advance(r.id)}>{r.status === 'Listo' ? 'Ver orden' : 'Avanzar'}</Button></td></tr>)}</tbody></table></div></> }
function Inventory(props: any) {
  return <InventoryControl {...props} />;
  /* Implementación anterior conservada temporalmente fuera de compilación.
  const [adding, setAdding] = useState(false); const [query, setQuery] = useState(''); const [form, setForm] = useState({ name: '', sku: '', barcode: '', price: '', stock: '', min: '', category: 'Accesorios', image: '' });
  const shown = products.filter((p: Product) => p.name.toLowerCase().includes(query.toLowerCase()) || p.sku.includes(query) || (p as any).barcode?.includes(query));
  const save = () => { if (!form.name || !form.price || !form.stock) return; add({ id: Date.now(), name: form.name, sku: form.sku || form.barcode || `SKU-${Date.now().toString().slice(-4)}`, barcode: form.barcode, price: Number(form.price), stock: Number(form.stock), min: Number(form.min) || 0, category: form.category, image: form.image } as any); setAdding(false); setForm({ name: '', sku: '', barcode: '', price: '', stock: '', min: '', category: 'Accesorios', image: '' }); };
  return <><div className="mb-6 flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-xl font-bold">Inventario</h2><p className="text-sm text-slate-500">Agrega productos, códigos de barras, imágenes y controla tus existencias.</p></div><Button onClick={() => setAdding(true)} className="bg-lime-400 font-bold text-slate-950 hover:bg-lime-300"><Plus /> Agregar producto</Button></div><div className="relative mb-4"><Search className="absolute left-3 top-3 size-4 text-slate-400" /><input className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 outline-none focus:ring-2 focus:ring-lime-300" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por nombre, SKU o código de barras" /></div><div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white"><table><thead><tr><th>Producto</th><th>Código</th><th>Categoría</th><th>Existencia</th><th>Mínimo</th><th>Ajustar</th><th></th></tr></thead><tbody>{shown.map((p: Product & { barcode?: string }) => <tr key={p.id}><td><div className="flex items-center gap-3">{p.image ? <img src={p.image} alt="" className="size-10 rounded-lg object-cover" /> : <div className="grid size-10 place-items-center rounded-lg bg-lime-100 text-lime-700"><Smartphone className="size-4" /></div>}<div><b>{p.name}</b><br /><span>{currency.format(p.price)}</span></div></div></td><td><b>{p.barcode || p.sku}</b><br /><span>{p.sku}</span></td><td>{p.category}</td><td><b className={p.stock <= p.min ? 'text-amber-600' : ''}>{p.stock} unidades</b></td><td>{p.min}</td><td><div className="flex gap-2"><Button size="icon-sm" variant="outline" onClick={() => adjust(p.id, -1)}><Minus /></Button><Button size="icon-sm" className="bg-lime-400 text-slate-950 hover:bg-lime-300" onClick={() => adjust(p.id, 1)}><Plus /></Button></div></td><td><Button size="sm" variant="destructive" onClick={() => remove(p.id)}>Eliminar</Button></td></tr>)}</tbody></table></div>{adding && <div className="fixed inset-0 z-30 grid place-items-center bg-slate-950/40 p-4"><div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"><div className="mb-5 flex justify-between"><div><h2 className="text-xl font-bold">Agregar producto</h2><p className="text-sm text-slate-500">Los campos con * son obligatorios. La imagen es opcional.</p></div><button onClick={() => setAdding(false)}><X /></button></div><div className="grid gap-4 sm:grid-cols-2"><InvField label="Nombre del producto *" value={form.name} onChange={(v) => setForm({ ...form, name: v })} placeholder="Ej. Cargador rápido 25W" /><InvField label="Código de barras" value={form.barcode} onChange={(v) => setForm({ ...form, barcode: v })} placeholder="Escanea o escribe el código" /><InvField label="SKU interno" value={form.sku} onChange={(v) => setForm({ ...form, sku: v })} placeholder="Ej. CG-25W" /><InvField label="Categoría" value={form.category} onChange={(v) => setForm({ ...form, category: v })} placeholder="Accesorios" /><InvField label="Precio de venta (COP) *" value={form.price} onChange={(v) => setForm({ ...form, price: v })} placeholder="0" type="number" /><InvField label="Existencia inicial *" value={form.stock} onChange={(v) => setForm({ ...form, stock: v })} placeholder="0" type="number" /><InvField label="Stock mínimo" value={form.min} onChange={(v) => setForm({ ...form, min: v })} placeholder="0" type="number" /><label className="text-sm font-medium">Imagen (opcional)<input type="file" accept="image/*" className="mt-1 block w-full text-xs" onChange={(e) => { const file = e.target.files?.[0]; if (file) setForm({ ...form, image: URL.createObjectURL(file) }); }} /></label></div>{form.image && <img src={form.image} alt="Vista previa" className="mt-4 size-24 rounded-xl object-cover" />}<div className="mt-6 flex justify-end gap-3"><Button variant="outline" onClick={() => setAdding(false)}>Cancelar</Button><Button onClick={save} className="bg-lime-400 font-bold text-slate-950 hover:bg-lime-300">Guardar producto</Button></div></div></div>}</> }
  */
}
function Cash({ cash, move }: any) { const [amount, setAmount] = useState(''); return <div className="grid gap-6 lg:grid-cols-[1.1fr_.9fr]"><Panel title="Caja principal · turno abierto"><p className="text-sm text-slate-500">Efectivo esperado actualmente</p><p className="mt-2 text-4xl font-black">{currency.format(cash)}</p><div className="mt-6 grid grid-cols-2 gap-3"><div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Ventas efectivo</p><b>{currency.format(684000)}</b></div><div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-500">Transferencias</p><b>{currency.format(240000)}</b></div></div></Panel><Panel title="Registrar movimiento"><input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Monto en COP" className="mb-3 h-11 w-full rounded-xl border px-3" /><div className="flex gap-3"><Button className="flex-1 bg-lime-400 text-slate-950 hover:bg-lime-300" onClick={() => { move(Number(amount)); setAmount(''); }}>Ingreso</Button><Button className="flex-1" variant="outline" onClick={() => { move(-Number(amount)); setAmount(''); }}>Egreso</Button></div><p className="mt-5 border-t pt-4 text-sm text-slate-500">Movimientos recientes: compra de empaques −$18.000 · fondo de caja +$50.000</p></Panel></div> }
function Reports({ products, repairs }: any) { return <><div className="mb-6"><h2 className="text-xl font-bold">Reportes</h2><p className="text-sm text-slate-500">Resumen operativo de la sucursal para este mes.</p></div><div className="grid gap-4 md:grid-cols-4"><Metric label="Ventas del mes" value="$ 18.640.000" note="+12,4% vs. mes anterior" icon={<TrendingUp />} /><Metric label="Ticket promedio" value="$ 69.800" note="267 ventas" icon={<ReceiptText />} /><Metric label="Utilidad estimada" value="$ 6.770.000" note="36,3% margen" icon={<CircleDollarSign />} /><Metric label="Reparaciones" value={String(repairs.length)} note="83% entregadas a tiempo" icon={<Wrench />} /></div><div className="mt-6 grid gap-6 lg:grid-cols-2"><Panel title="Productos con mayor rotación"><ol className="space-y-3">{products.slice(0, 5).map((p: Product, i: number) => <li key={p.id} className="flex justify-between border-b pb-2"><span>{i + 1}. {p.name}</span><b>{32 - i * 4} unidades</b></li>)}</ol></Panel><Panel title="Rendimiento de reparaciones"><div className="space-y-4"><Progress label="Entregadas a tiempo" value="83%" /><Progress label="Diagnóstico en menos de 24 h" value="76%" /><Progress label="Reparaciones con garantía" value="100%" /></div></Panel></div></> }
function Config({ notice, workers, setWorkers }: any) { const [form, setForm] = useState({ name: '', username: '', password: '', permissions: ['Punto de venta', 'Inventario', 'Caja y movimientos'] as Permission[] }); const sectionPermissions: { value: Permission; label: string; text: string }[] = [{ value: 'Punto de venta', label: 'Punto de venta', text: 'Escanear y cobrar' }, { value: 'Inventario', label: 'Inventario', text: 'Agregar productos' }, { value: 'Caja y movimientos', label: 'Caja y movimientos', text: 'Abrir caja y registrar movimientos' }, { value: 'Ventas', label: 'Ventas', text: 'Consultar comprobantes' }, { value: 'Reportes', label: 'Reportes', text: 'Ver resultados y ganancias' }]; const privatePermissions: { value: Permission; label: string; text: string }[] = [{ value: 'Ver costos y márgenes', label: 'Ver costos y márgenes', text: 'Costo, margen y rentabilidad por producto' }, { value: 'Ver indicadores financieros', label: 'Ver indicadores financieros', text: 'Capital del inventario, efectivo esperado y balances' }]; const toggle = (value: Permission) => setForm((old) => ({ ...old, permissions: old.permissions.includes(value) ? old.permissions.filter((item) => item !== value) : [...old.permissions, value] })); const saveWorker = () => { if (!form.name.trim() || !form.username.trim() || !form.password) { notice('Completa nombre, usuario y contraseña para crear el trabajador.'); return; } if (workers.some((worker: any) => worker.username.toLowerCase() === form.username.trim().toLowerCase())) { notice('Ese usuario ya existe. Elige otro nombre de usuario.'); return; } setWorkers((old: any[]) => [...old, { id: Date.now(), name: form.name.trim(), username: form.username.trim(), permissions: form.permissions }]); setForm({ name: '', username: '', password: '', permissions: ['Punto de venta', 'Inventario', 'Caja y movimientos'] }); notice('Trabajador creado con los permisos seleccionados.'); }; const permissionList = (items: any[]) => <div className="permissions-list">{items.map((permission) => <label key={permission.value}><Switch checked={form.permissions.includes(permission.value)} onCheckedChange={() => toggle(permission.value)} /><span><b>{permission.label}</b><small>{permission.text}</small></span></label>)}</div>; return <section className="settings-view"><div className="settings-heading"><div><h2>Configuración del propietario</h2><p>Crea cuentas de trabajadores y decide tanto las secciones como la información sensible que puede ver cada una.</p></div><span><ShieldCheck /> Propietario</span></div><div className="settings-grid"><Panel title="Crear trabajador"><div className="settings-form"><Field label="Nombre del trabajador" value={form.name} onChange={(value: string) => setForm({ ...form, name: value })} placeholder="Ej. Valentina Pérez" /><Field label="Usuario" value={form.username} onChange={(value: string) => setForm({ ...form, username: value })} placeholder="Ej. valentina" /><Field label="Contraseña" value={form.password} onChange={(value: string) => setForm({ ...form, password: value })} placeholder="Crea una contraseña" type="password" /><div><b className="settings-label">Secciones permitidas</b><p className="settings-help">Define en qué módulos podrá trabajar.</p>{permissionList(sectionPermissions)}</div><div><b className="settings-label">Información confidencial</b><p className="settings-help">Por seguridad, estas opciones empiezan desactivadas.</p>{permissionList(privatePermissions)}</div><Button onClick={saveWorker} className="settings-save"><UsersRound />Crear trabajador</Button></div></Panel><Panel title="Protección del trabajador"><div className="privacy-card"><LockKeyhole /><div><b>Acceso limitado por defecto</b><p>Puede vender, agregar productos y abrir caja, pero no verá costos, márgenes, capital en inventario ni balances del negocio.</p></div></div><p className="settings-help">El propietario puede habilitar cada dato sensible mediante las casillas de la izquierda cuando realmente lo necesite.</p></Panel></div><Panel title="Usuarios creados"><div className="settings-users"><div className="settings-user owner"><div><b>Propietario</b><small>Cuenta administradora · acceso total</small></div><span>Propietario</span></div>{workers.length ? workers.map((worker: any) => <div className="settings-user" key={worker.id}><div><b>{worker.name}</b><small>@{worker.username} · {worker.permissions.length} permisos asignados</small></div><span>Trabajador</span></div>) : <p className="settings-empty"><LockKeyhole />Aún no hay trabajadores creados. Usa el formulario para agregar el primero.</p>}</div></Panel></section> }
function Login({ onLogin, initialError = '', online = true }: { online?: boolean; onLogin: (user: any, cashShift?: any, sessionData?: any) => void; initialError?: string }) {
  const [mode, setMode] = useState<'loading' | 'login' | 'setup'>('loading'); const [setupProtected, setSetupProtected] = useState(false); const [setupToken, setSetupToken] = useState(''); const [name, setName] = useState(''); const [username, setUsername] = useState(''); const [password, setPassword] = useState(''); const [error, setError] = useState(initialError); const [busy, setBusy] = useState(false); const [recovering, setRecovering] = useState(false); const [recoveryEmail, setRecoveryEmail] = useState(''); const [recoveryCode, setRecoveryCode] = useState(''); const [recoveryPassword, setRecoveryPassword] = useState(''); const [recoveryMessage, setRecoveryMessage] = useState('');
  useEffect(() => { setError(initialError); }, [initialError]);
  useEffect(() => { if (!online) { setError('Conéctate con el servidor para iniciar sesión.'); return; } const businessCode = new URLSearchParams(window.location.search).get('business')?.trim() || ''; connectionRequest(`/api/auth${businessCode ? `?business=${encodeURIComponent(businessCode)}` : ''}`).then(r => r.json()).then(data => { setSetupProtected(Boolean(data.setupProtected)); setMode(data.initialized ? 'login' : 'setup'); if (data.accessStatus === 'suspended') setError('Tu acceso está suspendido. Actualiza tu método de pago o comunícate con DitaEssence para reactivarlo.'); }).catch(() => setError('No fue posible conectar con el acceso seguro.')); }, [online]);
  const submit = async (event: React.FormEvent) => { event.preventDefault(); setBusy(true); setError(''); try { const businessCode = typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('business')?.trim() || ''; const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mode === 'setup' ? { action: 'setup', setupToken, name, username, password } : { action: 'login', username, password, businessCode }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error); const sessionResponse = await fetch(`/api/auth${businessCode ? `?business=${encodeURIComponent(businessCode)}` : ''}`); const sessionData = sessionResponse.ok ? await sessionResponse.json() : data; onLogin(sessionData.user || data.user, sessionData.cashShift || data.cashShift, sessionData); } catch (reason: any) { setError(reason.message || 'No se pudo iniciar sesión.'); } finally { setBusy(false); } };
  const businessCode = typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('business')?.trim() || '';
  const requestRecovery = async () => { if (showTechDemoContactNotice()) return; setBusy(true); setRecoveryMessage(''); try { const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'request-recovery', businessCode, email: recoveryEmail }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error); setRecoveryMessage(data.simulated ? TECH_DEMO_CONTACT_NOTICE : data.message); } catch (reason: any) { setRecoveryMessage(reason.message || 'No fue posible iniciar la recuperación.'); } finally { setBusy(false); } };
  const confirmRecovery = async () => { setBusy(true); setRecoveryMessage(''); try { const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'confirm-recovery', businessCode, code: recoveryCode, password: recoveryPassword }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error); setUsername(data.username || ''); setPassword(''); setRecovering(false); setRecoveryMessage(''); setError('Contraseña actualizada. Ya puedes ingresar.'); } catch (reason: any) { setRecoveryMessage(reason.message || 'No fue posible cambiar la contraseña.'); } finally { setBusy(false); } };
  return <main className="auth-shell auth-shell-unified">
    <section className="auth-layout">
      <aside className="auth-showcase">
        <img className="auth-showcase-logo" src="/ditapos-logo-oficial.png" alt="DitaPOS" />
        <div className="auth-showcase-photo" aria-hidden="true"><img src="/pos-login.png" alt="" /></div>
        <div className="auth-showcase-copy">
          <span>DitaPOS Tech por Dita360</span>
          <h1>Control diario para vender y reparar con orden.</h1>
          <p>Inventario, ventas y órdenes de servicio en un solo lugar para manejar tu negocio con claridad.</p>
          <div className="auth-showcase-features"><b>Inventario</b><b>Ventas</b><b>Reparaciones</b><b>Reportes</b></div>
        </div>
      </aside>
      <form className="auth-card auth-card-unified" onSubmit={submit} autoComplete="off">
        <div className="auth-card-heading"><span>Acceso seguro</span><h2>{mode === 'setup' ? 'Activa tu acceso' : 'Ingreso'}</h2></div>
        <p className="auth-intro">{mode === 'setup' ? 'Activa el negocio y crea la cuenta del propietario. Esta cuenta tendrá acceso total.' : 'Ingresa con tu usuario y contraseña para continuar.'}</p>
        {mode === 'setup' && <><Field label="Nombre del propietario" value={name} onChange={setName} placeholder="Ej. Diego González" autoComplete="off" />{setupProtected && <NoAutofillField purpose="setup-token" label="Código de activación" value={setupToken} onChange={setSetupToken} placeholder="Código entregado con el sistema" />}</>}
        {mode === 'loading' ? <p className="auth-loading">{error || 'Preparando acceso…'}</p> : <>
          <NoAutofillField purpose="login-user" label="Usuario" value={username} onChange={setUsername} placeholder="Escribe tu usuario" />
          <NoAutofillField purpose="login-password" label="Contraseña" value={password} onChange={setPassword} placeholder="Escribe tu contraseña" type="password" />
          {error && <p className="auth-error">{error}</p>}
          <Button disabled={busy} type="submit" className="auth-submit">{busy ? 'Validando…' : mode === 'setup' ? 'Activar y crear propietario' : 'Iniciar sesión'}</Button>
          {mode === 'login' && <button type="button" className="auth-recovery-toggle" onClick={() => setRecovering(value => !value)}>Olvidé mi contraseña o usuario</button>}
          {recovering && <div className="auth-recovery-panel"><p>Te enviaremos al correo tu usuario y un código para cambiar la contraseña.</p><Field label="Correo registrado" value={recoveryEmail} onChange={setRecoveryEmail} placeholder="correo@negocio.com" type="email" /><Button type="button" disabled={busy} className="w-full" onClick={requestRecovery}>Enviar código</Button><Field label="Código recibido" value={recoveryCode} onChange={setRecoveryCode} placeholder="6 dígitos" /><NoAutofillField purpose="recovery-password" label="Nueva contraseña" value={recoveryPassword} onChange={setRecoveryPassword} placeholder="Mínimo 12 caracteres" type="password" /><Button type="button" disabled={busy} className="w-full" onClick={confirmRecovery}>Cambiar contraseña</Button>{recoveryMessage && <p className="auth-error">{recoveryMessage}</p>}</div>}
          <PwaInstallButton full />
          <div className="auth-security-foot"><span>♡ Seguridad SSL</span><span>☁ Sincronización en tiempo real</span></div>
        </>}
      </form>
    </section>
  </main>;
}
function Config2({ notice, setWorkers }: any) {
  const [form, setForm] = useState({ name: '', username: '', password: '', permissions: [accessVersion] as Permission[] }); const [saving, setSaving] = useState(false);
  const create = async () => { setSaving(true); try { const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create-worker', ...form }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error); setWorkers((old: any[]) => [...old, data.worker]); setForm({ name: '', username: '', password: '', permissions: [accessVersion] }); notice('Trabajador creado. Ya puede iniciar sesión con sus datos.'); } catch (reason: any) { notice(reason.message || 'No se pudo crear el trabajador.'); } finally { setSaving(false); } };
  return <div className="settings-form"><Field label="Nombre del trabajador" value={form.name} onChange={name => setForm({ ...form, name })} placeholder="Ej. Valentina Pérez" autoComplete="off" /><NoAutofillField purpose="worker-user" label="Usuario" value={form.username} onChange={username => setForm({ ...form, username })} placeholder="Ej. valentina" /><NoAutofillField purpose="worker-password" label="Contraseña" value={form.password} onChange={password => setForm({ ...form, password })} placeholder="Mínimo 12 caracteres" type="password" /><WorkerPermissionControls permissions={form.permissions} onChange={permissions=>setForm(old=>({...old,permissions}))} /><Button disabled={saving} onClick={create} className="settings-save"><UsersRound />{saving ? 'Creando…' : 'Crear trabajador'}</Button></div>;
}
function Config3({ notice, workers, setWorkers }: any) {
  const [selected, setSelected] = useState<any>(null); const [permissions, setPermissions] = useState<Permission[]>([]); const [name, setName] = useState(''); const [username, setUsername] = useState(''); const [password, setPassword] = useState(''); const [saving, setSaving] = useState(false);
  const options: { value: Permission; label: string; text: string }[] = [{ value: 'Punto de venta', label: 'Punto de venta', text: 'Escanear y cobrar' }, { value: 'Inventario', label: 'Inventario', text: 'Agregar productos' }, { value: 'Caja y movimientos', label: 'Caja y movimientos', text: 'Abrir caja' }, { value: 'Ventas', label: 'Ventas', text: 'Consultar comprobantes' }, { value: 'Reportes', label: 'Reportes', text: 'Ver resultados' }, { value: 'Exportar reportes', label: 'Exportar reportes', text: 'Descargar reportes con los datos autorizados' }, { value: 'Ver costos y márgenes', label: 'Ver costos y márgenes', text: 'Costo y margen por producto' }, { value: 'Ver indicadores financieros', label: 'Ver indicadores financieros', text: 'Capital y balances' }];
  const edit = (worker: any) => { setSelected(worker); setPermissions(worker.permissions || []); setName(worker.name); setUsername(worker.username); setPassword(''); };
  const toggle = (value: Permission) => setPermissions(old => old.includes(value) ? old.filter(item => item !== value) : [...old, value]);
  const save = async () => { if (!selected) return; setSaving(true); try { const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'update-worker', workerId: selected.id, name, username, password, permissions }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error); setWorkers((old: any[]) => old.map(worker => worker.id === selected.id ? { ...worker, name, username, permissions } : worker)); setSelected(null); notice(`Datos y permisos de ${name} guardados.`); } catch (reason: any) { notice(reason.message || 'No se pudieron guardar los cambios.'); } finally { setSaving(false); } };
  const remove = async () => { if (!selected || !confirm(`¿Eliminar a ${selected.name}? Esta acción no se puede deshacer.`)) return; const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete-worker', workerId: selected.id }) }); const data = await response.json(); if (!response.ok) return notice(data.error || 'No se pudo eliminar el trabajador.'); setWorkers((old: any[]) => old.filter(worker => worker.id !== selected.id)); notice(`Trabajador ${selected.name} eliminado.`); setSelected(null); };
  return <section className="settings-view"><div className="settings-heading"><div><h2>Configuración del propietario</h2><p>Selecciona un trabajador para revisar y guardar sus permisos reales.</p></div><span><ShieldCheck /> Propietario</span></div><div className="settings-grid"><Panel title="Trabajadores"><div className="settings-users">{workers.length ? workers.map((worker: any) => <div className="settings-user" key={worker.id}><div><b>{worker.name}</b><small>@{worker.username} · {worker.permissions.length} permisos</small></div><Button size="sm" className="settings-secondary" onClick={() => edit(worker)}>Editar permisos</Button></div>) : <p className="settings-empty"><LockKeyhole />No hay trabajadores. Crea el primero abajo.</p>}</div></Panel><Panel title={selected ? `Permisos de ${selected.name}` : 'Acceso protegido'}>{selected ? <><p className="settings-help">Estos cambios se guardan para el inicio de sesión de este trabajador.</p><div className="permissions-list">{options.map(option => <label key={option.value}><Switch checked={permissions.includes(option.value)} onCheckedChange={() => toggle(option.value)} /><span><b>{option.label}</b><small>{option.text}</small></span></label>)}</div><div className="mt-4 flex gap-2"><Button className="settings-secondary" onClick={() => setSelected(null)}>Cancelar</Button><Button disabled={saving} onClick={save} className="settings-save !mt-0">{saving ? 'Guardando…' : 'Guardar permisos'}</Button></div></> : <div className="privacy-card"><LockKeyhole /><div><b>Permisos persistentes</b><p>Las casillas de cada trabajador se guardan y se aplican en su siguiente inicio de sesión.</p></div></div>}</Panel></div><Panel title="Crear trabajador"><Config2 notice={notice} workers={workers} setWorkers={setWorkers} /></Panel></section>;
}
function OwnerAccount({ account, setAccount, notice }: any) {
  const [form, setForm] = useState({ name: account.name || '', username: account.username || '', currentPassword: '', newPassword: '', confirmPassword: '' }); const [saving, setSaving] = useState(false);
  const [showPassword,setShowPassword]=useState(false);
  const save = async (passwordChange:boolean) => { if (passwordChange && (!form.newPassword || form.newPassword && (form.newPassword.length<12 || form.newPassword.length>128 || form.newPassword!==form.confirmPassword))) return notice('Usa entre 12 y 128 caracteres y confirma la nueva contraseña.'); if ((!passwordChange && (!form.name.trim() || !form.username.trim())) || !form.currentPassword) return notice('Completa nombre, usuario y contraseña actual.'); setSaving(true); try { const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(passwordChange ? {action:'change-owner-password',currentPassword:form.currentPassword,newPassword:form.newPassword,confirmPassword:form.confirmPassword} : {action:'update-owner',name:form.name,username:form.username,currentPassword:form.currentPassword}) }); const data = await response.json(); if (!response.ok) throw new Error(data.error); if(data.user)setAccount((old: any) => ({ ...old, ...data.user })); setForm(old => ({ ...old, currentPassword: '', newPassword: '', confirmPassword:'' })); notice('Tu información se actualizó correctamente.'); } catch (error: any) { notice(error.message || 'No se pudo actualizar tu cuenta.'); } finally { setSaving(false); } };
  return <><Panel title="Mi cuenta"><div className="settings-form owner-account-form"><h3>Información personal</h3><div className="owner-account-grid"><Field label="Nombre" value={form.name} onChange={name => setForm({ ...form, name })} placeholder="Tu nombre" autoComplete="off" /><Field label="Usuario" value={form.username} onChange={username => setForm({ ...form, username })} placeholder="Tu usuario" autoComplete="off" /></div><Button variant="outline" disabled={saving} onClick={()=>void save(false)}>Guardar información personal</Button><h3>Seguridad de la cuenta</h3><div className="owner-account-grid"><NoAutofillField purpose="owner-current-password" label="Contraseña actual" value={form.currentPassword} onChange={currentPassword => setForm({ ...form, currentPassword })} placeholder="Escríbela para confirmar" type={showPassword ? "text" : "password"} /><NoAutofillField purpose="owner-new-password" label="Nueva contraseña" value={form.newPassword} onChange={newPassword => setForm({ ...form, newPassword })} placeholder="Entre 12 y 128 caracteres" type={showPassword ? "text" : "password"} /><NoAutofillField purpose="owner-confirm-password" label="Confirmar nueva contraseña" value={form.confirmPassword} onChange={confirmPassword=>setForm({...form,confirmPassword})} type={showPassword ? "text" : "password"} placeholder="Repite la nueva contraseña"/></div><label className="pos-setting-row"><span><b>Mostrar contraseñas</b></span><Switch checked={showPassword} onCheckedChange={setShowPassword}/></label><p className="settings-help">La contraseña actual debe escribirse manualmente para guardar cualquier cambio.</p><Button disabled={saving} className="settings-save" onClick={()=>void save(true)}><ShieldCheck />{saving ? 'Guardando…' : 'Cambiar contraseña'}</Button></div></Panel></>;
}
function DataBackup({ notice }: { notice: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const response = await fetch('/api/auth?resource=backup', { cache: 'no-store' });
      if (!response.ok) throw new Error((await response.json()).error || 'No se pudo crear el respaldo.');
      const blob = await response.blob();
      const disposition = response.headers.get('content-disposition') || '';
      const name = disposition.match(/filename="([^"]+)"/)?.[1] || `ditaessencepos-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
      const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url);
      notice('Exportación descargada. Guárdalo en un lugar seguro.');
    } catch (error: any) { notice(error.message || 'No se pudo descargar el respaldo.'); } finally { setBusy(false); }
  };
  return <Panel title="Exportación del negocio">
    <div className="backup-panel">
      <div className="backup-summary"><DatabaseBackup/><div><b>Datos de este negocio</b><p>Descarga una copia de consulta para uso administrativo. La recuperación de infraestructura se gestiona por separado.</p></div></div>
      <Button disabled={busy} className="backup-download" onClick={download}><Download/>{busy ? 'Procesando…' : 'Descargar datos del negocio'}</Button>
      <p className="settings-help">La restauración desde Configuración está deshabilitada para proteger los historiales de ventas, caja y auditoría.</p>
    </div>
  </Panel>;
}
function ReceiptSettingsPanel({ value, onSave, notice, mode = "print" }: { mode?:"print"|"business"|"service"; value: ReceiptSettings; onSave: (value: ReceiptSettings) => void; notice: (message: string) => void }) {
  const { businessName, phone, address, thankYou, warranty, repairWarranty, email, taxId, paper, logo } = value;
  const receiptFields = useMemo(() => ({ businessName, phone, address, thankYou, warranty, repairWarranty, email, taxId, paper, logo }), [businessName, phone, address, thankYou, warranty, repairWarranty, email, taxId, paper, logo]);
  const [form, setForm] = useState(receiptFields);
  useEffect(() => setForm(receiptFields), [receiptFields]);
  const preview=useRef<HTMLDivElement>(null);
  const printSample=()=>{
    const sample=preview.current;
    if(!sample)return;
    const frame=document.createElement('iframe');
    frame.title='Impresión de prueba';
    frame.style.cssText='position:fixed;width:0;height:0;border:0';
    document.body.appendChild(frame);
    const target=frame.contentWindow;
    const doc=frame.contentDocument;
    if(!target||!doc){frame.remove();return;}
    const style=doc.createElement('style');
    const width=form.paper==='58mm'?'50mm':form.paper==='80mm'?'72mm':'180mm';
    style.textContent='body{margin:0 auto;padding:3mm;color:#111;font:12px system-ui;width:'+width+'} img{display:block;max-width:28mm;max-height:18mm} span,b,small{display:block;margin:.3em 0} hr{border:0;border-top:1px dashed #777}';
    doc.head.appendChild(style);
    doc.body.appendChild(doc.importNode(sample,true));
    target.addEventListener('afterprint',()=>frame.remove(),{once:true});
    void Promise.all(Array.from(doc.images,image=>image.decode().catch(()=>undefined))).then(()=>target.print());
  };
  const save = () => {
    const next = normalizeReceiptSettings({ ...value, ...form });
    onSave(next);
    notice('Cambios listos para guardar.');
  };
  if(mode==="service") return <Panel title="Garantía de reparaciones"><label className="receipt-settings-message">Condiciones del servicio técnico<textarea value={form.repairWarranty} onChange={event=>setForm({...form,repairWarranty:event.target.value})} rows={5}/></label><p className="settings-help">La garantía comercial de productos se configura en Comprobantes e impresión.</p><Button className="settings-save" onClick={save}>Guardar condiciones</Button></Panel>;
  if(mode==="business") return <Panel title="Datos generales"><div className="receipt-settings-grid">
    <Field label="Nombre comercial" value={form.businessName} onChange={businessName=>setForm({...form,businessName})}/>
    <Field label="Teléfono" value={form.phone} onChange={phone=>setForm({...form,phone})}/>
    <Field label="Dirección" value={form.address} onChange={address=>setForm({...form,address})}/>
    <Field label="Correo" type="email" value={form.email} onChange={email=>setForm({...form,email})}/>
    <Field label="NIT (opcional)" value={form.taxId} onChange={taxId=>setForm({...form,taxId})}/>
          <label>Logotipo del negocio <input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
        const file = event.target.files?.[0];
        if (!file) return;
        if (file.size > 250000 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
          event.target.setCustomValidity('Selecciona una imagen PNG, JPG o WebP de hasta 250 KB.');
          event.target.reportValidity();
          event.target.setCustomValidity('');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => setForm(current => ({...current, logo: String(reader.result)}));
        reader.readAsDataURL(file);
      }}/></label>
      {form.logo && <Button variant="outline" onClick={() => setForm({...form, logo: ''})}>Quitar logotipo</Button>}

    </div><Button className="settings-save" onClick={()=>{if(form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()))return notice('Ingresa un correo válido.');if(form.phone.trim() && (!/^[+0-9 ().-]+$/.test(form.phone)||form.phone.replace(/\D/g,'').length<7||form.phone.replace(/\D/g,'').length>15))return notice('Ingresa un teléfono de 7 a 15 dígitos.');if(form.taxId.trim()&&!/^\d{3,15}(?:-\d)?$/.test(form.taxId.trim()))return notice('Ingresa el NIT con dígitos y un dígito de verificación opcional.');save();}}>Guardar datos del negocio</Button></Panel>;
  return <Panel title="Comprobante de venta"><div className="settings-receipt-layout"><div><div className="receipt-settings-grid">
      <Field label="Mensaje de agradecimiento" value={form.thankYou} onChange={thankYou=>setForm({...form,thankYou})}/>
      <label className="receipt-format-field">Formato de impresión<select value={form.paper} onChange={event => setForm({...form, paper: event.target.value as typeof form.paper})}><option value="58mm">Térmico · 58 mm</option><option value="80mm">Térmico · 80 mm</option><option value="A4">Papel A4</option></select></label>
    </div><label className="receipt-settings-message">Garantía comercial de productos<textarea value={form.warranty} onChange={event=>setForm({...form,warranty:event.target.value})} rows={5}/></label></div><div><div ref={preview} className="receipt-settings-preview settings-paper" data-paper={form.paper}>{isTechDemoDocument() && <strong className="tech-demo-stamp">{TECH_DEMO_STAMP}</strong>}<small>COMPROBANTE DE PRUEBA</small>{form.logo && <img src={form.logo} alt="" style={{maxHeight:"3rem",maxWidth:"7rem"}}/>}<b>{form.businessName || DEFAULT_RECEIPT_SETTINGS.businessName}</b>{form.address && <span>{form.address}</span>}{form.phone && <span>Tel. {demoDocumentPhone(form.phone)}</span>}{form.email && <span>{demoDocumentEmail(form.email)}</span>}{form.taxId && <span>NIT {form.taxId}</span>}<hr/><span>Producto de ejemplo · 1 × $25.000</span><b>Total · $25.000</b><span>Pago de ejemplo · Efectivo</span><hr/><span>{form.thankYou}</span>{form.warranty && <span>{form.warranty}</span>}</div><Button variant="outline" className="settings-secondary" onClick={printSample}>Imprimir comprobante de prueba</Button><Button className="settings-save" onClick={save}><ReceiptText/>Guardar preferencias del comprobante</Button></div></div></Panel>;
}

const workerPermissionTemplates: Record<string,Permission[]> = {
  Cajero:['Punto de venta','Caja y movimientos'],
  Vendedor:['Punto de venta','Ventas'],
  Técnico:[accessVersion,'Órdenes de servicio','Procesar reparaciones','Finalizar reparaciones','Gestionar repuestos de inventario'],
  'Encargado de inventario':['Inventario','Consultar movimientos de inventario'],
  'Administrador limitado':['Punto de venta','Inventario','Ventas','Órdenes de servicio','Reportes'],
};

function AdminAccess({notice}:{notice:(message:string)=>void}) {
  type Session = {reference:string;name:string;username:string;current:boolean;created_at:string;expires_at:string;device_label:string|null};
  type Activity = {id:number;actor_id:number;target_id:number;action:string;created_at:string};
  const [data,setData]=useState<{sessions:Session[];activity:Activity[]}>();
  const [date,setDate]=useState('');
  const [actor,setActor]=useState('');
  const [action,setAction]=useState('');
  const visible=data?.activity.filter(item=>(!date || new Date(item.created_at).toLocaleDateString('sv-SE',{timeZone:'America/Bogota'})===date)&&(!actor || String(item.actor_id)===actor)&&(!action || item.action===action));
  async function load() {
    const response=await fetch('/api/auth?resource=admin-access',{cache:'no-store'});
    if(!response.ok) throw new Error('No se pudo consultar el registro de accesos.');
    setData(await response.json() as NonNullable<typeof data>);
  }
  useEffect(()=>{void load().catch(error=>notice(error.message));},[]);
  async function revoke(reference:string) {
    try {
      const response=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'revoke-session',reference})});
      if(!response.ok) throw new Error('No se pudo revocar esa sesión.');
      await load();
      notice('Sesión revocada.');
    } catch(error) {notice(error instanceof Error?error.message:'No se pudo revocar la sesión.');}
  }
  return <>
    <Panel title="Sesiones activas"><p className="settings-help">La revocación se comprueba en el servidor. El dispositivo sin conexión recibe el cambio al reconectar.</p>
    {!data && <p role="status">Cargando sesiones…</p>}{data?.sessions.length===0 && <p>No hay sesiones activas.</p>}{data?.sessions.map(session=><div className="settings-user" key={session.reference}><div><b>{session.name}</b><small>@{session.username} · {session.device_label || "Dispositivo no identificado"} · {new Date(session.created_at).toLocaleString('es-CO')}</small></div>{session.current?<span>Sesión actual</span>:<Button variant="outline" onClick={()=>void revoke(session.reference)}>Revocar</Button>}</div>)}</Panel>
    <Panel title="Actividad administrativa"><div className="settings-form settings-audit-filters"><label>Fecha <input type="date" value={date} onChange={event=>setDate(event.target.value)}/></label><label>Responsable<select value={actor} onChange={event=>setActor(event.target.value)}><option value="">Todos</option>{[...new Set(data?.activity.map(item=>item.actor_id))].map(id=><option key={id}>{id}</option>)}</select></label><label>Acción<select value={action} onChange={event=>setAction(event.target.value)}><option value="">Todas</option>{[...new Set(data?.activity.map(item=>item.action))].map(type=><option key={type}>{type}</option>)}</select></label></div>{visible?.length===0 && <p>Sin actividad para estos filtros.</p>}{visible?.map(item=><div className="settings-user" key={item.id}><div><b>{item.action}</b><small>Responsable {item.actor_id} · Referencia {item.target_id}</small></div><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('es-CO')}</time></div>)}</Panel>
  </>;
}

function ServiceDefaults({notice}:{notice:(message:string)=>void}) {
  const [value,setValue]=useState('');
  useEffect(()=>{
    const request=new AbortController();
    fetch('/api/auth?resource=service-settings',{cache:'no-store',signal:request.signal}).then(async response=>{
      if(!response.ok)return;
      const data=await response.json() as {settings?:{technician_commission_percent:number}};
      if(!request.signal.aborted && data.settings)setValue(String(data.settings.technician_commission_percent));
    }).catch(()=>{});
    return ()=>request.abort();
  },[]);
  return <Panel title="Valores predeterminados para nuevos técnicos"><form className="settings-form" onSubmit={async event=>{
    event.preventDefault();
    try {
      const response=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'save-service-settings',technicianCommissionPercent:Number(value)})});
      notice(response.ok?'Comisión predeterminada guardada.':'No se pudo guardar la comisión predeterminada.');
    } catch {notice('No se pudo guardar la comisión predeterminada.');}
  }}><label>Comisión inicial (%) <input type="number" min="0" max="100" step="0.01" value={value} required onChange={event=>setValue(event.target.value)}/></label><p className="settings-help">Se aplica al crear nuevos técnicos. Las comisiones individuales se pueden ajustar después.</p><Button type="submit" className="settings-save">Guardar valor predeterminado</Button></form></Panel>;
}

const permissionGroups: [string, Permission[]][] = [
 ['Punto de venta',['Punto de venta','Aplicar descuentos en ventas']],
 ['Inventario',['Inventario','Editar productos','Editar costos y precios','Recibir mercancía','Ajustar existencias','Archivar productos','Consultar movimientos de inventario','Importar inventario','Exportar inventario']],
 ['Caja y movimientos',['Caja y movimientos','Abrir caja','Cerrar caja','Registrar movimientos de caja']],
 ['Ventas',['Ventas','Anular ventas']],
 ['Órdenes y servicio técnico',['Órdenes de servicio','Crear órdenes de servicio','Procesar reparaciones','Definir valores de reparación','Registrar repuestos comprados','Gestionar repuestos de inventario','Cambiar estado de órdenes','Finalizar reparaciones','Entregar equipos','Registrar pagos de reparaciones']],
 ['Devoluciones',['Devoluciones y ajustes','Registrar devoluciones']],
 ['Reportes',['Reportes','Exportar reportes']],
 ['Datos financieros',['Ver costos y márgenes','Ver indicadores financieros']],
];

const teamPermissionDescriptions: Partial<Record<Permission,string>> = {
  'Órdenes de servicio':'Consulta órdenes, agenda y estado de los equipos.',
  'Crear órdenes de servicio':'Registra la recepción de equipos y la fecha prometida.',
  'Procesar reparaciones':'Asigna un técnico y guarda el diagnóstico y el trabajo realizado.',
  'Definir valores de reparación':'Asigna el estimado al recibir un equipo o el valor definitivo al procesarlo.',
  'Registrar repuestos comprados':'Registra los costos de compras específicas para la orden.',
  'Gestionar repuestos de inventario':'Registra consumos y devoluciones físicas de piezas del inventario.',
  'Cambiar estado de órdenes':'Actualiza el seguimiento de la orden.',
  'Finalizar reparaciones':'Deja listo el equipo después de registrar el trabajo y el valor final.',
  'Entregar equipos':'Registra la salida del equipo. Si queda saldo, requiere permiso para cobrarlo.',
  'Registrar pagos de reparaciones':'Registra abonos y saldos de las reparaciones.',
  'Registrar devoluciones':'Registra reembolsos, incluidos los asociados a garantías.',
  'Editar costos y precios':'Permite ver y editar los costos y precios desde Inventario.',
  'Ver costos y márgenes':'Permite consultar costos y rentabilidad en los módulos a los que tiene acceso.',
  'Ver indicadores financieros':'Permite consultar indicadores financieros en los módulos autorizados.',
};

function WorkerPermissionControls({ permissions, onChange }: { permissions:Permission[]; onChange:(permissions:Permission[])=>void }) {
  return <>
    <label>Plantilla de permisos<select value="" onChange={event=>{
      const template=workerPermissionTemplates[event.target.value];
      if (template) onChange(editablePermissions(template) as Permission[]);
    }}><option value="">Elegir perfil</option>{Object.keys(workerPermissionTemplates).map(name=><option key={name}>{name}</option>)}</select></label>
    <p className="settings-help">Habilita el módulo y elige las operaciones que podrá realizar.</p>
    <div className="settings-permission-groups">{permissionGroups.map(([name,group])=><details key={name} className="settings-disclosure">
      <summary>{name} · {group.filter(right=>permissions.includes(right)).length}/{group.length}</summary>
      <div className="permissions-list">{group.map(right=>{
        const parent=missingPermissionParent(right,permissions);
        return <label key={right}>
          <Switch aria-label={right} disabled={Boolean(parent)} checked={permissions.includes(right)} onCheckedChange={checked=>onChange(checked?[...permissions,right]:dependentPermissions(permissions,right) as Permission[])} />
          <span><b>{right}</b>{parent?<small>Requiere {parent}</small>:teamPermissionDescriptions[right]&&<small>{teamPermissionDescriptions[right]}</small>}</span>
        </label>;
      })}</div>
    </details>)}</div>
  </>;
}

function Config4({ initialSection, settingsStatus, account, setAccount, notice, workers, setWorkers, receiptSettings, setReceiptSettings }: any) {
  const sections = ['Mi negocio','Mi cuenta','Equipo y permisos','Punto de venta y caja','Servicio técnico','Comprobantes e impresión','Seguridad y respaldos','Preferencias de notificaciones'] as const;
  const [section,setSection]=useState<typeof sections[number]>(initialSection);
  const [directory,setDirectory]=useState<{id:number;name:string}[]>([]);
  useEffect(()=>{
    if(section!=='Equipo y permisos') return;
    const controller=new AbortController();
    fetch('/api/auth?resource=employees',{cache:'no-store',signal:controller.signal}).then(async response=>{
      if(response.ok) setDirectory((await response.json() as {employees:{id:number;name:string}[]}).employees);
    }).catch(()=>{});
    return ()=>controller.abort();
  },[section]);
  const [worker, setWorker] = useState<any>(null); const [form, setForm] = useState({ name:'', username:'', password:'', permissions: [] as Permission[] }); const [saving, setSaving] = useState(false);
  const select=(item:any)=>{setWorker(item);setForm({name:item.name,username:item.username,password:'',permissions:editablePermissions(item.permissions || []) as Permission[]});};
  const save=async()=>{if(!worker)return;setSaving(true);try{const response=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'update-worker',workerId:worker.id,...form})});const data=await response.json();if(!response.ok)throw new Error(data.error);setWorkers((old:any[])=>old.map(item=>item.id===worker.id?{...item,...data.worker}:item));notice('Datos y permisos guardados.');setWorker(null)}catch(error:any){notice(error.message)}finally{setSaving(false)}};
  const manageAccess=async(action:string,employeeId?:number|null)=>{
    if(!worker)return;
    if(action==='delete-worker'&&!confirm('¿Desactivar el acceso y cerrar las sesiones de esta cuenta?'))return;
    try {
      const response=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,workerId:worker.id,employeeId})});
      const result=await response.json() as {error?:string;disabledAt?:string|null};
      if(!response.ok) throw new Error(result.error || 'No se pudo guardar el acceso.');
      const changes=action==='link-worker'?{employee_id:employeeId}:action==='revoke-worker-sessions'?{}:{disabled_at:result.disabledAt};
      setWorkers((all:any[])=>all.map(item=>item.id===worker.id?{...item,...changes}:item));
      setWorker({...worker,...changes});
      notice(action==='revoke-worker-sessions'?'Sesiones revocadas. Los equipos sin conexión aplicarán el cambio al reconectar.':'Acceso actualizado.');
    } catch(error) {notice(error instanceof Error ? error.message : 'No se pudo guardar el acceso.');}
  };
  return <section className="settings-view"><div className="settings-heading"><div><h2>Configuración</h2><p>Administra tu cuenta, las preferencias de comprobantes, los accesos del equipo y los respaldos del negocio.</p></div><span><ShieldCheck/>Propietario</span></div><nav className="business-report-tabs" aria-label="Apartados de configuración">{sections.map(item=><button key={item} type="button" aria-current={section===item?"page":undefined} onClick={()=>setSection(item)}>{item}</button>)}</nav>{settingsStatus && <p role="status" className="settings-help">{settingsStatus}</p>}{section==="Preferencias de notificaciones" && <Panel title="Notificaciones"><NotificationSettings/></Panel>}{section==="Mi cuenta" && <OwnerAccount account={account} setAccount={setAccount} notice={notice}/>}<div hidden={section!=="Punto de venta y caja"}><Panel title="Configuración del punto de venta">
      <label className="pos-setting-row">
        <span>
          <b id="cash-calculator-label">Calculadora de cambio en efectivo</b>
          <small id="cash-calculator-help">Muestra el cambio o el dinero faltante al ingresar el efectivo recibido durante el cobro.</small>
        </span>
        <Switch checked={receiptSettings.cashCalculator} aria-labelledby="cash-calculator-label" aria-describedby="cash-calculator-help" onCheckedChange={cashCalculator => setReceiptSettings((current: ReceiptSettings) => ({ ...current, cashCalculator }))} />
      </label>
    </Panel><Panel title="Política de precios">
      <div className="settings-price-options">
        <div className="pos-setting-row">
          <span><b id="price-permission-label">Exigir permiso para aplicar descuentos</b><small id="price-permission-help">Solo las cuentas autorizadas podrán aplicar descuentos o ajustar precios.</small></span>
          <Switch checked={receiptSettings.restrictPriceEdits} aria-labelledby="price-permission-label" aria-describedby="price-permission-help" onCheckedChange={restrictPriceEdits=>setReceiptSettings((old:ReceiptSettings)=>({...old,restrictPriceEdits}))}/>
        </div>
        <div className="pos-setting-row">
          <span><label htmlFor="max-discount">Descuento máximo permitido</label><small id="max-discount-help">Establece el porcentaje máximo de descuento.</small></span>
          <span className="settings-percent-field"><input id="max-discount" aria-describedby="max-discount-help max-discount-unit" type="number" min="0" max="100" value={receiptSettings.maxDiscountPercent} onChange={event=>{const maxDiscountPercent=Math.min(100,Math.max(0,Number(event.target.value)));setReceiptSettings((old:ReceiptSettings)=>({...old,maxDiscountPercent}));}}/><span id="max-discount-unit">%</span></span>
        </div>
        <div className="pos-setting-row">
          <span><b id="below-cost-label">Bloquear ventas por debajo del costo</b><small id="below-cost-help">El aviso al cajero no muestra el costo del producto.</small></span>
          <Switch checked={receiptSettings.blockBelowCost} aria-labelledby="below-cost-label" aria-describedby="below-cost-help" onCheckedChange={blockBelowCost=>setReceiptSettings((old:ReceiptSettings)=>({...old,blockBelowCost}))}/>
        </div>
      </div>
      <p className="settings-help">Los cambios se guardan automáticamente.</p>
    </Panel><Panel title="Configuración de caja y movimientos">
      <label className="pos-setting-row">
        <span><b id="blind-cash-label">Cierre de caja ciego</b><small id="blind-cash-help">Oculta el efectivo esperado a trabajadores de caja sin permiso de indicadores financieros.</small></span>
        <Switch checked={receiptSettings.blindCashClose} aria-labelledby="blind-cash-label" aria-describedby="blind-cash-help" onCheckedChange={blindCashClose => setReceiptSettings((current: ReceiptSettings) => ({ ...current, blindCashClose }))} />
      </label>
    </Panel></div>{(section==="Mi negocio" || section==="Comprobantes e impresión") && <ReceiptSettingsPanel key={section} mode={section==="Mi negocio"?"business":"print"} value={receiptSettings} onSave={setReceiptSettings} notice={notice}/>} {section==="Servicio técnico" && <><ServiceDefaults notice={notice}/><ReceiptSettingsPanel mode="service" value={receiptSettings} onSave={setReceiptSettings} notice={notice}/></>} {section==="Seguridad y respaldos" && <><AdminAccess notice={notice}/><DataBackup notice={notice}/></>}<div hidden={section!=="Equipo y permisos"}><EmployeesPanel notice={notice} workers={workers}/><div className="settings-team-accounts"><Panel title="Cuentas de acceso"><div className="settings-users">{workers.map((item:any)=><div className="settings-user" key={item.id}><div><b>{item.name}</b><small>@{item.username} · {item.disabled_at?"Desactivado":"Activo"}</small></div><Button className="settings-secondary" size="sm" onClick={()=>select(item)}>Editar</Button></div>)}</div></Panel>{worker && <Panel title={`Permisos de ${worker.name}`}>{worker?<div className="settings-form"><Field label="Nombre" value={form.name} onChange={name=>setForm({...form,name})}/><Field label="Usuario" value={form.username} onChange={username=>setForm({...form,username})}/><NoAutofillField purpose="edit-worker-password" label="Nueva contraseña" value={form.password} onChange={password=>setForm({...form,password})} placeholder="Déjala vacía para conservarla" type="password"/><label>Trabajador vinculado <select value={worker.employee_id ?? ""} onChange={event=>void manageAccess("link-worker",event.target.value?Number(event.target.value):null)}><option value="">Sin vínculo</option>{directory.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label><WorkerPermissionControls permissions={form.permissions} onChange={permissions=>setForm(old=>({...old,permissions}))} /><div className="mt-4 flex flex-wrap gap-2"><Button className="settings-secondary" onClick={()=>setWorker(null)}>Cancelar</Button><Button variant={worker.disabled_at?"outline":"destructive"} onClick={()=>void manageAccess(worker.disabled_at?"reactivate-worker":"delete-worker")}>{worker.disabled_at?"Reactivar acceso":"Desactivar acceso"}</Button><Button variant="outline" onClick={()=>void manageAccess("revoke-worker-sessions")}>Revocar sesiones</Button><Button disabled={saving} className="settings-save !mt-0" onClick={save}>{saving?'Guardando…':'Guardar cambios'}</Button></div></div>:<div className="privacy-card"><LockKeyhole/><div><b>Elige una cuenta</b><p>Podrás modificar su nombre, usuario, contraseña y permisos.</p></div></div>}</Panel>}</div><p className="settings-help">El propietario conserva la administración de comisiones, pagos a técnicos, notificaciones y condiciones de garantía. Las devoluciones de garantías requieren el permiso Registrar devoluciones.</p><details className="settings-disclosure"><summary>Crear cuenta de acceso</summary><Config2 notice={notice} setWorkers={setWorkers}/></details></div></section>;
}
function RepairModal({ form, setForm, close, save }: any) { const field = (key: string, label: string, placeholder: string) => <label className="block text-sm font-medium">{label}<input value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} placeholder={placeholder} className="mt-1 h-10 w-full rounded-lg border px-3 font-normal" /></label>; return <div className="fixed inset-0 z-30 grid place-items-center bg-slate-950/40 p-4"><div className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-xl"><div className="mb-5 flex justify-between"><div><h2 className="text-xl font-bold">Nueva reparación</h2><p className="text-sm text-slate-500">Recibe el equipo y registra el anticipo.</p></div><button onClick={close}><X /></button></div><div className="grid gap-3 sm:grid-cols-2">{field('customer', 'Cliente *', 'Nombre completo')}{field('phone', 'Teléfono', '300 000 0000')}{field('device', 'Equipo *', 'Marca y modelo')}{field('deposit', 'Anticipo', '0')}</div><label className="mt-3 block text-sm font-medium">Falla reportada *<textarea value={form.problem} onChange={(e) => setForm({ ...form, problem: e.target.value })} className="mt-1 min-h-24 w-full rounded-lg border p-3 font-normal" placeholder="Detalle de la falla, accesorios entregados y estado físico" /></label><div className="mt-5 flex justify-end gap-3"><Button variant="outline" onClick={close}>Cancelar</Button><Button onClick={save} className="bg-lime-400 font-bold text-slate-950 hover:bg-lime-300">Crear orden</Button></div></div></div> }
function Panel({ title, children }: { title: string; children: ReactNode }) { return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-4 text-base font-bold">{title}</h2>{children}</section> }
function Metric({ label, value, note, icon }: { label: string; value: string; note: string; icon: ReactNode }) { return <section className="flex gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="grid size-10 place-items-center rounded-xl bg-lime-100 text-lime-700">{icon}</div><div><p className="text-sm text-slate-500">{label}</p><b className="text-xl">{value}</b><p className="text-xs text-slate-400">{note}</p></div></section> }
function Action({ label, text, icon, go }: any) { return <button onClick={go} className="flex items-center gap-3 rounded-xl border p-4 text-left hover:border-lime-400"><div className="text-lime-700">{icon}</div><div><b>{label}</b><p className="text-xs text-slate-500">{text}</p></div><ChevronRight className="ml-auto size-4" /></button> }
function Status({ value }: { value: string }) { const map: any = { 'Recibido': 'bg-slate-100 text-slate-700', 'Diagnóstico': 'bg-sky-100 text-sky-700', 'En reparación': 'bg-amber-100 text-amber-700', 'Listo': 'bg-lime-100 text-lime-700' }; return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${map[value]}`}>{value}</span> }
function Progress({ label, value }: { label: string; value: string }) { return <div><div className="mb-1 flex justify-between text-sm"><span>{label}</span><b>{value}</b></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-lime-400" style={{ width: value }} /></div></div> }
function Field({ label, value, onChange, placeholder, type = 'text', autoComplete }: { label: string; value: string; onChange?: (value: string) => void; placeholder?: string; type?: string; autoComplete?: string }) { return <label className="mb-3 block text-sm font-medium">{label}<input type={type} value={value} onChange={(event) => onChange?.(event.target.value)} placeholder={placeholder} autoComplete={autoComplete} className="mt-1 h-10 w-full rounded-lg border px-3 font-normal" /></label> }
function NoAutofillField({ purpose, label, value, onChange, placeholder, type = 'text' }: { purpose: string; label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: string }) { const [ready, setReady] = useState(false); const activate = () => { if (!ready) { setReady(true); onChange(''); } }; return <label className="mb-3 block text-sm font-medium">{label}<input name={`manual-${purpose}`} type={type} value={value} readOnly={!ready} onPointerDown={activate} onFocus={activate} onChange={event => onChange(event.target.value)} placeholder={placeholder} autoComplete="off" data-1p-ignore="true" data-lpignore="true" data-form-type="other" className="mt-1 h-10 w-full rounded-lg border px-3 font-normal" /></label> }
function InvField({ label, value, onChange, placeholder, type = 'text' }: { label: string; value: string; onChange: (value: string) => void; placeholder: string; type?: string }) { return <label className="text-sm font-medium">{label}<input type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="mt-1 h-10 w-full rounded-lg border px-3 font-normal" /></label> }
function EmployeesPanel({ notice,workers=[] }: { notice: (message: string) => void; workers?:any[] }) { const [formOpen,setFormOpen]=useState(false); const [employees,setEmployees]=useState<any[]>([]),[form,setForm]=useState<any>({name:'',phone:'',document:'',position:'',isTechnician:false}),[editing,setEditing]=useState<any>(null),[saving,setSaving]=useState(false); const load=()=>fetch('/api/auth?resource=employees',{cache:'no-store'}).then(r=>r.json()).then(d=>setEmployees(d.employees||[])).catch(()=>{}); useEffect(()=>{void load()},[]); const save=async()=>{if(!form.name.trim())return notice('Escribe el nombre del trabajador.');setSaving(true);try{const action=editing?'update-employee':'create-employee';const r=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,employeeId:editing?.id,...form})});const d=await r.json();if(!r.ok)throw new Error(d.error);notice(editing?'Trabajador actualizado.':'Trabajador agregado.');setForm({name:'',phone:'',document:'',position:'',isTechnician:false});setEditing(null);setFormOpen(false);await load()}catch(e:any){notice(e.message)}finally{setSaving(false)}}; const remove=async(item:any)=>{if(item.active && !confirm(`¿Desactivar a ${item.name}? Su historial se conserva.`))return;const r=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:item.active?'delete-employee':'reactivate-employee',employeeId:item.id})});if(r.ok){notice(item.active?'Trabajador desactivado.':'Trabajador reactivado.');void load()}}; return <Panel title="Trabajadores del negocio"><p className="settings-help">Estos datos son independientes de los usuarios de acceso. Los trabajadores marcados como técnicos aparecerán en Órdenes de servicio.</p><div className="settings-users">{employees.map(item=><div className="settings-user" key={item.id}><div><b>{item.name}</b><small>{item.position||'Sin cargo'} · {item.phone||'Sin teléfono'} {item.is_technician?'· Técnico':''} · {item.active?'Activo':'Inactivo'} · {workers.some(worker=>String(worker.employee_id)===String(item.id)&&!worker.disabled_at)?'Con acceso':'Sin acceso activo'}</small></div><div className="flex gap-2"><Button size="sm" className="settings-secondary" onClick={()=>{setEditing(item);setFormOpen(true);setForm({name:item.name,phone:item.phone||'',document:item.document||'',position:item.position||'',isTechnician:Boolean(item.is_technician)})}}>Editar</Button><Button size="sm" variant={item.active?"destructive":"outline"} onClick={()=>void remove(item)}>{item.active?"Desactivar":"Reactivar"}</Button></div></div>)}</div><Button variant="outline" onClick={()=>{setEditing(null);setForm({name:"",phone:"",document:"",position:"",isTechnician:false});setFormOpen(true);}}>Agregar trabajador</Button>{formOpen && <div className="settings-form"><div className="owner-account-grid"><Field label="Nombre completo" value={form.name} onChange={name=>setForm({...form,name})} placeholder="Ej. Carlos Pérez"/><Field label="Teléfono" value={form.phone} onChange={phone=>setForm({...form,phone})} placeholder="315 000 0000"/><Field label="Documento" value={form.document} onChange={document=>setForm({...form,document})} placeholder="Opcional"/><label className="text-sm font-medium">Cargo o función<select value={form.position} onChange={e=>setForm({...form,position:e.target.value})} className="mt-1 h-10 w-full rounded-lg border px-3 font-normal"><option value="">Selecciona un cargo</option><option>Técnico</option><option>Domiciliario</option><option>Caja</option><option>Vendedor</option><option>Administrador</option><option>Varios</option></select></label></div><label className="flex items-center gap-2 text-sm"><Switch checked={form.isTechnician} onCheckedChange={isTechnician => setForm({ ...form, isTechnician })} /><span>Puede realizar reparaciones</span></label><div className="flex gap-2"><Button disabled={saving} onClick={save}>{editing?'Guardar cambios':'Agregar trabajador'}</Button>{<Button variant="outline" onClick={()=>{setEditing(null);setFormOpen(false);setForm({name:'',phone:'',document:'',position:'',isTechnician:false})}}>Cancelar</Button>}</div></div>}</Panel>; }
