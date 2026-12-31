-- CASO-016 | PROPUESTA LOCAL. NO EJECUTAR en producción ni en 5432.
-- Copia inmutable del ticket original, una por sale_id.
-- No altera sales, sale_items, process_sale, precios, cola ni pagos.

BEGIN;

CREATE TABLE IF NOT EXISTS public.sale_receipt_copies (
  sale_id uuid PRIMARY KEY REFERENCES public.sales(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id),
  store_id uuid NOT NULL REFERENCES public.stores(id),
  html text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.users(id),
  CONSTRAINT sale_receipt_copies_html_not_blank CHECK (length(btrim(html)) > 0)
);

COMMENT ON TABLE public.sale_receipt_copies IS
  'Copia original del ticket térmico. Una fila por venta. No se sobrescribe.';

CREATE OR REPLACE FUNCTION public.sale_receipt_copy_actor()
RETURNS TABLE (
  user_id uuid,
  company_id uuid,
  role text,
  assigned_store_id uuid,
  active boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT u.id, u.company_id, u.role, u.assigned_store_id, u.active
  FROM public.users u
  WHERE u.auth_user_id = auth.uid()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.can_access_sale_receipt_copy(p_sale_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor record;
  v_sale record;
BEGIN
  IF auth.uid() IS NULL OR p_sale_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_actor FROM public.sale_receipt_copy_actor();
  IF v_actor.user_id IS NULL OR v_actor.active IS DISTINCT FROM true THEN
    RETURN false;
  END IF;

  SELECT s.id, s.company_id, s.store_id, s.cashier_id
  INTO v_sale
  FROM public.sales s
  WHERE s.id = p_sale_id;

  IF v_sale.id IS NULL OR v_sale.company_id IS DISTINCT FROM v_actor.company_id THEN
    RETURN false;
  END IF;

  IF v_actor.role = 'admin' THEN
    RETURN true;
  END IF;

  IF v_actor.role = 'manager' THEN
    RETURN v_actor.assigned_store_id IS NOT NULL
       AND v_actor.assigned_store_id = v_sale.store_id;
  END IF;

  IF v_actor.role = 'cashier' THEN
    RETURN v_sale.cashier_id = v_actor.user_id
        OR (v_actor.assigned_store_id IS NOT NULL AND v_actor.assigned_store_id = v_sale.store_id);
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.can_insert_sale_receipt_copy(p_sale_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor record;
  v_sale record;
BEGIN
  IF auth.uid() IS NULL OR p_sale_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_actor FROM public.sale_receipt_copy_actor();
  IF v_actor.user_id IS NULL OR v_actor.active IS DISTINCT FROM true THEN
    RETURN false;
  END IF;

  SELECT s.id, s.company_id, s.store_id, s.cashier_id
  INTO v_sale
  FROM public.sales s
  WHERE s.id = p_sale_id;

  IF v_sale.id IS NULL THEN
    RETURN false;
  END IF;

  IF v_sale.cashier_id IS DISTINCT FROM v_actor.user_id
     OR v_sale.company_id IS DISTINCT FROM v_actor.company_id THEN
    RETURN false;
  END IF;

  IF v_actor.role = 'admin' THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.stores st
      WHERE st.id = v_sale.store_id
        AND st.company_id = v_actor.company_id
    );
  END IF;

  RETURN v_actor.assigned_store_id IS NOT NULL
     AND v_sale.store_id IS NOT DISTINCT FROM v_actor.assigned_store_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.sale_receipt_copies_prevent_overwrite()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'CASO016: la copia original del ticket no se puede sobrescribir';
END;
$$;

DROP TRIGGER IF EXISTS trg_sale_receipt_copies_no_update ON public.sale_receipt_copies;
CREATE TRIGGER trg_sale_receipt_copies_no_update
  BEFORE UPDATE ON public.sale_receipt_copies
  FOR EACH ROW
  EXECUTE FUNCTION public.sale_receipt_copies_prevent_overwrite();

ALTER TABLE public.sale_receipt_copies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sale_receipt_copies_select ON public.sale_receipt_copies;
CREATE POLICY sale_receipt_copies_select
  ON public.sale_receipt_copies
  FOR SELECT
  TO authenticated
  USING (public.can_access_sale_receipt_copy(sale_id));

DROP POLICY IF EXISTS sale_receipt_copies_insert ON public.sale_receipt_copies;
CREATE POLICY sale_receipt_copies_insert
  ON public.sale_receipt_copies
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.can_insert_sale_receipt_copy(sale_id)
    AND EXISTS (
      SELECT 1
      FROM public.sales s
      WHERE s.id = sale_id
        AND s.company_id = sale_receipt_copies.company_id
        AND s.store_id = sale_receipt_copies.store_id
    )
  );

REVOKE ALL ON TABLE public.sale_receipt_copies FROM PUBLIC;
REVOKE ALL ON TABLE public.sale_receipt_copies FROM anon;
REVOKE ALL ON TABLE public.sale_receipt_copies FROM authenticated;
GRANT SELECT, INSERT ON TABLE public.sale_receipt_copies TO authenticated;
GRANT ALL ON TABLE public.sale_receipt_copies TO postgres;
GRANT ALL ON TABLE public.sale_receipt_copies TO service_role;

REVOKE ALL ON FUNCTION public.sale_receipt_copy_actor() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_sale_receipt_copy(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_insert_sale_receipt_copy(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sale_receipt_copy_actor() TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_sale_receipt_copy(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_insert_sale_receipt_copy(uuid) TO authenticated;

COMMIT;
