import { describe, expect, it } from 'vitest';
import {
  applyCommercialInflation,
  applyFinancingPercentage,
  assertValidFinancingPercentage,
  coalesceFinancingPercentage,
  computeWebNationalFinalUsd,
  computeWebNationalPriceBreakdown,
  roundBase1,
  roundCommercialFinal,
  roundMoney2,
} from './webNationalPrice';

describe('webNationalPrice — redondeos', () => {
  it('roundBase1 intermedio: ≥0.5 sube (regla distinta del paso final solo en cadena)', () => {
    expect(roundBase1(187.5)).toBe(188);
    expect(roundBase1(172.4)).toBe(172);
    expect(roundBase1(172.5)).toBe(173);
  });

  it('roundMoney2 a dos decimales (centavos)', () => {
    expect(roundMoney2(206.8)).toBe(206.8);
    expect(roundMoney2(189.2)).toBe(189.2);
    expect(roundMoney2(100.005)).toBe(100.01);
  });

  it('roundCommercialFinal R01 — casos obligatorios gerencia', () => {
    expect(roundCommercialFinal(9.49)).toBe(9);
    expect(roundCommercialFinal(9.5)).toBe(10);
    expect(roundCommercialFinal(9.51)).toBe(10);
    expect(roundCommercialFinal(99.49)).toBe(99);
    expect(roundCommercialFinal(99.5)).toBe(100);
    expect(roundCommercialFinal(99.51)).toBe(100);
    expect(roundCommercialFinal(198.49)).toBe(198);
    expect(roundCommercialFinal(198.5)).toBe(199);
    expect(roundCommercialFinal(198.51)).toBe(199);
    expect(roundCommercialFinal(202.02)).toBe(202);
    expect(roundCommercialFinal(189.2)).toBe(189);
    expect(roundCommercialFinal(206.8)).toBe(207);
  });

  it('roundCommercialFinal: normalización a centavos antes del entero', () => {
    // 10.499 → Math.round(cents)=1050 → 10.50 → ROUND entero → 11
    expect(roundCommercialFinal(10.499)).toBe(11);
    expect(roundCommercialFinal(12.345)).toBe(12);
    expect(roundCommercialFinal(12.5)).toBe(13);
    // Entero ya normalizado no cambia
    expect(roundCommercialFinal(100)).toBe(100);
    expect(roundCommercialFinal(100.0)).toBe(100);
  });
});

describe('webNationalPrice — financiamiento inválido', () => {
  it('rechaza negativos, NaN, ±Infinity y fuera de NUMERIC(5,2)', () => {
    expect(() => assertValidFinancingPercentage(-1)).toThrow(/negativo/i);
    expect(() => assertValidFinancingPercentage(Number.NaN)).toThrow(/finito/i);
    expect(() => assertValidFinancingPercentage(Number.POSITIVE_INFINITY)).toThrow(/finito/i);
    expect(() => assertValidFinancingPercentage(Number.NEGATIVE_INFINITY)).toThrow(/finito/i);
    expect(() => assertValidFinancingPercentage(1000)).toThrow(/999\.99|NUMERIC/i);
    expect(() => coalesceFinancingPercentage(-0.01)).toThrow(/negativo/i);
  });

  it('acepta el techo representable 999.99', () => {
    expect(() => assertValidFinancingPercentage(999.99)).not.toThrow();
    expect(() => assertValidFinancingPercentage(0)).not.toThrow();
  });

  it('ausente equivale a 0', () => {
    expect(coalesceFinancingPercentage(null)).toBe(0);
    expect(coalesceFinancingPercentage(undefined)).toBe(0);
  });
});

describe('webNationalPrice — financiamiento 0% (regresión: igual a Base 1)', () => {
  it('RATE 150 → 188 sin financiamiento', () => {
    const settings = {
      web_adjustment_method: 'RATE' as const,
      web_adjustment_rate: 50,
      manual_bcv_rate: 40,
      web_financing_percentage: 0,
    };
    const b = computeWebNationalPriceBreakdown(150, settings);
    expect(b.nationalAdjustedUsd).toBe(188);
    expect(b.nationalAfterFinancingUsd).toBe(188);
    expect(b.nationalFinalUsd).toBe(188);
    expect(b.internationalUsd).toBe(150);
  });

  it('configuración productiva 150 × 1080/939.32 → 172', () => {
    const prod = {
      web_adjustment_method: 'RATE' as const,
      web_adjustment_rate: 1080,
      manual_bcv_rate: 939.32,
      web_financing_percentage: 0,
    };
    expect(roundBase1(applyCommercialInflation(150, prod))).toBe(172);
    expect(computeWebNationalFinalUsd(150, prod)).toBe(172);
  });

  it('PERCENTAGE 5%: 150 → 158', () => {
    const settings = {
      web_adjustment_method: 'PERCENTAGE' as const,
      web_tax_percentage: 5,
      web_financing_percentage: 0,
    };
    const b = computeWebNationalPriceBreakdown(150, settings);
    expect(b.nationalFinalUsd).toBe(158);
  });
});

