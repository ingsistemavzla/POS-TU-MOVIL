import { describe, expect, it } from 'vitest';
import {
  OFFLINE_SALES_KEY,
  PENDING_CART_LOCK_KEY,
  PENDING_SALE_NOTICE,
  clearPendingCartLock,
  findOwnPendingSale,
  isNetworkError,
  listVisiblePendingSales,
  loadOfflineSales,
  lockMatchesScope,
  persistOfflineSales,
  persistPendingCartLock,
  persistQueueAfterSync,
  readPendingCartLock,
  storeOfflineSale,
  type PendingSaleRecord,
  type PendingSalesStorage,
} from './posPendingSales';

function createMemoryStorage(initial: Record<string, string> = {}): PendingSalesStorage & {
  data: Record<string, string>;
  failWrites: boolean;
} {
  const data = { ...initial };
  return {
    data,
    failWrites: false,
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key: string, value: string) {
      if (this.failWrites) {
        throw new Error('QuotaExceededError');
      }
      data[key] = value;
    },
    removeItem(key: string) {
      delete data[key];
    },
  };
}

const ownSale = (overrides: Partial<PendingSaleRecord> = {}): PendingSaleRecord => ({
  pendingSaleId: 'pending-own-1',
  createdAt: '2026-12-29T22:00:00.000Z',
  store_id: 'store-1',
  company_id: 'company-1',
  cashier_id: 'cashier-1',
  total_usd: 677,
  cartSnapshot: [{ id: 'prod-1' }],
  customer: { name: 'Cliente propio' },
  saleParams: {
    p_company_id: 'company-1',
    p_store_id: 'store-1',
    p_cashier_id: 'cashier-1',
  },
  ...overrides,
});

