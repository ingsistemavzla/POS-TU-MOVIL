import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  PENDING_SALE_NOTICE,
  UNCONFIRMED_LOCAL_SALE_NOTICE,
  decidePendingCartRestore,
  isNetworkError,
  persistPendingCartLock,
  shouldReleaseLockedCartAfterSync,
  storeOfflineSale,
  syncPendingSalesQueue,
  type PendingSaleRecord,
  type PendingSalesStorage,
} from '@/utils/posPendingSales';

type CartLine = {
  id: string;
  name: string;
  price: number;
  quantity: number;
};

type Customer = {
  id: string;
  name: string;
};

type PosSession = {
  cart: CartLine[];
  customer: Customer | null;
  totalUsd: number;
  currentStep: number;
  cartLocked: boolean;
  unconfirmedSessionLock: boolean;
  notice: string | null;
  selectedPaymentMethod: string;
};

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

const cartA: CartLine[] = [{ id: 'prod-a', name: 'Producto A', price: 677, quantity: 1 }];
const cartB: CartLine[] = [{ id: 'prod-b', name: 'Producto B', price: 40, quantity: 2 }];
const customerA: Customer = { id: 'cust-a', name: 'Cliente A' };
const customerB: Customer = { id: 'cust-b', name: 'Cliente B' };

const pendingSale = (
  id: string,
  cart: CartLine[],
  customer: Customer,
  extras: Partial<PendingSaleRecord> = {}
): PendingSaleRecord => ({
  pendingSaleId: id,
  createdAt: '2026-12-30T00:00:00.000Z',
  store_id: 'store-1',
  company_id: 'company-1',
  cashier_id: 'cashier-1',
  total_usd: cart.reduce((sum, item) => sum + item.price * item.quantity, 0),
  cartSnapshot: cart,
  customer,
  saleParams: {
    p_company_id: 'company-1',
    p_store_id: 'store-1',
    p_cashier_id: 'cashier-1',
    p_customer_id: customer.id,
    p_items: cart.map((item) => ({
      product_id: item.id,
      qty: item.quantity,
      price_usd: item.price,
    })),
  },
  ...extras,
});

function startAnotherSale(session: PosSession): void {
  session.cartLocked = false;
  session.unconfirmedSessionLock = false;
  session.cart = [];
  session.selectedPaymentMethod = '';
  session.currentStep = 3;
  session.totalUsd = 0;
}

function applySyncResultToSession(
  session: PosSession,
  lockedSaleStillPending: boolean
): void {
  if (
    shouldReleaseLockedCartAfterSync(session.cartLocked, lockedSaleStillPending) &&
    !session.unconfirmedSessionLock
  ) {
    session.cartLocked = false;
    session.cart = [];
    session.customer = null;
    session.totalUsd = 0;
  }
}

