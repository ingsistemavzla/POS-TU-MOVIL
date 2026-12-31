import { sanitizeReceiptHtml } from './receiptHtml';

export const RECEIPT_COPY_TABLE = 'sale_receipt_copies';
export const RECEIPT_COPY_SAVE_FAILED =
  'Venta registrada. No se pudo guardar la copia del ticket';
export const RECEIPT_COPY_RECONSTRUCTED =
  'Documento reconstruido. No hay copia original guardada';

export type SaleReceiptCopyRecord = {
  sale_id: string;
  company_id: string;
  store_id: string;
  html: string;
};

export type SaleReceiptCopyStore = {
  insert(record: SaleReceiptCopyRecord): Promise<{ error: { code?: string; message?: string } | null }>;
  selectBySaleId(saleId: string): Promise<{
    data: SaleReceiptCopyRecord | null;
    error: { message?: string } | null;
  }>;
};

const UNIQUE_VIOLATION = '23505';

export const saveSaleReceiptCopy = async (
  store: SaleReceiptCopyStore,
  record: SaleReceiptCopyRecord
): Promise<{ ok: true; html: string } | { ok: false }> => {
  const html = sanitizeReceiptHtml(record.html);
  if (!record.sale_id || !html.trim()) {
    return { ok: false };
  }

  const existing = await store.selectBySaleId(record.sale_id);
  if (existing.data?.html) {
    return { ok: true, html: existing.data.html };
  }

  const inserted = await store.insert({
    ...record,
    html,
  });

  if (!inserted.error) {
    return { ok: true, html };
  }

  if (inserted.error.code === UNIQUE_VIOLATION) {
    const raced = await store.selectBySaleId(record.sale_id);
    if (raced.data?.html) {
      return { ok: true, html: raced.data.html };
    }
  }

  return { ok: false };
};

export const extractProcessSaleId = (data: unknown): string | null => {
  if (typeof data === 'string' && data.trim()) return data;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return null;
  const record = row as { sale_id?: unknown; id?: unknown };
  const saleId = record.sale_id ?? record.id;
  return typeof saleId === 'string' && saleId.trim() ? saleId : null;
};

export const extractProcessSaleInvoiceNumber = (data: unknown): string | null => {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return null;
  const invoiceNumber = (row as { invoice_number?: unknown }).invoice_number;
  return typeof invoiceNumber === 'string' && invoiceNumber.trim() ? invoiceNumber : null;
};

export const resolvePendingSaleCashierId = (pendingSale: {
  cashier_id?: string | null;
  saleParams?: { p_cashier_id?: unknown } | null;
}): string =>
  String(pendingSale.cashier_id ?? pendingSale.saleParams?.p_cashier_id ?? '').trim();

export const canPersistOriginalPendingReceiptCopy = (
  originalCashierId: string,
  currentUserId: string | null | undefined
): boolean => {
  const original = String(originalCashierId ?? '').trim();
  const current = String(currentUserId ?? '').trim();
  return Boolean(original && current && original === current);
};

export const loadSaleReceiptCopy = async (
  store: SaleReceiptCopyStore,
  saleId: string
): Promise<string | null> => {
  if (!saleId) return null;
  const result = await store.selectBySaleId(saleId);
  if (result.error || !result.data?.html) return null;
  return sanitizeReceiptHtml(result.data.html);
};

export const createMemoryReceiptCopyStore = (): SaleReceiptCopyStore & {
  rows: Map<string, SaleReceiptCopyRecord>;
} => {
  const rows = new Map<string, SaleReceiptCopyRecord>();
  return {
    rows,
    async insert(record) {
      if (rows.has(record.sale_id)) {
        return { error: { code: UNIQUE_VIOLATION, message: 'duplicate key' } };
      }
      rows.set(record.sale_id, { ...record });
      return { error: null };
    },
    async selectBySaleId(saleId) {
      return { data: rows.get(saleId) ?? null, error: null };
    },
  };
};
