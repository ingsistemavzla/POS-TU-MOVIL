-- ============================================================================
-- R01 — Consultas SQL READ-ONLY de certificación (NO EJECUTAR escritura)
-- ============================================================================

-- A) Configuración comercial vigente
SELECT
  company_id,
  web_adjustment_method,
  web_adjustment_rate,
  manual_bcv_rate,
  web_tax_percentage,
  web_financing_percentage,
  updated_at
FROM public.system_settings
ORDER BY company_id;

-- B) Baseline catálogo (antes de migrar R01)
SELECT
  COUNT(*) AS productos,
  COUNT(*) FILTER (WHERE sale_price_usd IS DISTINCT FROM price_nacional_usd) AS alias_divergente,
  SUM(price_internacional_usd) AS suma_internacional,
  SUM(price_nacional_usd) AS suma_nacional
FROM public.get_public_web_products_catalog();

-- Huella completa (exportar/guardar resultado)
SELECT
  id,
  sku,
  name,
  price_internacional_usd,
  price_nacional_usd,
  sale_price_usd
FROM public.get_public_web_products_catalog()
ORDER BY name;

-- C) Simulación matemática del impacto R01 sobre configuración vigente (sin modificar datos)
-- Usa settings actuales: ajustado Base 1 → financiamiento → ROUND 2 → ROUND entero
WITH ss AS (
  SELECT *
  FROM public.system_settings
  ORDER BY company_id
  LIMIT 1
),
base AS (
  SELECT
    c.id,
    c.name,
    c.price_internacional_usd AS internacional_actual,
    c.price_nacional_usd AS nacional_actual,
    ROUND(
      CASE
        WHEN COALESCE(ss.web_adjustment_method, 'RATE') = 'PERCENTAGE' THEN
          c.price_internacional_usd * (1 + COALESCE(ss.web_tax_percentage, 0) / 100)
        WHEN ss.web_adjustment_rate IS NULL OR ss.manual_bcv_rate IS NULL OR ss.manual_bcv_rate = 0 THEN
          c.price_internacional_usd
        ELSE
          c.price_internacional_usd * (ss.web_adjustment_rate / NULLIF(ss.manual_bcv_rate, 0))
      END
    ) AS ajustado_base1,
    COALESCE(ss.web_financing_percentage, 0) AS fin_pct
  FROM public.get_public_web_products_catalog() c
  CROSS JOIN ss
),
sim AS (
  SELECT
    id,
    name,
    internacional_actual,
    nacional_actual,
    ajustado_base1,
    ROUND(ajustado_base1 * (1 + fin_pct / 100), 2) AS post_financiamiento_2dec,
    ROUND(ROUND(ajustado_base1 * (1 + fin_pct / 100), 2)) AS nacional_r01_simulado
  FROM base
)
SELECT
  COUNT(*) AS productos,
  COUNT(*) FILTER (WHERE nacional_actual IS DISTINCT FROM nacional_r01_simulado) AS precios_que_cambiarian,
  SUM(nacional_actual) AS suma_nacional_actual,
  SUM(nacional_r01_simulado) AS suma_nacional_r01,
  SUM(nacional_r01_simulado - nacional_actual) AS delta_suma_nacional
FROM sim;

-- Muestra de diferencias (si financiamiento > 0)
WITH ss AS (
  SELECT * FROM public.system_settings ORDER BY company_id LIMIT 1
),
base AS (
  SELECT
    c.name,
    c.price_nacional_usd AS nacional_actual,
    ROUND(
      CASE
        WHEN COALESCE(ss.web_adjustment_method, 'RATE') = 'PERCENTAGE' THEN
          c.price_internacional_usd * (1 + COALESCE(ss.web_tax_percentage, 0) / 100)
        WHEN ss.web_adjustment_rate IS NULL OR ss.manual_bcv_rate IS NULL OR ss.manual_bcv_rate = 0 THEN
          c.price_internacional_usd
        ELSE
          c.price_internacional_usd * (ss.web_adjustment_rate / NULLIF(ss.manual_bcv_rate, 0))
      END
    ) AS ajustado_base1,
    COALESCE(ss.web_financing_percentage, 0) AS fin_pct,
    c.price_internacional_usd
  FROM public.get_public_web_products_catalog() c
  CROSS JOIN ss
)
SELECT
  name,
  price_internacional_usd,
  nacional_actual,
  ROUND(ajustado_base1 * (1 + fin_pct / 100), 2) AS post_fin_2dec,
  ROUND(ROUND(ajustado_base1 * (1 + fin_pct / 100), 2)) AS nacional_r01
FROM base
WHERE nacional_actual IS DISTINCT FROM ROUND(ROUND(ajustado_base1 * (1 + fin_pct / 100), 2))
ORDER BY name
LIMIT 50;

-- D) Post-migración (ejecutar DESPUÉS de aplicar R01; solo lectura)
-- SELECT COUNT(*) AS productos,
--   COUNT(*) FILTER (WHERE sale_price_usd IS DISTINCT FROM price_nacional_usd) AS alias_divergente,
--   SUM(price_internacional_usd) AS suma_internacional,
--   SUM(price_nacional_usd) AS suma_nacional
-- FROM public.get_public_web_products_catalog();
--
-- Verificar internacional intacto vs baseline B.
-- Verificar alias_divergente = 0.
-- Verificar COUNT productos igual al baseline.
