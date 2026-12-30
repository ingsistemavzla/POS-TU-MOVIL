export const OFFLINE_SALES_KEY = 'tm_pos_pending_sales';
export const PENDING_CART_LOCK_KEY = 'tm_pos_pending_cart_lock';
export const PENDING_SALE_NOTICE =
  'Venta pendiente de confirmación. No vuelvas a cobrarla';
export const UNCONFIRMED_LOCAL_SALE_NOTICE =
  'No se pudo confirmar la venta ni guardarla en este equipo. Verifica el historial antes de volver a cobrar';

export type PendingSalesStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
};

export type PendingSaleRecord = {
  pendingSaleId?: string;
  saleParams?: {
    p_company_id?: string | null;
    p_store_id?: string | null;
    p_cashier_id?: string | null;
    [key: string]: unknown;
  };
  cartSnapshot?: unknown[];
  customer?: unknown;
  createdAt?: string;
  store_id?: string | null;
  total_usd?: number;
  company_id?: string | null;
  cashier_id?: string | null;
};

export type PendingCartLock = {
  pendingSaleId: string;
  companyId: string;
  storeId: string;
  cashierId: string;
};

export type VisiblePendingSale =
  | {
      kind: 'own';
      pendingSaleId: string;
      createdAt: string | null;
      totalUsd: number | null;
      itemCount: number;
    }
  | {
      kind: 'other_operator';
      pendingSaleId: string;
    };

export type StoreOfflineSaleResult =
  | { ok: true; queue: PendingSaleRecord[]; pendingSaleId: string }
  | { ok: false; reason: 'unavailable' | 'write_failed' };

const getBrowserStorage = (): PendingSalesStorage | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

export const isNetworkError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as {
    message?: unknown;
    error_description?: unknown;
    statusText?: unknown;
  };
  const message = (
    candidate.message ||
    candidate.error_description ||
    candidate.statusText ||
    ''
  )
    .toString()
    .toLowerCase();
  return (
    message.includes('fetch') ||
    message.includes('network') ||
    message.includes('offline') ||
    message.includes('timeout')
  );
};

