import {
  civilDateKeyFromCalendarDate,
  venezuelaDateKeyFromDate,
  venezuelaDayBoundsUtc,
} from '@/utils/historialMovimientos';

export const SALES_HISTORY_SEARCH_PAGE_SIZE = 10;
export const SALES_HISTORY_SEARCH_DEBOUNCE_MS = 350;
export const SALES_HISTORY_DEFAULT_PAGE_SIZE = 20;

export type SalesHistoryFinancing = 'contado' | 'krece' | 'cashea';
export type SalesHistoryPaymentFilter =
  | 'cash_usd'
  | 'zelle'
  | 'binance'
  | 'cash_bs'
  | 'pago_movil'
  | 'pos'
  | 'mixed';

export type SalesHistoryRole = 'admin' | 'manager' | 'cashier' | 'master_admin' | string;

export type SalesHistoryActor = {
  authenticated: boolean;
  active?: boolean | null;
  companyId?: string | null;
  role?: SalesHistoryRole | null;
  assignedStoreId?: string | null;
};

export type SalesHistorySearchItem = {
  name: string;
  sku?: string | null;
  category?: string | null;
  qty?: number;
  subtotal?: number;
};

export type SalesHistorySearchRecord = {
  id: string;
  company_id: string;
  store_id: string;
  invoice_number: string;
  created_at: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  payment_method?: string | null;
  payment_methods?: string[];
  is_mixed_payment?: boolean;
  krece_enabled?: boolean;
  cashea_enabled?: boolean;
  total_usd: number;
  bcv_rate_used?: number;
  items: SalesHistorySearchItem[];
};

export type SalesHistorySearchFilters = {
  companyId: string;
  storeId?: string | null;
  authorizedStoreIds?: string[] | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  category?: string | null;
  searchTerm?: string | null;
  financing?: SalesHistoryFinancing | null;
  paymentMethod?: SalesHistoryPaymentFilter | null;
};

export type SalesHistorySearchPage = {
  sales: Omit<SalesHistorySearchRecord, 'customer_phone'>[];
  totalCount: number;
  totalAmountUsd: number;
  page: number;
  pageSize: number;
};

const PHONE_QUERY_PATTERN = /^[0-9\s\-()+]+$/;

