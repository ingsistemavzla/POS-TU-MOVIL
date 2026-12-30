import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  caracasInclusiveDayEndIso,
  caracasInclusiveDayStartIso,
  isSalesHistoryPhoneQuery,
  querySalesHistory,
  querySalesHistoryForActor,
  resolveSalesHistoryAccess,
  saleMatchesHistorySearch,
  salesHistoryUsesCompactSearchPage,
  SALES_HISTORY_DEFAULT_PAGE_SIZE,
  SALES_HISTORY_SEARCH_PAGE_SIZE,
  type SalesHistorySearchRecord,
} from './salesHistorySearch';

const COMPANY = 'company-tu-movil';
const OTHER_COMPANY = 'company-otra';
const STORE_A = 'store-centro';
const STORE_B = 'store-norte';

function sale(
  partial: Partial<SalesHistorySearchRecord> & Pick<SalesHistorySearchRecord, 'id' | 'invoice_number' | 'created_at'>
): SalesHistorySearchRecord {
  return {
    company_id: COMPANY,
    store_id: STORE_A,
    customer_name: 'Cliente General',
    customer_phone: null,
    payment_method: 'cash_usd',
    is_mixed_payment: false,
    krece_enabled: false,
    cashea_enabled: false,
    total_usd: 10,
    items: [{ name: 'Forro', sku: 'ACC-1', category: 'accessories', qty: 1, subtotal: 10 }],
    ...partial,
  };
}

function honorSales(count: number): SalesHistorySearchRecord[] {
  return Array.from({ length: count }, (_, index) =>
    sale({
      id: `sale-honor-${String(index + 1).padStart(2, '0')}`,
      invoice_number: `FAC-HONOR-${index + 1}`,
      created_at: `2026-12-${String(20 - index).padStart(2, '0')}T16:00:00.000Z`,
      items: [{ name: 'Honor X8', sku: 'HON-X8', category: 'phones', qty: 1, subtotal: 120 }],
      total_usd: 120,
    })
  );
}

