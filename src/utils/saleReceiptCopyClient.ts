import { supabase } from '@/integrations/supabase/client';
import {
  RECEIPT_COPY_TABLE,
  type SaleReceiptCopyRecord,
  type SaleReceiptCopyStore,
} from './saleReceiptCopy';

export const createSupabaseReceiptCopyStore = (): SaleReceiptCopyStore => ({
  async insert(record: SaleReceiptCopyRecord) {
    const { error } = await (supabase as any).from(RECEIPT_COPY_TABLE).insert({
      sale_id: record.sale_id,
      company_id: record.company_id,
      store_id: record.store_id,
      html: record.html,
    });
    return {
      error: error
        ? { code: error.code, message: error.message }
        : null,
    };
  },
  async selectBySaleId(saleId: string) {
    const { data, error } = await (supabase as any)
      .from(RECEIPT_COPY_TABLE)
      .select('sale_id, company_id, store_id, html')
      .eq('sale_id', saleId)
      .maybeSingle();
    return {
      data: data
        ? {
            sale_id: data.sale_id,
            company_id: data.company_id,
            store_id: data.store_id,
            html: data.html,
          }
        : null,
      error: error ? { message: error.message } : null,
    };
  },
});