export const createPendingSaleId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pending-${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

export const loadOfflineSales = (
  storage: PendingSalesStorage | null = getBrowserStorage()
): PendingSaleRecord[] => {
  if (!storage) return [];
  try {
    const raw = storage.getItem(OFFLINE_SALES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.warn('No se pudieron cargar ventas pendientes:', error);
    return [];
  }
};

export const persistOfflineSales = (
  sales: PendingSaleRecord[],
  storage: PendingSalesStorage | null = getBrowserStorage()
): boolean => {
  if (!storage) return false;
  try {
    const serialized = JSON.stringify(sales);
    storage.setItem(OFFLINE_SALES_KEY, serialized);
    return storage.getItem(OFFLINE_SALES_KEY) === serialized;
  } catch (error) {
    console.warn('No se pudieron guardar las ventas pendientes:', error);
    return false;
  }
};

export const resolvePendingSaleScope = (sale: PendingSaleRecord) => {
  const companyId = String(
    sale.company_id ?? sale.saleParams?.p_company_id ?? ''
  ).trim();
  const storeId = String(sale.store_id ?? sale.saleParams?.p_store_id ?? '').trim();
  const cashierId = String(
    sale.cashier_id ?? sale.saleParams?.p_cashier_id ?? ''
  ).trim();
  return { companyId, storeId, cashierId };
};

export const ensurePendingSaleId = (
  sale: PendingSaleRecord,
  index: number
): string => {
  const existing = String(sale.pendingSaleId ?? '').trim();
  if (existing) return existing;
  const createdAt = String(sale.createdAt ?? '').trim() || 'unknown';
  return `legacy-${createdAt}-${index}`;
};

export const storeOfflineSale = (
  salePayload: PendingSaleRecord,
  storage: PendingSalesStorage | null = getBrowserStorage()
): StoreOfflineSaleResult => {
  if (!storage) return { ok: false, reason: 'unavailable' };
  try {
    const pendingSaleId =
      String(salePayload.pendingSaleId ?? '').trim() || createPendingSaleId();
    const current = loadOfflineSales(storage);
    const nextQueue = [
      ...current,
      {
        ...salePayload,
        pendingSaleId,
      },
    ];
    if (!persistOfflineSales(nextQueue, storage)) {
      return { ok: false, reason: 'write_failed' };
    }
    const verified = loadOfflineSales(storage);
    const saved = verified.some(
      (sale, index) => ensurePendingSaleId(sale, index) === pendingSaleId
    );
    if (!saved) {
      return { ok: false, reason: 'write_failed' };
    }
    return { ok: true, queue: verified, pendingSaleId };
  } catch (error) {
    console.warn('No se pudo almacenar la venta pendiente localmente:', error);
    return { ok: false, reason: 'write_failed' };
  }
};

export const listVisiblePendingSales = (
  queue: PendingSaleRecord[],
  scope: { companyId: string | null; storeId: string | null; cashierId: string | null }
): VisiblePendingSale[] => {
  const companyId = String(scope.companyId ?? '').trim();
  const storeId = String(scope.storeId ?? '').trim();
  const cashierId = String(scope.cashierId ?? '').trim();
  if (!companyId || !storeId || !cashierId) return [];

  const visible: VisiblePendingSale[] = [];
  queue.forEach((sale, index) => {
    const saleScope = resolvePendingSaleScope(sale);
    if (saleScope.companyId !== companyId || saleScope.storeId !== storeId) {
      return;
    }
    const pendingSaleId = ensurePendingSaleId(sale, index);
    if (saleScope.cashierId === cashierId) {
      visible.push({
        kind: 'own',
        pendingSaleId,
        createdAt: sale.createdAt ?? null,
        totalUsd:
          typeof sale.total_usd === 'number' && Number.isFinite(sale.total_usd)
            ? sale.total_usd
            : null,
        itemCount: Array.isArray(sale.cartSnapshot) ? sale.cartSnapshot.length : 0,
      });
      return;
    }
    visible.push({
      kind: 'other_operator',
      pendingSaleId,
    });
  });
  return visible;
};

export const findOwnPendingSale = (
  queue: PendingSaleRecord[],
  pendingSaleId: string,
  scope: { companyId: string; storeId: string; cashierId: string }
): PendingSaleRecord | null => {
  const targetId = String(pendingSaleId ?? '').trim();
  if (!targetId) return null;
  for (let index = 0; index < queue.length; index += 1) {
    const sale = queue[index];
    if (ensurePendingSaleId(sale, index) !== targetId) continue;
    const saleScope = resolvePendingSaleScope(sale);
    if (
      saleScope.companyId === scope.companyId &&
      saleScope.storeId === scope.storeId &&
      saleScope.cashierId === scope.cashierId
    ) {
      return sale;
    }
  }
  return null;
};

export const readPendingCartLock = (
  storage: PendingSalesStorage | null = getBrowserStorage()
): PendingCartLock | null => {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PENDING_CART_LOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingCartLock;
    if (
      !parsed ||
      !String(parsed.pendingSaleId ?? '').trim() ||
      !String(parsed.companyId ?? '').trim() ||
      !String(parsed.storeId ?? '').trim() ||
      !String(parsed.cashierId ?? '').trim()
    ) {
      return null;
    }
    return {
      pendingSaleId: String(parsed.pendingSaleId).trim(),
      companyId: String(parsed.companyId).trim(),
      storeId: String(parsed.storeId).trim(),
      cashierId: String(parsed.cashierId).trim(),
    };
  } catch {
    return null;
  }
};

export const persistPendingCartLock = (
  lock: PendingCartLock,
  storage: PendingSalesStorage | null = getBrowserStorage()
): boolean => {
  if (!storage) return false;
  try {
    const serialized = JSON.stringify(lock);
    storage.setItem(PENDING_CART_LOCK_KEY, serialized);
    return storage.getItem(PENDING_CART_LOCK_KEY) === serialized;
  } catch {
    return false;
  }
};

export const clearPendingCartLock = (
  storage: PendingSalesStorage | null = getBrowserStorage()
): void => {
  if (!storage) return;
  try {
    if (typeof storage.removeItem === 'function') {
      storage.removeItem(PENDING_CART_LOCK_KEY);
      return;
    }
    storage.setItem(PENDING_CART_LOCK_KEY, '');
  } catch {
    // El bloqueo visual no debe romper el POS si el almacenamiento falla.
  }
};

export const lockMatchesScope = (
  lock: PendingCartLock | null,
  scope: { companyId: string | null; storeId: string | null; cashierId: string | null }
): boolean => {
  if (!lock) return false;
  return (
    lock.companyId === String(scope.companyId ?? '').trim() &&
    lock.storeId === String(scope.storeId ?? '').trim() &&
    lock.cashierId === String(scope.cashierId ?? '').trim()
  );
};

export const persistQueueAfterSync = (
  queueAtSyncStart: PendingSaleRecord[],
  syncedIds: ReadonlyArray<string>,
  storage: PendingSalesStorage | null = getBrowserStorage()
): PendingSaleRecord[] => {
  const synced = new Set(syncedIds.map((id) => String(id).trim()).filter(Boolean));
  const startIds = new Set(
    queueAtSyncStart.map((sale, index) => ensurePendingSaleId(sale, index))
  );
  const remainingFromStart = queueAtSyncStart.filter(
    (sale, index) => !synced.has(ensurePendingSaleId(sale, index))
  );
  const current = loadOfflineSales(storage);
  const addedDuringSync = current.filter(
    (sale, index) => !startIds.has(ensurePendingSaleId(sale, index))
  );
  const nextQueue = [...remainingFromStart, ...addedDuringSync];
  persistOfflineSales(nextQueue, storage);
  return nextQueue;
};

export const shouldReleaseLockedCartAfterSync = (
  cartLocked: boolean,
  lockedSaleStillPending: boolean
): boolean => cartLocked && !lockedSaleStillPending;

export type PendingCartRestoreDecision =
  | { action: 'restore'; sale: PendingSaleRecord }
  | { action: 'clear_locked_cart' }
  | { action: 'keep_session_lock' }
  | { action: 'ignore' };

export const decidePendingCartRestore = (
  queue: PendingSaleRecord[],
  lock: PendingCartLock | null,
  scope: { companyId: string | null; storeId: string | null; cashierId: string | null },
  options: { cartLocked: boolean; unconfirmedSessionLock: boolean }
): PendingCartRestoreDecision => {
  if (options.unconfirmedSessionLock) {
    return { action: 'keep_session_lock' };
  }

  const companyId = String(scope.companyId ?? '').trim();
  const storeId = String(scope.storeId ?? '').trim();
  const cashierId = String(scope.cashierId ?? '').trim();
  if (!companyId || !storeId || !cashierId) {
    return { action: 'ignore' };
  }

  if (!lockMatchesScope(lock, { companyId, storeId, cashierId }) || !lock) {
    return options.cartLocked ? { action: 'clear_locked_cart' } : { action: 'ignore' };
  }

  const sale = findOwnPendingSale(queue, lock.pendingSaleId, {
    companyId,
    storeId,
    cashierId,
  });
  if (!sale) {
    return { action: 'clear_locked_cart' };
  }
  return { action: 'restore', sale };
};

export type ProcessSaleRpc = (
  saleParams: PendingSaleRecord['saleParams']
) => Promise<{ data: unknown; error: unknown }>;

export const syncPendingSalesQueue = async (options: {
  storage?: PendingSalesStorage | null;
  rpc: ProcessSaleRpc;
  onSaleSynced?: () => void;
}): Promise<{
  queue: PendingSaleRecord[];
  syncedIds: string[];
  hadFailure: boolean;
}> => {
  const storage = options.storage === undefined ? getBrowserStorage() : options.storage;
  const queueAtSyncStart = loadOfflineSales(storage);
  const syncedIds: string[] = [];
  let hadFailure = false;

  for (let index = 0; index < queueAtSyncStart.length; index += 1) {
    const pendingSale = queueAtSyncStart[index];
    const pendingSaleId = ensurePendingSaleId(pendingSale, index);
    try {
      const { data, error } = await options.rpc(pendingSale.saleParams);
      if (error) throw error;
      if (!data) {
        throw new Error('No se recibió respuesta del servidor al sincronizar la venta.');
      }
      const saleId =
        typeof data === 'string'
          ? data
          : Array.isArray(data)
            ? (data[0] as { id?: string; sale_id?: string } | undefined)?.id ||
              (data[0] as { id?: string; sale_id?: string } | undefined)?.sale_id
            : (data as { id?: string; sale_id?: string }).id ||
              (data as { id?: string; sale_id?: string }).sale_id;
      if (!saleId) {
        throw new Error('No se pudo obtener el identificador de la venta sincronizada.');
      }
      options.onSaleSynced?.();
      syncedIds.push(pendingSaleId);
    } catch (error) {
      hadFailure = true;
      console.warn('Sincronización de venta pendiente falló:', error);
    }
  }

  const queue = persistQueueAfterSync(queueAtSyncStart, syncedIds, storage);
  return { queue, syncedIds, hadFailure };
};