describe('salesHistorySearch', () => {
  it('encuentra una factura fuera de la página actual porque busca antes de paginar', () => {
    const filler = Array.from({ length: 12 }, (_, index) =>
      sale({
        id: `sale-fill-${index}`,
        invoice_number: `FAC-FILL-${index}`,
        created_at: `2026-12-28T1${index % 10}:00:00.000Z`,
      })
    );
    const hidden = sale({
      id: 'sale-honor-old',
      invoice_number: 'FAC-OLD-HONOR',
      created_at: '2026-12-01T12:00:00.000Z',
      items: [{ name: 'Honor 90', sku: 'HON-90', category: 'phones', qty: 1, subtotal: 200 }],
      total_usd: 200,
    });

    const firstUnfilteredPage = querySalesHistory(
      [...filler, hidden],
      { companyId: COMPANY },
      1,
      10
    );
    expect(firstUnfilteredPage.sales.map((row) => row.id)).not.toContain('sale-honor-old');

    const searched = querySalesHistory(
      [...filler, hidden],
      { companyId: COMPANY, searchTerm: 'Honor' },
      1,
      SALES_HISTORY_SEARCH_PAGE_SIZE
    );
    expect(searched.totalCount).toBe(1);
    expect(searched.sales.map((row) => row.id)).toEqual(['sale-honor-old']);
  });

  it('sin fechas, Honor devuelve las 10 coincidencias más recientes y pagina de a 10', () => {
    const rows = honorSales(12);
    const page1 = querySalesHistory(rows, { companyId: COMPANY, searchTerm: 'Honor' }, 1, 10);
    const page2 = querySalesHistory(rows, { companyId: COMPANY, searchTerm: 'Honor' }, 2, 10);

    expect(page1.totalCount).toBe(12);
    expect(page1.sales).toHaveLength(10);
    expect(page1.sales[0].invoice_number).toBe('FAC-HONOR-1');
    expect(page2.sales).toHaveLength(2);
    expect(page2.sales.map((row) => row.invoice_number)).toEqual(['FAC-HONOR-11', 'FAC-HONOR-12']);
  });

  it('no repite la factura si coinciden varios productos', () => {
    const duplicatedItems = sale({
      id: 'sale-two-honors',
      invoice_number: 'FAC-2H',
      created_at: '2026-12-21T15:00:00.000Z',
      items: [
        { name: 'Honor X8', sku: 'HON-X8', category: 'phones' },
        { name: 'Honor Magic', sku: 'HON-MG', category: 'phones' },
      ],
    });

    const result = querySalesHistory(
      [duplicatedItems],
      { companyId: COMPANY, searchTerm: 'Honor' },
      1,
      10
    );
    expect(result.totalCount).toBe(1);
    expect(result.sales).toHaveLength(1);
  });

  it('busca teléfono ignorando espacios, guiones y paréntesis', () => {
    const withPhone = sale({
      id: 'sale-phone',
      invoice_number: 'FAC-TEL',
      created_at: '2026-12-18T14:00:00.000Z',
      customer_name: 'Ana Perez',
      customer_phone: '+58 (414) 123-4567',
    });

    expect(isSalesHistoryPhoneQuery('0414-123 4567')).toBe(true);
    expect(isSalesHistoryPhoneQuery('414%123')).toBe(false);
    expect(isSalesHistoryPhoneQuery('Honor')).toBe(false);
    expect(saleMatchesHistorySearch(withPhone, '04141234567')).toBe(false);
    expect(saleMatchesHistorySearch(withPhone, '4141234567')).toBe(true);
    expect(saleMatchesHistorySearch(withPhone, '414-123 4567')).toBe(true);
    expect(saleMatchesHistorySearch(withPhone, '414%4567')).toBe(false);

    const result = querySalesHistory(
      [withPhone],
      { companyId: COMPANY, searchTerm: '(414) 123-4567' },
      1,
      10
    );
    expect(result.sales).toHaveLength(1);
    expect(result.sales[0]).not.toHaveProperty('customer_phone');
  });

  it('incluye ambos días completos en America/Caracas', () => {
    const start = new Date(2026, 11, 29);
    const end = new Date(2026, 11, 29);
    const dateFrom = caracasInclusiveDayStartIso(start);
    const dateTo = caracasInclusiveDayEndIso(end);

    const insideStart = sale({
      id: 'sale-start',
      invoice_number: 'FAC-START',
      created_at: '2026-12-29T04:00:00.000Z',
    });
    const insideEnd = sale({
      id: 'sale-end',
      invoice_number: 'FAC-END',
      created_at: '2026-12-30T03:59:59.999Z',
    });
    const before = sale({
      id: 'sale-before',
      invoice_number: 'FAC-BEFORE',
      created_at: '2026-12-29T03:59:59.999Z',
    });
    const after = sale({
      id: 'sale-after',
      invoice_number: 'FAC-AFTER',
      created_at: '2026-12-30T04:00:00.000Z',
    });

    const result = querySalesHistory(
      [insideStart, insideEnd, before, after],
      { companyId: COMPANY, dateFrom, dateTo },
      1,
      10
    );
    expect(result.sales.map((row) => row.id).sort()).toEqual(['sale-end', 'sale-start']);
  });

  it('combina búsqueda, modalidad, método, sucursal y categoría', () => {
    const match = sale({
      id: 'sale-combo',
      invoice_number: 'FAC-COMBO',
      created_at: '2026-12-22T18:00:00.000Z',
      store_id: STORE_A,
      krece_enabled: true,
      payment_method: 'pago_movil',
      items: [{ name: 'Honor X9', sku: 'HON-X9', category: 'phones' }],
    });
    const otherStore = sale({
      ...match,
      id: 'sale-other-store',
      invoice_number: 'FAC-STORE',
      store_id: STORE_B,
    });
    const otherPay = sale({
      ...match,
      id: 'sale-other-pay',
      invoice_number: 'FAC-PAY',
      payment_method: 'zelle',
    });

    const result = querySalesHistory(
      [match, otherStore, otherPay],
      {
        companyId: COMPANY,
        storeId: STORE_A,
        category: 'phones',
        searchTerm: 'Honor',
        financing: 'krece',
        paymentMethod: 'pago_movil',
      },
      1,
      10
    );
    expect(result.sales.map((row) => row.id)).toEqual(['sale-combo']);
    expect(result.totalAmountUsd).toBe(10);
  });

  it('devuelve cero resultados cuando nada coincide', () => {
    const result = querySalesHistory(
      [sale({ id: 'sale-1', invoice_number: 'FAC-1', created_at: '2026-12-10T12:00:00.000Z' })],
      { companyId: COMPANY, searchTerm: 'Honor' },
      1,
      10
    );
    expect(result.totalCount).toBe(0);
    expect(result.sales).toEqual([]);
  });

  it('aísla por empresa y sucursal', () => {
    const own = sale({
      id: 'sale-own',
      invoice_number: 'FAC-OWN',
      created_at: '2026-12-19T12:00:00.000Z',
      items: [{ name: 'Honor X8', sku: 'HON-X8', category: 'phones' }],
    });
    const otherCompany = sale({
      id: 'sale-foreign',
      invoice_number: 'FAC-FOREIGN',
      created_at: '2026-12-19T13:00:00.000Z',
      company_id: OTHER_COMPANY,
      items: [{ name: 'Honor X8', sku: 'HON-X8', category: 'phones' }],
    });
    const otherStore = sale({
      id: 'sale-norte',
      invoice_number: 'FAC-NORTE',
      created_at: '2026-12-19T14:00:00.000Z',
      store_id: STORE_B,
      items: [{ name: 'Honor X8', sku: 'HON-X8', category: 'phones' }],
    });

    const result = querySalesHistory(
      [own, otherCompany, otherStore],
      { companyId: COMPANY, storeId: STORE_A, searchTerm: 'Honor' },
      1,
      10
    );
    expect(result.sales.map((row) => row.id)).toEqual(['sale-own']);
  });

  it('ordena por fecha descendente e ID como desempate', () => {
    const older = sale({
      id: 'sale-a',
      invoice_number: 'FAC-A',
      created_at: '2026-12-15T10:00:00.000Z',
    });
    const sameTimeLowerId = sale({
      id: 'sale-b',
      invoice_number: 'FAC-B',
      created_at: '2026-12-16T10:00:00.000Z',
    });
    const sameTimeHigherId = sale({
      id: 'sale-c',
      invoice_number: 'FAC-C',
      created_at: '2026-12-16T10:00:00.000Z',
    });

    const result = querySalesHistory(
      [older, sameTimeLowerId, sameTimeHigherId],
      { companyId: COMPANY },
      1,
      10
    );
    expect(result.sales.map((row) => row.id)).toEqual(['sale-c', 'sale-b', 'sale-a']);
  });

  it('usa página compacta solo cuando hay texto de búsqueda', () => {
    expect(salesHistoryUsesCompactSearchPage(undefined)).toBe(false);
    expect(salesHistoryUsesCompactSearchPage('Honor')).toBe(true);
    expect(SALES_HISTORY_DEFAULT_PAGE_SIZE).toBe(20);
    expect(SALES_HISTORY_SEARCH_PAGE_SIZE).toBe(10);
  });

  it('el filtro Punto de Venta coincide con pos y card, también en mixto', () => {
    const posSale = sale({
      id: 'sale-pos',
      invoice_number: 'FAC-POS',
      created_at: '2026-12-11T12:00:00.000Z',
      payment_method: 'pos',
    });
    const cardSale = sale({
      id: 'sale-card',
      invoice_number: 'FAC-CARD',
      created_at: '2026-12-11T13:00:00.000Z',
      payment_method: 'card',
    });
    const mixedCard = sale({
      id: 'sale-mixed-card',
      invoice_number: 'FAC-MIX',
      created_at: '2026-12-11T14:00:00.000Z',
      is_mixed_payment: true,
      payment_method: 'cash_usd',
      payment_methods: ['cash_usd', 'card'],
    });

    const result = querySalesHistory(
      [posSale, cardSale, mixedCard],
      { companyId: COMPANY, paymentMethod: 'pos' },
      1,
      20
    );
    expect(result.sales.map((row) => row.id).sort()).toEqual(['sale-card', 'sale-mixed-card', 'sale-pos']);
  });
});

