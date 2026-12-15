import { describe, expect, it } from 'vitest';
import {
  applyCommercialInflation,
  applyFinancingPercentage,
  assertValidFinancingPercentage,
  coalesceFinancingPercentage,
  computeWebNationalFinalUsd,
  computeWebNationalPriceBreakdown,
  roundBase1,
  roundMoney2,
} from './webNationalPrice';

describe('webNationalPrice — redondeos', () => {
  it('roundBase1: >=0.5 sube, <0.5 baja', () => {
    expect(roundBase1(187.5)).toBe(188);
    expect(roundBase1(172.4)).toBe(172);
    expect(roundBase1(172.5)).toBe(173);
  });

  it('roundMoney2 a dos decimales', () => {
    expect(roundMoney2(206.8)).toBe(206.8);
    expect(roundMoney2(189.2)).toBe(189.2);
    expect(roundMoney2(100.005)).toBe(100.01);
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

describe('webNationalPrice — RATE con 0% financiamiento', () => {
  const settings = {
    web_adjustment_method: 'RATE' as const,
    web_adjustment_rate: 50,
    manual_bcv_rate: 40,
    web_tax_percentage: 0,
    web_financing_percentage: 0,
  };

  it('ejemplo gerencial 150 → 188 sin financiamiento', () => {
    // 150 * 50/40 = 187.5 → ROUND → 188
    expect(applyCommercialInflation(150, settings)).toBeCloseTo(187.5, 10);
    const b = computeWebNationalPriceBreakdown(150, settings);
    expect(b.nationalAdjustedUsd).toBe(188);
    expect(b.nationalFinalUsd).toBe(188);
    expect(b.financingIncrementUsd).toBe(0);
    expect(b.internationalUsd).toBe(150);
  });

  it('configuración productiva 150 × 1080/939.32 → 172', () => {
    const prod = {
      web_adjustment_method: 'RATE' as const,
      web_adjustment_rate: 1080,
      manual_bcv_rate: 939.32,
      web_financing_percentage: 0,
    };
    const inflated = applyCommercialInflation(150, prod);
    expect(roundBase1(inflated)).toBe(172);
    expect(computeWebNationalFinalUsd(150, prod)).toBe(172);
  });
});

describe('webNationalPrice — PERCENTAGE con 0% financiamiento', () => {
  it('150 + 5% → ROUND 158; final 158', () => {
    const settings = {
      web_adjustment_method: 'PERCENTAGE' as const,
      web_tax_percentage: 5,
      web_financing_percentage: 0,
    };
    // 150 * 1.05 = 157.5 → 158
    const b = computeWebNationalPriceBreakdown(150, settings);
    expect(b.nationalAdjustedUsd).toBe(158);
    expect(b.nationalFinalUsd).toBe(158);
    expect(b.internationalUsd).toBe(150);
  });
});

describe('webNationalPrice — RATE con financiamiento', () => {
  it('ejemplo obligatorio 150 → 188 → 10% → 206.80', () => {
    const settings = {
      web_adjustment_method: 'RATE' as const,
      web_adjustment_rate: 50,
      manual_bcv_rate: 40,
      web_financing_percentage: 10,
    };
    const b = computeWebNationalPriceBreakdown(150, settings);
    expect(b.nationalAdjustedUsd).toBe(188);
    expect(b.financingIncrementUsd).toBe(18.8);
    expect(b.nationalFinalUsd).toBe(206.8);
    expect(b.internationalUsd).toBe(150);
  });

  it('ejemplo productivo 150 → 172 → 10% → 189.20', () => {
    const settings = {
      web_adjustment_method: 'RATE' as const,
      web_adjustment_rate: 1080,
      manual_bcv_rate: 939.32,
      web_financing_percentage: 10,
    };
    const b = computeWebNationalPriceBreakdown(150, settings);
    expect(b.nationalAdjustedUsd).toBe(172);
    expect(b.nationalFinalUsd).toBe(189.2);
    expect(b.financingIncrementUsd).toBe(17.2);
    expect(b.internationalUsd).toBe(150);
  });
});

describe('webNationalPrice — PERCENTAGE con financiamiento', () => {
  it('150 → 158 → 10% → 173.80', () => {
    const settings = {
      web_adjustment_method: 'PERCENTAGE' as const,
      web_tax_percentage: 5,
      web_financing_percentage: 10,
    };
    const b = computeWebNationalPriceBreakdown(150, settings);
    expect(b.nationalAdjustedUsd).toBe(158);
    expect(b.nationalFinalUsd).toBe(173.8);
  });
});

describe('webNationalPrice — porcentajes decimales y límites de redondeo', () => {
  it('financiamiento decimal 2.5% sobre 200 → 205.00', () => {
    expect(applyFinancingPercentage(200, 2.5)).toBe(205);
  });

  it('financiamiento 0.01% sobre 100 → 100.01', () => {
    expect(applyFinancingPercentage(100, 0.01)).toBe(100.01);
  });

  it('inflado exactamente .5 sube (Base 1)', () => {
    // 100 * 1.005 = 100.5 → 101
    const settings = {
      web_adjustment_method: 'PERCENTAGE' as const,
      web_tax_percentage: 0.5,
      web_financing_percentage: 0,
    };
    expect(computeWebNationalFinalUsd(100, settings)).toBe(101);
  });
});

describe('webNationalPrice — fallbacks', () => {
  it('configuración ausente: nacional = POS, financiamiento 0', () => {
    const b = computeWebNationalPriceBreakdown(150, null);
    expect(b.nationalAdjustedUsd).toBe(150);
    expect(b.nationalFinalUsd).toBe(150);
    expect(b.internationalUsd).toBe(150);
  });

  it('financing null coalesce a 0', () => {
    const settings = {
      web_adjustment_method: 'RATE' as const,
      web_adjustment_rate: 50,
      manual_bcv_rate: 40,
      web_financing_percentage: null,
    };
    expect(computeWebNationalFinalUsd(150, settings)).toBe(188);
  });

  it('BCV nulo o cero preserva fallback (precio POS) + financiamiento', () => {
    const nullBcv = {
      web_adjustment_method: 'RATE' as const,
      web_adjustment_rate: 1080,
      manual_bcv_rate: null,
      web_financing_percentage: 10,
    };
    // Sin inflado → adjusted = ROUND(150)=150 → 165.00
    expect(computeWebNationalFinalUsd(150, nullBcv)).toBe(165);

    const zeroBcv = { ...nullBcv, manual_bcv_rate: 0 };
    expect(computeWebNationalFinalUsd(150, zeroBcv)).toBe(165);
  });
});

describe('webNationalPrice — paridad con fórmula SQL documentada', () => {
  it('SQL: ROUND(ROUND(150*1080/939.32) * (1+10/100), 2) = 189.20', () => {
    const adjusted = roundBase1(150 * (1080 / 939.32));
    expect(adjusted).toBe(172);
    const sqlLike = roundMoney2(adjusted * (1 + 10 / 100));
    // roundMoney2(189.2) — applyFinancingPercentage usa aritmética entera equivalente
    expect(applyFinancingPercentage(adjusted, 10)).toBe(189.2);
    expect(sqlLike).toBe(189.2);
  });

  it('SQL: ROUND(ROUND(150*50/40) * 1.10, 2) = 206.80', () => {
    const adjusted = roundBase1(150 * (50 / 40));
    expect(adjusted).toBe(188);
    expect(applyFinancingPercentage(adjusted, 10)).toBe(206.8);
  });

  it('precio internacional nunca se modifica por la fórmula nacional', () => {
    const b = computeWebNationalPriceBreakdown(150.55, {
      web_adjustment_method: 'RATE',
      web_adjustment_rate: 1080,
      manual_bcv_rate: 939.32,
      web_financing_percentage: 12.34,
    });
    expect(b.internationalUsd).toBe(150.55);
    expect(b.internationalUsd).not.toBe(b.nationalFinalUsd);
  });
});
