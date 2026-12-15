-- ============================================================================
-- Porcentaje adicional de financiamiento WEB (post ROUND Base 1)
-- ============================================================================
-- NO EJECUTAR desde el agente: revisión y aplicación por el operador.
--
-- Agrega system_settings.web_financing_percentage (DEFAULT 0, NOT NULL).
-- Actualiza el cuerpo de get_public_web_products_catalog SIN cambiar firma ni contrato.
--
-- Orden: inflado comercial → ROUND Base 1 → × (1 + pct/100) → ROUND(, 2).
-- price_internacional_usd = products.sale_price_usd (intacto).
-- sale_price_usd (alias público) = price_nacional_usd (final con financiamiento).
--
-- Tipo NUMERIC(5,2): rango representable con CHECK >= 0 → 0.00 .. 999.99
-- (límite del tipo, no un tope comercial arbitrario de negocio).
-- ============================================================================

ALTER TABLE public.system_settings
  ADD COLUMN IF NOT EXISTS web_financing_percentage NUMERIC(5,2) NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.system_settings.web_financing_percentage IS
  'Porcentaje adicional de financiamiento WEB, aplicado DESPUÉS del inflado comercial y ROUND Base 1. Fórmula: ROUND(nacional_ajustado * (1 + web_financing_percentage/100), 2). Independiente de RATE/PERCENTAGE. Rango representable NUMERIC(5,2) con CHECK: 0.00..999.99; rechaza NaN. Default 0 = sin cambio de precios.';

-- En PostgreSQL, NUMERIC admite NaN y (NaN >= 0) es TRUE; el techo 999.99 y la exclusión
-- explícita de NaN cierran el hueco que dejaría un CHECK (>= 0) solo.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'system_settings_web_financing_percentage_nonnegative'
      AND conrelid = 'public.system_settings'::regclass
  ) THEN
    ALTER TABLE public.system_settings
      ADD CONSTRAINT system_settings_web_financing_percentage_nonnegative
      CHECK (
        web_financing_percentage >= 0
        AND web_financing_percentage <= 999.99
        AND web_financing_percentage <> 'NaN'::numeric
      );
  END IF;
END $$;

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

    -- sale_price_usd = alias público de price_nacional_usd (final con financiamiento)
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

    -- price_internacional_usd: POS original, decimales intactos (sin inflado ni financiamiento)
    p.sale_price_usd::numeric(15,2) AS price_internacional_usd,

    -- price_nacional_usd: comercial + ROUND Base 1 + financiamiento + ROUND 2 decimales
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

-- Sin GRANT: CREATE OR REPLACE conserva los permisos productivos existentes
-- (PUBLIC, anon, authenticated, service_role). No ampliar ACL.