describe('permisos simulados del historial', () => {
  const admin = {
    authenticated: true,
    active: true,
    companyId: COMPANY,
    role: 'admin',
  };
  const manager = {
    authenticated: true,
    active: true,
    companyId: COMPANY,
    role: 'manager',
    assignedStoreId: STORE_A,
  };
  const rows = [
    sale({ id: 'sale-a', invoice_number: 'FAC-A', created_at: '2026-12-12T12:00:00.000Z', store_id: STORE_A }),
    sale({ id: 'sale-b', invoice_number: 'FAC-B', created_at: '2026-12-12T13:00:00.000Z', store_id: STORE_B }),
  ];

  it('niega sesión ausente, perfil inactivo, cajero y master_admin', () => {
    expect(resolveSalesHistoryAccess({ authenticated: false, active: true, companyId: COMPANY, role: 'admin' }).allowed).toBe(false);
    expect(resolveSalesHistoryAccess({ ...admin, active: false }).allowed).toBe(false);
    expect(resolveSalesHistoryAccess({ ...admin, role: 'cashier' }).allowed).toBe(false);
    expect(resolveSalesHistoryAccess({ ...admin, role: 'master_admin' }).allowed).toBe(false);
  });

  it('admin sin sucursal ve solo las de su empresa; manager solo la asignada', () => {
    const adminPage = querySalesHistoryForActor(rows, admin, {}, 1, 20);
    const managerPage = querySalesHistoryForActor(rows, manager, {}, 1, 20);
    const managerOtherStore = querySalesHistoryForActor(rows, manager, { storeId: STORE_B }, 1, 20);

    expect(adminPage.sales.map((row) => row.id).sort()).toEqual(['sale-a', 'sale-b']);
    expect(managerPage.sales.map((row) => row.id)).toEqual(['sale-a']);
    expect(managerOtherStore.totalCount).toBe(0);
  });
});

