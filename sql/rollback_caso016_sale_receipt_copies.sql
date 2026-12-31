-- CASO-016 | PROPUESTA LOCAL. NO EJECUTAR en producción ni en 5432.
-- Revierte solo la tabla de copias del ticket. No toca ventas históricas.

BEGIN;

DROP TRIGGER IF EXISTS trg_sale_receipt_copies_no_update ON public.sale_receipt_copies;
DROP POLICY IF EXISTS sale_receipt_copies_insert ON public.sale_receipt_copies;
DROP POLICY IF EXISTS sale_receipt_copies_select ON public.sale_receipt_copies;
DROP TABLE IF EXISTS public.sale_receipt_copies;
DROP FUNCTION IF EXISTS public.sale_receipt_copies_prevent_overwrite();
DROP FUNCTION IF EXISTS public.can_insert_sale_receipt_copy(uuid);
DROP FUNCTION IF EXISTS public.can_access_sale_receipt_copy(uuid);
DROP FUNCTION IF EXISTS public.sale_receipt_copy_actor();

COMMIT;
