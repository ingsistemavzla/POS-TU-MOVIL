import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildInvoiceHtml } from './printInvoice';
import { escapeHtml, receiptHtmlIsSafeToDisplay, sanitizeReceiptHtml } from './receiptHtml';
import {
  RECEIPT_COPY_RECONSTRUCTED,
  RECEIPT_COPY_SAVE_FAILED,
  canPersistOriginalPendingReceiptCopy,
  createMemoryReceiptCopyStore,
  loadSaleReceiptCopy,
  resolvePendingSaleCashierId,
  saveSaleReceiptCopy,
} from './saleReceiptCopy';

const sale677 = (overrides: Record<string, unknown> = {}) => ({
  invoice_number: 'FAC-20261231-01001',
  customer: 'Cliente Original',
  customer_id: 'V-123',
  items: [
    {
      id: 'prod-11',
      name: 'TEST-11',
      sku: 'TEST-11',
      price: 677,
      quantity: 1,
    },
  ],
  subtotal_usd: 677,
  tax_amount_usd: 0,
  total_usd: 677,
  total_bs: 27080,
  bcv_rate: 40,
  payment_method: 'cash_usd',
  sale_date: '2026-12-31T12:00:00.000Z',
  store_info: {
    name: 'Sucursal A',
    business_name: 'TU MOVIL',
    tax_id: 'J-000',
    fiscal_address: 'Calle 1',
    phone_fiscal: '000',
    email_fiscal: 'caja@example.invalid',
  },
  cashier_name: 'Cajero Original',
  ...overrides,
});