describe('artefactos de la fase 02', () => {
  it('la migración es aditiva y no elimina las funciones v2', () => {
    const sql = readFileSync(
      resolve(__dirname, '../../supabase/migrations/20261229210000_sales_history_search_v3.sql'),
      'utf8'
    );
    expect(sql).toContain('get_sales_history_v3');
    expect(sql).toContain('get_sales_metadata_v3');
    expect(sql).toContain('sales_history_filtered_v3');
    expect(sql).not.toMatch(/DROP FUNCTION IF EXISTS public\.get_sales_history_v2/);
    expect(sql).not.toMatch(/DROP FUNCTION IF EXISTS public\.get_sales_metadata_v2/);
    expect(sql).toContain("REGEXP_REPLACE(COALESCE(c.phone, ''), '[^0-9]', '', 'g')");
    expect(sql).toContain("v_search ~ '^[0-9\\s\\-\\(\\)\\+]+$'");
    expect(sql).toContain("ESCAPE '\\'");
    expect(sql).toContain("v_payment = 'pos' AND LOWER(COALESCE(s.payment_method, '')) = 'card'");
    expect(sql).not.toMatch(/'phone'/);
    expect(sql).toContain('ORDER BY s.created_at DESC, s.id DESC');
    expect(sql).toContain('SET search_path = pg_catalog, public');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.sales_history_filtered_v3');
    expect(sql).toContain('FROM authenticated');
    expect(sql).toContain("v_role NOT IN ('admin', 'manager')");
    expect(sql).toContain('v_active IS DISTINCT FROM true');
  });

  it('la pantalla y el hook usan v3 también al limpiar, con paginación normal sin búsqueda', () => {
    const page = readFileSync(resolve(__dirname, '../pages/SalesPage.tsx'), 'utf8');
    const hook = readFileSync(resolve(__dirname, '../hooks/useSalesData.ts'), 'utf8');
    expect(page).toContain('SALES_HISTORY_SEARCH_DEBOUNCE_MS');
    expect(page).toContain('Buscar factura, cliente, teléfono, producto o SKU');
    expect(hook).toContain("rpc('get_sales_history_v3'");
    expect(hook).toContain("rpc('get_sales_metadata_v3'");
    expect(hook).not.toContain('get_sales_history_v2');
    expect(hook).not.toContain('get_sales_metadata_v2');
    expect(hook).toContain('salesHistoryUsesCompactSearchPage');
    expect(hook).toContain('requestId !== requestIdRef.current');
  });
});
