/**
 * Precio nacional WEB:
 * comercial (RATE|PERCENTAGE) → ROUND Base 1 → financiamiento → centavos → ROUND entero.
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
  /** Porcentaje aplicado (0 si ausente) */
  financingPercentage: number;
  /** final - adjusted (en USD, tras redondeo final) */
  financingIncrementUsd: number;
  /**
   * Precio tras financiamiento, normalizado a 2 decimales (centavos),
   * antes del ROUND final a entero.
   */
  nationalAfterFinancingUsd: number;
  /** ROUND convencional a entero (≥0.50 sube) — precio nacional definitivo */
  nationalFinalUsd: number;
  /** Igual al POS, sin inflado ni financiamiento */
  internationalUsd: number;
}

/** ROUND al entero más cercano (Base 1), equivalente a ROUND() de Postgres. ≥0.5 sube. */
export function roundBase1(value: number): number {
  if (!Number.isFinite(value)) return value;
  return Math.round(value);
}

/**
 * Normaliza a centavos (2 decimales), equivalente a ROUND(value, 2) en NUMERIC.
 * Aritmética en enteros para evitar residuos de coma flotante.
 */
export function roundMoney2(value: number): number {
  if (!Number.isFinite(value)) return value;
  return Math.round(value * 100) / 100;
}

/**
 * Redondeo comercial final R01: normaliza a centavos y ROUND convencional a entero.
 * ≥ 0.50 → arriba; < 0.50 → abajo. Paridad con ROUND(ROUND(v, 2)) en PostgreSQL.
 */
export function roundCommercialFinal(value: number): number {
  if (!Number.isFinite(value)) return value;
  const cents = Math.round(value * 100);
  return Math.round(cents / 100);
}

/** Techo del tipo PostgreSQL NUMERIC(5,2) con CHECK ≥ 0. */
export const WEB_FINANCING_PERCENTAGE_MAX = 999.99;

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
 * Financiamiento → normalización a centavos (aún sin ROUND final a entero).
 * factor en centésimas de punto porcentual para paridad con SQL.
 */
export function applyFinancingPercentage(
  nationalAdjustedUsd: number,
  financingPercentage: number | null | undefined
): number {
  const pct = coalesceFinancingPercentage(financingPercentage);
  if (pct === 0) return roundMoney2(nationalAdjustedUsd);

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
  const nationalAfterFinancingUsd = applyFinancingPercentage(
    nationalAdjustedUsd,
    financingPercentage
  );
  const nationalFinalUsd = roundCommercialFinal(nationalAfterFinancingUsd);
  const financingIncrementUsd = roundMoney2(nationalFinalUsd - nationalAdjustedUsd);

  return {
    originalPosUsd: original,
    nationalAdjustedUsd,
    financingPercentage,
    financingIncrementUsd,
    nationalAfterFinancingUsd,
    nationalFinalUsd,
    internationalUsd: original,
  };
}

/** Precio nacional definitivo (alias sale_price_usd / price_nacional_usd). */
export function computeWebNationalFinalUsd(
  salePriceUsd: number,
  settings: WebNationalPriceSettings | null | undefined
): number {
  return computeWebNationalPriceBreakdown(salePriceUsd, settings).nationalFinalUsd;
}
