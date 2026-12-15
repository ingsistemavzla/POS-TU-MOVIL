/**
 * Precio nacional WEB: fórmula comercial (RATE|PERCENTAGE) + ROUND Base 1
 * + porcentaje adicional de financiamiento (2 decimales).
 * Debe coincidir con get_public_web_products_catalog.
 */

export type WebAdjustmentMethod = 'RATE' | 'PERCENTAGE';

export interface WebNationalPriceSettings {
  web_adjustment_method?: WebAdjustmentMethod | null;
  web_adjustment_rate?: number | null;
  manual_bcv_rate?: number | null;
  web_tax_percentage?: number | null;
  web_financing_percentage?: number | null;
}

export interface WebNationalPriceBreakdown {
  /** products.sale_price_usd */
  originalPosUsd: number;
  /** Tras fórmula comercial + ROUND Base 1 (entero) */
  nationalAdjustedUsd: number;
  /** Porcentaje aplicado (0 si ausente/inválido tratado como ausente en coalesce) */
  financingPercentage: number;
  /** final - adjusted */
  financingIncrementUsd: number;
  /** ROUND(adjusted × (1 + pct/100), 2) */
  nationalFinalUsd: number;
  /** Igual al POS, sin inflado ni financiamiento */
  internationalUsd: number;
}

/** ROUND al entero más cercano (Base 1), equivalente a ROUND() de Postgres. */
export function roundBase1(value: number): number {
  if (!Number.isFinite(value)) return value;
  return Math.round(value);
}

/**
 * ROUND(value, 2) con aritmética en centavos para evitar errores de coma flotante
 * en el paso de financiamiento (p. ej. 172 × 1.10 → 189.20).
 */
export function roundMoney2(value: number): number {
  if (!Number.isFinite(value)) return value;
  return Math.round(value * 100) / 100;
}

/** Techo del tipo PostgreSQL NUMERIC(5,2) con CHECK >= 0 (no es tope comercial de negocio). */
export const WEB_FINANCING_PERCENTAGE_MAX = 999.99;

/**
 * Valida porcentaje de financiamiento para persistencia/UI.
 * Ausente/null no se valida aquí: use coalesceFinancingPercentage.
 * Alineado con CHECK de system_settings.web_financing_percentage.
 */
export function assertValidFinancingPercentage(value: number): void {
  if (!Number.isFinite(value)) {
    throw new Error('El porcentaje de financiamiento debe ser un número finito');
  }
  if (value < 0) {
    throw new Error('El porcentaje de financiamiento no puede ser negativo');
  }
  if (value > WEB_FINANCING_PERCENTAGE_MAX) {
    throw new Error(
      `El porcentaje de financiamiento no puede superar ${WEB_FINANCING_PERCENTAGE_MAX} (límite del tipo NUMERIC(5,2))`
    );
  }
}

/** COALESCE(pct, 0); rechaza negativos y no finitos lanzando error. */
export function coalesceFinancingPercentage(value: number | null | undefined): number {
  if (value == null) return 0;
  assertValidFinancingPercentage(value);
  return value;
}

/**
 * Inflado comercial sin redondeo (misma lógica que el CASE de la RPC).
 * Fallback: sin settings / tasas nulas o BCV=0 → precio POS.
 */
export function applyCommercialInflation(
  salePriceUsd: number,
  settings: WebNationalPriceSettings | null | undefined
): number {
  if (!Number.isFinite(salePriceUsd)) return salePriceUsd;
  if (!settings) return salePriceUsd;

  const method = settings.web_adjustment_method ?? 'RATE';

  if (method === 'PERCENTAGE') {
    const pct = settings.web_tax_percentage ?? 0;
    if (!Number.isFinite(pct) || pct === 0) return salePriceUsd;
    // Evitar 100 * 1.005 → 100.499999… (rompería ROUND Base 1 en el límite .5)
    const pctBasis = Math.round(pct * 100);
    return (salePriceUsd * (10000 + pctBasis)) / 10000;
  }

  const adj = settings.web_adjustment_rate;
  const bcv = settings.manual_bcv_rate;
  if (adj == null || bcv == null || !Number.isFinite(adj) || !Number.isFinite(bcv) || bcv === 0) {
    return salePriceUsd;
  }
  return salePriceUsd * (adj / bcv);
}

/**
 * precio_final = ROUND(nacional_ajustado × (1 + pct/100), 2)
 * Usa factor en centésimas de punto porcentual para paridad con SQL.
 */
export function applyFinancingPercentage(
  nationalAdjustedUsd: number,
  financingPercentage: number | null | undefined
): number {
  const pct = coalesceFinancingPercentage(financingPercentage);
  if (pct === 0) return roundMoney2(nationalAdjustedUsd);

  // pct con 2 decimales → basis (10.55% → 1055); factor = (10000+basis)/10000
  const pctBasis = Math.round(pct * 100);
  return Math.round((nationalAdjustedUsd * (10000 + pctBasis)) / 100) / 100;
}

export function computeWebNationalPriceBreakdown(
  salePriceUsd: number,
  settings: WebNationalPriceSettings | null | undefined
): WebNationalPriceBreakdown {
  const original = Number.isFinite(salePriceUsd) ? salePriceUsd : 0;
  const inflated = applyCommercialInflation(original, settings);
  const nationalAdjustedUsd = roundBase1(inflated);
  const financingPercentage = settings?.web_financing_percentage == null
    ? 0
    : coalesceFinancingPercentage(settings.web_financing_percentage);
  const nationalFinalUsd = applyFinancingPercentage(nationalAdjustedUsd, financingPercentage);
  const financingIncrementUsd = roundMoney2(nationalFinalUsd - nationalAdjustedUsd);

  return {
    originalPosUsd: original,
    nationalAdjustedUsd,
    financingPercentage,
    financingIncrementUsd,
    nationalFinalUsd,
    internationalUsd: original,
  };
}

/** Precio nacional final publicado (alias sale_price_usd / price_nacional_usd). */
export function computeWebNationalFinalUsd(
  salePriceUsd: number,
  settings: WebNationalPriceSettings | null | undefined
): number {
  return computeWebNationalPriceBreakdown(salePriceUsd, settings).nationalFinalUsd;
}