describe('posPendingSales', () => {
  it('expone el aviso persistente pedido', () => {
    expect(PENDING_SALE_NOTICE).toBe(
      'Venta pendiente de confirmación. No vuelvas a cobrarla'
    );
  });

  it('guarda la venta pendiente y confirma la escritura', () => {
    const storage = createMemoryStorage();
    const result = storeOfflineSale(ownSale({ pendingSaleId: undefined }), storage);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pendingSaleId).toBeTruthy();
    expect(loadOfflineSales(storage)).toHaveLength(1);
    expect(storage.getItem(OFFLINE_SALES_KEY)).toContain(result.pendingSaleId);
  });

  it('no confirma el guardado si localStorage falla', () => {
    const storage = createMemoryStorage();
    storage.failWrites = true;
    const result = storeOfflineSale(ownSale(), storage);
    expect(result).toEqual({ ok: false, reason: 'write_failed' });
    expect(loadOfflineSales(storage)).toHaveLength(0);
  });

  it('no confirma el guardado si no hay almacenamiento', () => {
    expect(storeOfflineSale(ownSale(), null)).toEqual({
      ok: false,
      reason: 'unavailable',
    });
  });

  it('aisla pendientes por empresa y sucursal, y oculta datos de otros operadores', () => {
    const queue: PendingSaleRecord[] = [
      ownSale(),
      ownSale({
        pendingSaleId: 'pending-other-cashier',
        cashier_id: 'cashier-2',
        total_usd: 120,
        customer: { name: 'Cliente ajeno' },
        saleParams: {
          p_company_id: 'company-1',
          p_store_id: 'store-1',
          p_cashier_id: 'cashier-2',
        },
      }),
      ownSale({
        pendingSaleId: 'pending-other-store',
        store_id: 'store-2',
        saleParams: {
          p_company_id: 'company-1',
          p_store_id: 'store-2',
          p_cashier_id: 'cashier-1',
        },
      }),
      ownSale({
        pendingSaleId: 'pending-other-company',
        company_id: 'company-2',
        saleParams: {
          p_company_id: 'company-2',
          p_store_id: 'store-1',
          p_cashier_id: 'cashier-9',
        },
      }),
    ];

    const visible = listVisiblePendingSales(queue, {
      companyId: 'company-1',
      storeId: 'store-1',
      cashierId: 'cashier-1',
    });

    expect(visible).toEqual([
      {
        kind: 'own',
        pendingSaleId: 'pending-own-1',
        createdAt: '2026-12-29T22:00:00.000Z',
        totalUsd: 677,
        itemCount: 1,
      },
      {
        kind: 'other_operator',
        pendingSaleId: 'pending-other-cashier',
      },
    ]);
    expect(JSON.stringify(visible)).not.toContain('Cliente ajeno');
    expect(JSON.stringify(visible)).not.toContain('120');
  });

  it('recupera solo el carrito propio para restaurarlo tras recargar', () => {
    const queue = [
      ownSale(),
      ownSale({
        pendingSaleId: 'pending-other-cashier',
        cashier_id: 'cashier-2',
        saleParams: {
          p_company_id: 'company-1',
          p_store_id: 'store-1',
          p_cashier_id: 'cashier-2',
        },
      }),
    ];
    expect(
      findOwnPendingSale(queue, 'pending-own-1', {
        companyId: 'company-1',
        storeId: 'store-1',
        cashierId: 'cashier-1',
      })?.pendingSaleId
    ).toBe('pending-own-1');
    expect(
      findOwnPendingSale(queue, 'pending-other-cashier', {
        companyId: 'company-1',
        storeId: 'store-1',
        cashierId: 'cashier-1',
      })
    ).toBeNull();
  });

  it('persiste y libera el bloqueo del carrito pendiente', () => {
    const storage = createMemoryStorage();
    const lock = {
      pendingSaleId: 'pending-own-1',
      companyId: 'company-1',
      storeId: 'store-1',
      cashierId: 'cashier-1',
    };
    expect(persistPendingCartLock(lock, storage)).toBe(true);
    expect(readPendingCartLock(storage)).toEqual(lock);
    expect(
      lockMatchesScope(readPendingCartLock(storage), {
        companyId: 'company-1',
        storeId: 'store-1',
        cashierId: 'cashier-1',
      })
    ).toBe(true);
    expect(
      lockMatchesScope(readPendingCartLock(storage), {
        companyId: 'company-1',
        storeId: 'store-2',
        cashierId: 'cashier-1',
      })
    ).toBe(false);
    clearPendingCartLock(storage);
    expect(storage.getItem(PENDING_CART_LOCK_KEY)).toBeNull();
  });

  it('sigue tratando timeout como error de red, sin garantizar que el servidor no grabó la venta', () => {
    expect(isNetworkError({ message: 'Failed to fetch' })).toBe(true);
    expect(isNetworkError({ message: 'network timeout' })).toBe(true);
    expect(isNetworkError({ message: 'Stock insuficiente' })).toBe(false);
  });

  it('conserva el payload de reintento al persistir la cola', () => {
    const storage = createMemoryStorage();
    const saleParams = {
      p_company_id: 'company-1',
      p_store_id: 'store-1',
      p_cashier_id: 'cashier-1',
      p_items: [{ product_id: 'prod-1', qty: 1, price_usd: 677 }],
    };
    persistOfflineSales(
      [
        ownSale({
          saleParams,
        }),
      ],
      storage
    );
    expect(loadOfflineSales(storage)[0]?.saleParams).toEqual(saleParams);
  });

  it('al confirmar A conserva una venta B agregada durante la sincronización', () => {
    const storage = createMemoryStorage();
    persistOfflineSales([ownSale({ pendingSaleId: 'sale-a' })], storage);
    const queueAtSyncStart = loadOfflineSales(storage);
    storeOfflineSale(
      ownSale({
        pendingSaleId: 'sale-b',
        total_usd: 40,
        cartSnapshot: [{ id: 'prod-b' }],
      }),
      storage
    );

    const nextQueue = persistQueueAfterSync(queueAtSyncStart, ['sale-a'], storage);
    expect(nextQueue.map((sale) => sale.pendingSaleId)).toEqual(['sale-b']);
    expect(loadOfflineSales(storage).map((sale) => sale.pendingSaleId)).toEqual(['sale-b']);
  });
});