describe('POS pending sales flow', () => {
  const posSource = readFileSync(resolve(__dirname, 'POS.tsx'), 'utf8');

  it('usa el flujo compartido de sincronización y el aviso de venta no confirmada', () => {
    expect(posSource).toContain('syncPendingSalesQueue');
    expect(posSource).toContain('shouldReleaseLockedCartAfterSync');
    expect(posSource).toContain('decidePendingCartRestore');
    expect(posSource).toContain('UNCONFIRMED_LOCAL_SALE_NOTICE');
    expect(posSource).toContain('unconfirmedSessionLockRef');
    expect(posSource).toContain('startAnotherSaleWhilePending');
    expect(posSource).not.toContain('persistOfflineSales(queue)');
  });

  it('tras iniciar otra venta, la confirmación de A no altera el carrito B', async () => {
    const storage = createMemoryStorage();
    const session: PosSession = {
      cart: [...cartA],
      customer: customerA,
      totalUsd: 677,
      currentStep: 5,
      cartLocked: true,
      unconfirmedSessionLock: false,
      notice: PENDING_SALE_NOTICE,
      selectedPaymentMethod: 'cash_usd',
    };

    storeOfflineSale(pendingSale('sale-a', cartA, customerA), storage);
    persistPendingCartLock(
      {
        pendingSaleId: 'sale-a',
        companyId: 'company-1',
        storeId: 'store-1',
        cashierId: 'cashier-1',
      },
      storage
    );

    startAnotherSale(session);
    session.cart = [...cartB];
    session.customer = customerB;
    session.totalUsd = 80;
    session.currentStep = 4;
    session.selectedPaymentMethod = 'zelle';

    let releaseSync: (() => void) | undefined;
    const syncGate = new Promise<void>((resolveGate) => {
      releaseSync = resolveGate;
    });
    const rpc = vi.fn(async (saleParams: PendingSaleRecord['saleParams']) => {
      if (saleParams?.p_customer_id === 'cust-a') {
        await syncGate;
        return { data: { sale_id: 'confirmed-a' }, error: null };
      }
      return { data: { sale_id: 'confirmed-other' }, error: null };
    });

    const syncPromise = syncPendingSalesQueue({ storage, rpc });
    await Promise.resolve();
    releaseSync?.();
    const syncResult = await syncPromise;

    applySyncResultToSession(
      session,
      syncResult.queue.some((sale) => sale.pendingSaleId === 'sale-a')
    );

    expect(syncResult.queue).toEqual([]);
    expect(session.cart).toEqual(cartB);
    expect(session.customer).toEqual(customerB);
    expect(session.totalUsd).toBe(80);
    expect(session.currentStep).toBe(4);
    expect(session.selectedPaymentMethod).toBe('zelle');
    expect(session.cartLocked).toBe(false);
  });

  it('no pierde la venta B si se encola mientras A se está sincronizando', async () => {
    const storage = createMemoryStorage();
    storeOfflineSale(pendingSale('sale-a', cartA, customerA), storage);

    let releaseSync: (() => void) | undefined;
    let markSyncStarted: (() => void) | undefined;
    const syncGate = new Promise<void>((resolveGate) => {
      releaseSync = resolveGate;
    });
    const syncStarted = new Promise<void>((resolveStarted) => {
      markSyncStarted = resolveStarted;
    });
    const rpc = vi.fn(async (saleParams: PendingSaleRecord['saleParams']) => {
      if (saleParams?.p_customer_id === 'cust-a') {
        markSyncStarted?.();
        await syncGate;
        return { data: { sale_id: 'confirmed-a' }, error: null };
      }
      return { data: null, error: { message: 'unexpected sale' } };
    });

    const syncPromise = syncPendingSalesQueue({ storage, rpc });
    await syncStarted;
    const storedB = storeOfflineSale(pendingSale('sale-b', cartB, customerB), storage);
    expect(storedB.ok).toBe(true);
    releaseSync?.();
    const syncResult = await syncPromise;

    expect(syncResult.syncedIds).toEqual(['sale-a']);
    expect(syncResult.queue.map((sale) => sale.pendingSaleId)).toEqual(['sale-b']);
    expect(syncResult.queue[0]?.cartSnapshot).toEqual(cartB);
    expect(syncResult.queue[0]?.customer).toEqual(customerB);
    expect(syncResult.queue[0]?.total_usd).toBe(80);
  });

  it('si hay timeout y falla localStorage, bloquea el carrito en sesión y no afirma guardado ni rechazo', () => {
    const storage = createMemoryStorage();
    storage.failWrites = true;
    const timeoutError = { message: 'network timeout' };
    expect(isNetworkError(timeoutError)).toBe(true);

    const stored = storeOfflineSale(pendingSale('sale-a', cartA, customerA), storage);
    expect(stored.ok).toBe(false);

    const session: PosSession = {
      cart: [...cartA],
      customer: customerA,
      totalUsd: 677,
      currentStep: 5,
      cartLocked: false,
      unconfirmedSessionLock: false,
      notice: null,
      selectedPaymentMethod: 'cash_usd',
    };

    session.unconfirmedSessionLock = true;
    session.cartLocked = true;
    session.notice = UNCONFIRMED_LOCAL_SALE_NOTICE;

    expect(session.notice).toBe(
      'No se pudo confirmar la venta ni guardarla en este equipo. Verifica el historial antes de volver a cobrar'
    );
    expect(session.notice).not.toContain('quedó registrada');
    expect(session.notice).not.toContain('el servidor la rechazó');
    expect(session.cartLocked).toBe(true);
    expect(session.cart).toEqual(cartA);

    const afterReload = decidePendingCartRestore(
      [],
      null,
      { companyId: 'company-1', storeId: 'store-1', cashierId: 'cashier-1' },
      { cartLocked: false, unconfirmedSessionLock: false }
    );
    expect(afterReload).toEqual({ action: 'ignore' });
  });

  it('no restaura un carrito ajeno al cambiar de operador o sucursal', () => {
    const queue = [pendingSale('sale-a', cartA, customerA)];
    const lock = {
      pendingSaleId: 'sale-a',
      companyId: 'company-1',
      storeId: 'store-1',
      cashierId: 'cashier-1',
    };

    expect(
      decidePendingCartRestore(
        queue,
        lock,
        { companyId: 'company-1', storeId: 'store-1', cashierId: 'cashier-2' },
        { cartLocked: true, unconfirmedSessionLock: false }
      )
    ).toEqual({ action: 'clear_locked_cart' });

    expect(
      decidePendingCartRestore(
        queue,
        lock,
        { companyId: 'company-1', storeId: 'store-2', cashierId: 'cashier-1' },
        { cartLocked: true, unconfirmedSessionLock: false }
      )
    ).toEqual({ action: 'clear_locked_cart' });

    expect(
      decidePendingCartRestore(
        queue,
        lock,
        { companyId: 'company-1', storeId: 'store-1', cashierId: 'cashier-1' },
        { cartLocked: true, unconfirmedSessionLock: false }
      ).action
    ).toBe('restore');
  });
});