export function normalizeSalesSearchText(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

export function isSalesHistoryPhoneQuery(value: string | null | undefined): boolean {
  const raw = (value ?? '').trim();
  if (!raw || !PHONE_QUERY_PATTERN.test(raw)) return false;
  return /\d/.test(raw);
}

export function normalizeSalesPhone(value: string | null | undefined): string {
  return (value ?? '').replace(/[\s\-()+]/g, '');
}

export function salesHistoryUsesCompactSearchPage(searchTerm?: string | null): boolean {
  return Boolean(searchTerm?.trim());
}

export function resolveSalesHistoryAccess(actor: SalesHistoryActor): {
  allowed: boolean;
  companyId: string | null;
  storeIds: string[] | 'all' | null;
  reason?: string;
} {
  if (!actor.authenticated) {
    return { allowed: false, companyId: null, storeIds: null, reason: 'session' };
  }
  if (actor.active !== true) {
    return { allowed: false, companyId: null, storeIds: null, reason: 'inactive' };
  }
  if (!actor.companyId) {
    return { allowed: false, companyId: null, storeIds: null, reason: 'company' };
  }
  if (actor.role === 'admin') {
    return { allowed: true, companyId: actor.companyId, storeIds: 'all' };
  }
  if (actor.role === 'manager') {
    if (!actor.assignedStoreId) {
      return { allowed: false, companyId: actor.companyId, storeIds: null, reason: 'manager_store' };
    }
    return { allowed: true, companyId: actor.companyId, storeIds: [actor.assignedStoreId] };
  }

  // cashier: /sales no lo incluye. master_admin: navegación y home lo excluyen,
  // aunque la jerarquía de ProtectedRoute podría dejarlo entrar por URL.
  return {
    allowed: false,
    companyId: actor.companyId,
    storeIds: null,
    reason: actor.role === 'cashier' || actor.role === 'master_admin' ? 'role_pending' : 'role',
  };
}

export function caracasInclusiveDayStartIso(date: Date): string {
  return venezuelaDayBoundsUtc(civilDateKeyFromCalendarDate(date)).startIso;
}

export function caracasInclusiveDayEndIso(date: Date): string {
  const key = civilDateKeyFromCalendarDate(date);
  return new Date(`${key}T23:59:59.999-04:00`).toISOString();
}

export function caracasTodayCalendarDate(now = new Date()): Date {
  const key = venezuelaDateKeyFromDate(now);
  return new Date(`${key}T12:00:00.000-04:00`);
}

export function shiftCaracasCalendarDate(date: Date, deltaDays: number): Date {
  const key = civilDateKeyFromCalendarDate(date);
  const [year, month, day] = key.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const nextKey = `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
  return new Date(`${nextKey}T12:00:00.000-04:00`);
}

function financingOf(sale: SalesHistorySearchRecord): SalesHistoryFinancing {
  if (sale.krece_enabled) return 'krece';
  if (sale.cashea_enabled) return 'cashea';
  return 'contado';
}

function methodMatchesFilter(stored: string | null | undefined, filter: SalesHistoryPaymentFilter): boolean {
  const method = (stored ?? '').toLowerCase();
  if (filter === 'pos') return method === 'pos' || method === 'card';
  return method === filter;
}

function matchesPayment(sale: SalesHistorySearchRecord, method: SalesHistoryPaymentFilter): boolean {
  if (method === 'mixed') return Boolean(sale.is_mixed_payment);
  if (sale.is_mixed_payment) {
    return (sale.payment_methods ?? []).some((item) => methodMatchesFilter(item, method));
  }
  return methodMatchesFilter(sale.payment_method, method);
}

export function saleMatchesHistorySearch(
  sale: SalesHistorySearchRecord,
  searchTerm: string | null | undefined
): boolean {
  const term = normalizeSalesSearchText(searchTerm);
  if (!term) return true;

  const invoice = normalizeSalesSearchText(sale.invoice_number);
  const customerName = normalizeSalesSearchText(sale.customer_name);
  if (invoice.includes(term) || customerName.includes(term)) return true;

  if (isSalesHistoryPhoneQuery(searchTerm)) {
    const phoneTerm = normalizeSalesPhone(searchTerm);
    const customerPhone = normalizeSalesPhone(sale.customer_phone);
    if (phoneTerm && customerPhone.includes(phoneTerm)) return true;
  }

  return sale.items.some((item) => {
    const name = normalizeSalesSearchText(item.name);
    const sku = normalizeSalesSearchText(item.sku);
    return name.includes(term) || sku.includes(term);
  });
}

export function filterSalesHistory(
  sales: SalesHistorySearchRecord[],
  filters: SalesHistorySearchFilters
): SalesHistorySearchRecord[] {
  return sales
    .filter((sale) => sale.company_id === filters.companyId)
    .filter((sale) => {
      if (filters.authorizedStoreIds && filters.authorizedStoreIds.length > 0) {
        if (!filters.authorizedStoreIds.includes(sale.store_id)) return false;
      }
      if (filters.storeId) return sale.store_id === filters.storeId;
      return true;
    })
    .filter((sale) => !filters.dateFrom || sale.created_at >= filters.dateFrom)
    .filter((sale) => !filters.dateTo || sale.created_at <= filters.dateTo)
    .filter((sale) => {
      if (!filters.category || filters.category === 'all') return true;
      return sale.items.some((item) => item.category === filters.category);
    })
    .filter((sale) => saleMatchesHistorySearch(sale, filters.searchTerm))
    .filter((sale) => !filters.financing || financingOf(sale) === filters.financing)
    .filter((sale) => !filters.paymentMethod || matchesPayment(sale, filters.paymentMethod))
    .sort((a, b) => {
      const byDate = b.created_at.localeCompare(a.created_at);
      if (byDate !== 0) return byDate;
      return b.id.localeCompare(a.id);
    });
}

export function paginateSalesHistory(
  sales: SalesHistorySearchRecord[],
  page: number,
  pageSize: number
): SalesHistorySearchPage {
  const safePage = Math.max(1, page);
  const safeSize = Math.max(1, pageSize);
  const start = (safePage - 1) * safeSize;
  const pageRows = sales.slice(start, start + safeSize).map(({ customer_phone: _phone, ...sale }) => sale);

  return {
    sales: pageRows,
    totalCount: sales.length,
    totalAmountUsd: sales.reduce((sum, sale) => sum + (Number(sale.total_usd) || 0), 0),
    page: safePage,
    pageSize: safeSize,
  };
}

export function querySalesHistory(
  sales: SalesHistorySearchRecord[],
  filters: SalesHistorySearchFilters,
  page: number,
  pageSize: number
): SalesHistorySearchPage {
  return paginateSalesHistory(filterSalesHistory(sales, filters), page, pageSize);
}

export function querySalesHistoryForActor(
  sales: SalesHistorySearchRecord[],
  actor: SalesHistoryActor,
  filters: Omit<SalesHistorySearchFilters, 'companyId' | 'authorizedStoreIds'>,
  page: number,
  pageSize: number
): SalesHistorySearchPage {
  const access = resolveSalesHistoryAccess(actor);
  if (!access.allowed || !access.companyId) {
    return { sales: [], totalCount: 0, totalAmountUsd: 0, page, pageSize };
  }

  const authorizedStoreIds = access.storeIds === 'all' ? null : access.storeIds;
  if (filters.storeId && authorizedStoreIds && !authorizedStoreIds.includes(filters.storeId)) {
    return { sales: [], totalCount: 0, totalAmountUsd: 0, page, pageSize };
  }

  return querySalesHistory(
    sales,
    {
      ...filters,
      companyId: access.companyId,
      authorizedStoreIds,
    },
    page,
    pageSize
  );
}
