-- ============================================================================
-- REVERSIÓN R01: restaurar precio nacional con ROUND final a 2 decimales
-- ============================================================================
-- NO EJECUTAR salvo rollback autorizado.
-- Restaura el cuerpo vigente tras 20261215010000_add_web_financing_percentage.sql
-- (financiamiento + ROUND(,2), sin ROUND entero final).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_public_web_products_catalog()
RETURNS TABLE (
  id UUID,
  sku TEXT,
  barcode TEXT,
  name TEXT,
  category TEXT,
  sale_price_usd NUMERIC(15,2),
  price_internacional_usd NUMERIC(15,2),
  price_nacional_usd NUMERIC(15,2),
  tax_rate NUMERIC(5,2),
  active BOOLEAN,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  total_stock INTEGER,
  web_image_url TEXT,
  web_visible BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
AS $$
BEGIN
  RETURN QUERY
  SELECT
    p.id,
    p.sku,
    p.barcode,
    p.name,
    p.category,

    ROUND(
      (
        ROUND(
          CASE
            WHEN ss.id IS NULL THEN p.sale_price_usd
            WHEN COALESCE(ss.web_adjustment_method, 'RATE') = 'PERCENTAGE' THEN
              p.sale_price_usd * (1 + COALESCE(ss.web_tax_percentage, 0) / 100)
            WHEN ss.web_adjustment_rate IS NULL OR ss.manual_bcv_rate IS NULL OR ss.manual_bcv_rate = 0 THEN p.sale_price_usd
            ELSE p.sale_price_usd * (ss.web_adjustment_rate / NULLIF(ss.manual_bcv_rate, 0))
          END
        ) * (1 + COALESCE(ss.web_financing_percentage, 0) / 100)
      ),
      2
    )::numeric(15,2) AS sale_price_usd,

    p.sale_price_usd::numeric(15,2) AS price_internacional_usd,

    ROUND(
      (
        ROUND(
          CASE
            WHEN ss.id IS NULL THEN p.sale_price_usd
            WHEN COALESCE(ss.web_adjustment_method, 'RATE') = 'PERCENTAGE' THEN
              p.sale_price_usd * (1 + COALESCE(ss.web_tax_percentage, 0) / 100)
            WHEN ss.web_adjustment_rate IS NULL OR ss.manual_bcv_rate IS NULL OR ss.manual_bcv_rate = 0 THEN p.sale_price_usd
            ELSE p.sale_price_usd * (ss.web_adjustment_rate / NULLIF(ss.manual_bcv_rate, 0))
          END
        ) * (1 + COALESCE(ss.web_financing_percentage, 0) / 100)
      ),
      2
    )::numeric(15,2) AS price_nacional_usd,

    p.tax_rate,
    p.active,
    p.created_at,
    GREATEST(p.updated_at, COALESCE(wpm.updated_at, p.updated_at)) AS updated_at,
    COALESCE(SUM(i.qty), 0)::INTEGER AS total_stock,
    wpm.image_url AS web_image_url,
    CASE
      WHEN wpm.image_url IS NULL OR wpm.image_url = '' THEN false
      ELSE COALESCE(wpm.visible, false)
    END AS web_visible
  FROM public.products p
  LEFT JOIN public.inventories i ON p.id = i.product_id
  LEFT JOIN public.web_product_metadata wpm ON p.id = wpm.product_id
  LEFT JOIN public.system_settings ss ON ss.company_id = p.company_id
  WHERE p.active = true
    AND wpm.image_url IS NOT NULL
    AND wpm.image_url != ''
    AND COALESCE(wpm.visible, false) = true
  GROUP BY
    p.id,
    p.sku,
    p.barcode,
    p.name,
    p.category,
    p.sale_price_usd,
    p.tax_rate,
    p.active,
    p.created_at,
    p.updated_at,
    wpm.image_url,
    wpm.visible,
    wpm.updated_at,
    ss.id,
    ss.web_adjustment_method,
    ss.web_adjustment_rate,
    ss.manual_bcv_rate,
    ss.web_tax_percentage,
    ss.web_financing_percentage
  ORDER BY p.name;
END;
$$;

COMMENT ON FUNCTION public.get_public_web_products_catalog() IS
'Catálogo PÚBLICO. price_internacional_usd = POS. price_nacional_usd = inflado + ROUND Base 1 + financiamiento (web_financing_percentage) + ROUND 2 decimales. sale_price_usd = alias de price_nacional_usd.';

-- Sin GRANT: CREATE OR REPLACE conserva ACL productiva.