describe('CASO-016 copia del ticket original', () => {
  it('genera el ticket de 677 con logo embebido y datos escapados', () => {
    const html = buildInvoiceHtml(
      sale677({
        customer: '<script>alert(1)</script>',
        items: [
          {
            id: 'prod-11',
            name: 'TEST-11 <b>x</b>',
            sku: 'TEST-11',
            price: 677,
            quantity: 1,
          },
        ],
      }),
      0,
      'Pie original'
    );

    expect(html).toContain('1 x Bs 27080.00');
    expect(html).toContain('Bs 27080.00');
    expect(html).toContain('data:image/png;base64,');
    expect(html).not.toContain('/logo_factura.png');
    expect(html).toContain(escapeHtml('<script>alert(1)</script>'));
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('Pie original');
    expect(receiptHtmlIsSafeToDisplay(html)).toBe(true);
  });

  it('conserva el ticket de 677 al abrirlo desde otra caja aunque cambien catálogo, cliente, cajero y pie', async () => {
    const originalHtml = buildInvoiceHtml(sale677(), 0, 'Pie original de la venta');
    const store = createMemoryReceiptCopyStore();

    const saved = await saveSaleReceiptCopy(store, {
      sale_id: 'sale-677',
      company_id: 'company-1',
      store_id: 'store-1',
      html: originalHtml,
    });
    expect(saved.ok).toBe(true);

    const laterContext = {
      catalogPrice: 700,
      customer: 'Cliente cambiado',
      cashier_name: 'Cajero de otra caja',
      footer: 'Pie cambiado',
    };
    const reconstructed = buildInvoiceHtml(
      sale677({
        customer: laterContext.customer,
        cashier_name: laterContext.cashier_name,
        items: [
          {
            id: 'prod-11',
            name: 'TEST-11',
            sku: 'TEST-11',
            price: laterContext.catalogPrice,
            quantity: 1,
          },
        ],
        subtotal_usd: laterContext.catalogPrice,
        total_usd: laterContext.catalogPrice,
        total_bs: laterContext.catalogPrice * 40,
      }),
      0,
      laterContext.footer
    );

    const openedFromOtherRegister = await loadSaleReceiptCopy(store, 'sale-677');
    expect(openedFromOtherRegister).toBe(originalHtml);
    expect(openedFromOtherRegister).toContain('Cliente: Cliente Original');
    expect(openedFromOtherRegister).toContain('Cajero: Cajero Original');
    expect(openedFromOtherRegister).toContain('Pie original de la venta');
    expect(openedFromOtherRegister).toContain('1 x Bs 27080.00');
    expect(openedFromOtherRegister).not.toContain('Cliente cambiado');
    expect(openedFromOtherRegister).not.toContain('Cajero de otra caja');
    expect(openedFromOtherRegister).not.toContain('Pie cambiado');
    expect(reconstructed).not.toBe(originalHtml);
    expect(reconstructed).toContain('1 x Bs 28000.00');
  });

  it('no sobrescribe la copia original', async () => {
    const store = createMemoryReceiptCopyStore();
    const original = buildInvoiceHtml(sale677(), 0, 'Pie original');
    const altered = buildInvoiceHtml(sale677({ customer: 'Otro' }), 0, 'Otro pie');

    expect((await saveSaleReceiptCopy(store, {
      sale_id: 'sale-677',
      company_id: 'company-1',
      store_id: 'store-1',
      html: original,
    })).ok).toBe(true);

    const second = await saveSaleReceiptCopy(store, {
      sale_id: 'sale-677',
      company_id: 'company-1',
      store_id: 'store-1',
      html: altered,
    });

    expect(second.ok).toBe(true);
    if (second.ok) expect(second.html).toBe(original);
    expect(await loadSaleReceiptCopy(store, 'sale-677')).toBe(original);
    expect(store.rows.get('sale-677')?.html).toBe(original);
  });

  it('sanea scripts y recursos externos antes de mostrar la copia', () => {
    const dirty = '<html><body><script>alert(1)</script><img src="https://evil.example/x.png"><img src="/logo_factura.png"><p onclick="alert(1)">Ticket</p></body></html>';
    const clean = sanitizeReceiptHtml(dirty);
    expect(clean).not.toContain('<script>');
    expect(clean).not.toContain('https://evil.example');
    expect(clean).not.toContain('/logo_factura.png');
    expect(clean).not.toContain('onclick');
    expect(RECEIPT_COPY_SAVE_FAILED).toBe(
      'Venta registrada. No se pudo guardar la copia del ticket'
    );
    expect(RECEIPT_COPY_RECONSTRUCTED).toBe(
      'Documento reconstruido. No hay copia original guardada'
    );
  });

  it('el HTML guardado sobrevive el saneado y se puede abrir igual desde otra caja', async () => {
    const originalHtml = buildInvoiceHtml(sale677(), 0, 'Pie original de la venta');
    const store = createMemoryReceiptCopyStore();
    await saveSaleReceiptCopy(store, {
      sale_id: 'sale-677',
      company_id: 'company-1',
      store_id: 'store-1',
      html: originalHtml,
    });

    const otherRegisterCopy = await loadSaleReceiptCopy(store, 'sale-677');
    expect(otherRegisterCopy).toContain('1 x Bs 27080.00');
    expect(otherRegisterCopy).toContain('data:image/png;base64,');
    expect(otherRegisterCopy).toContain('Cliente: Cliente Original');
    expect(otherRegisterCopy).toContain('Cajero: Cajero Original');
    expect(otherRegisterCopy).toContain('Pie original de la venta');
  });

  it('POS e historial usan la copia generada una sola vez y permiten reintentar el guardado', () => {
    const posSource = readFileSync(resolve(__dirname, '../pages/POS.tsx'), 'utf8');
    const historySource = readFileSync(
      resolve(__dirname, '../components/sales/SaleDetailModal.tsx'),
      'utf8'
    );
    const completionSource = readFileSync(
      resolve(__dirname, '../components/pos/SaleCompletionModal.tsx'),
      'utf8'
    );

    expect(posSource).toContain('buildInvoiceHtml(saleData, getTaxRate(), getReceiptFooter())');
    expect(posSource).toContain('printInvoiceHtml(receiptCopyHtml)');
    expect(posSource).toContain('persistGeneratedReceiptCopy');
    expect(posSource).toContain('retrySaveReceiptCopies');
    expect(posSource).toContain('persistPendingSaleReceiptCopy');
    expect(posSource).not.toContain('printInvoice(completedSaleData');
    expect(posSource).not.toContain('posConfirmedPrice');
    expect(posSource).not.toContain('buildReceiptItemsFromConfirmedCart');
    expect(posSource).not.toContain('confirmCartPrices');
    expect(completionSource).toContain(RECEIPT_COPY_SAVE_FAILED);
    expect(completionSource).toContain('onRetryReceiptCopy');
    expect(historySource).toContain('loadSaleReceiptCopy');
    expect(historySource).toContain('printInvoiceHtml(receiptCopyHtml)');
    expect(historySource).toContain('RECEIPT_COPY_RECONSTRUCTED');
    expect(historySource).toContain('sandbox=""');
  });

  it('solo el cajero original puede persistir la copia de una venta pendiente', () => {
    expect(resolvePendingSaleCashierId({
      cashier_id: 'cashier-1',
      saleParams: { p_cashier_id: 'cashier-2' },
    })).toBe('cashier-1');
    expect(canPersistOriginalPendingReceiptCopy('cashier-1', 'cashier-1')).toBe(true);
    expect(canPersistOriginalPendingReceiptCopy('cashier-1', 'cashier-2')).toBe(false);
    expect(canPersistOriginalPendingReceiptCopy('', 'cashier-1')).toBe(false);

    const posSource = readFileSync(resolve(__dirname, '../pages/POS.tsx'), 'utf8');
    const sqlSource = readFileSync(
      resolve(__dirname, '../../sql/propuesta_caso016_sale_receipt_copies.sql'),
      'utf8'
    );
    expect(posSource).toContain('canPersistOriginalPendingReceiptCopy');
    expect(posSource).toContain('originalCashierName');
    expect(posSource).not.toContain("cashier_name: userProfile?.name || 'Sistema'");
    expect(sqlSource).toContain('can_insert_sale_receipt_copy');
    expect(sqlSource).toContain('v_sale.cashier_id IS NOT DISTINCT FROM v_actor.user_id');
    expect(sqlSource).toContain('USING (public.can_access_sale_receipt_copy(sale_id))');
  });
});