describe('webNationalPrice — RATE/PERCENTAGE con financiamiento + R01', () => {
  it('150 → 188 → 10% → 206.80 → 207', () => {
    const settings = {
      web_adjustment_method: 'RATE' as const,
      web_adjustment_rate: 50,
      manual_bcv_rate: 40,
      web_financing_percentage: 10,
    };
    const b = computeWebNationalPriceBreakdown(150, settings);
    expect(b.nationalAdjustedUsd).toBe(188);
    expect(b.nationalAfterFinancingUsd).toBe(206.8);
    expect(b.nationalFinalUsd).toBe(207);
    expect(b.internationalUsd).toBe(150);
  });

  it('productivo 150 → 172 → 10% → 189.20 → 189', () => {
    const settings = {
      web_adjustment_method: 'RATE' as const,
      web_adjustment_rate: 1080,
      manual_bcv_rate: 939.32,
      web_financing_percentage: 10,
    };
    const b = computeWebNationalPriceBreakdown(150, settings);
    expect(b.nationalAdjustedUsd).toBe(172);
    expect(b.nationalAfterFinancingUsd).toBe(189.2);
    expect(b.nationalFinalUsd).toBe(189);
    expect(b.financingIncrementUsd).toBe(17); // 189 - 172
  });

  it('PERCENTAGE 5% + 10%: 150 → 158 → 173.80 → 174', () => {
    const settings = {
      web_adjustment_method: 'PERCENTAGE' as const,
      web_tax_percentage: 5,
      web_financing_percentage: 10,
    };
    const b = computeWebNationalPriceBreakdown(150, settings);
    expect(b.nationalAdjustedUsd).toBe(158);
    expect(b.nationalAfterFinancingUsd).toBe(173.8);
    expect(b.nationalFinalUsd).toBe(174);
  });
});

describe('webNationalPrice — fallbacks e internacional', () => {
  it('configuración ausente: nacional = POS', () => {
    const b = computeWebNationalPriceBreakdown(150, null);
    expect(b.nationalFinalUsd).toBe(150);
    expect(b.internationalUsd).toBe(150);
  });

  it('financing null coalesce a 0', () => {
    expect(
      computeWebNationalFinalUsd(150, {
        web_adjustment_method: 'RATE',
        web_adjustment_rate: 50,
        manual_bcv_rate: 40,
        web_financing_percentage: null,
      })
    ).toBe(188);
  });

  it('BCV nulo/cero: sin inflado + 10% → 165 → R01 165', () => {
    const nullBcv = {
      web_adjustment_method: 'RATE' as const,
      web_adjustment_rate: 1080,
      manual_bcv_rate: null,
      web_financing_percentage: 10,
    };
    expect(computeWebNationalFinalUsd(150, nullBcv)).toBe(165);
    expect(computeWebNationalFinalUsd(150, { ...nullBcv, manual_bcv_rate: 0 })).toBe(165);
  });

  it('precio internacional nunca se modifica', () => {
    const b = computeWebNationalPriceBreakdown(150.55, {
      web_adjustment_method: 'RATE',
      web_adjustment_rate: 1080,
      manual_bcv_rate: 939.32,
      web_financing_percentage: 12.34,
    });
    expect(b.internationalUsd).toBe(150.55);
  });
});

describe('webNationalPrice — paridad con fórmula SQL documentada', () => {
  it('ROUND(ROUND(172 * 1.10, 2)) = 189', () => {
    const afterFin = applyFinancingPercentage(172, 10);
    expect(afterFin).toBe(189.2);
    expect(roundCommercialFinal(afterFin)).toBe(189);
  });

  it('ROUND(ROUND(188 * 1.10, 2)) = 207', () => {
    const afterFin = applyFinancingPercentage(188, 10);
    expect(afterFin).toBe(206.8);
    expect(roundCommercialFinal(afterFin)).toBe(207);
  });

  it('Bs a partir del nacional definitivo (entero × BCV)', () => {
    const b = computeWebNationalPriceBreakdown(150, {
      web_adjustment_method: 'RATE',
      web_adjustment_rate: 1080,
      manual_bcv_rate: 939.32,
      web_financing_percentage: 10,
    });
    expect(b.nationalFinalUsd).toBe(189);
    expect(roundMoney2(b.nationalFinalUsd * 939.32)).toBe(177531.48);
  });
});
