import { describe, it, expect } from "vitest";
import {
  activateExclusiveFinancingProvider,
  buildProcessSaleFinancingFields,
  calculateAmountFromPercentage,
  calculateFinancedAmount,
  derivePercentageFromAmount,
  isFinancingInitialReady,
  isStep4FinancingContinueAllowed,
  mapMixedPaymentsForProcessSale,
  normalizePercentage,
  parsePercentageInitialInput,
  parseUsdInitialInput,
  snapToNearestFive,
  switchFinancingInitialMode,
} from "./financingInitialInput";

describe("financingInitialInput — Ley del 5 (modo porcentaje)", () => {
  it("snap y normalize a múltiplos de 5", () => {
    expect(snapToNearestFive(27)).toBe(25);
    expect(snapToNearestFive(28)).toBe(30);
    expect(normalizePercentage(27.4)).toBe(25);
    expect(normalizePercentage(30)).toBe(30);
  });

  it("calcula monto desde porcentaje normalizado", () => {
    expect(calculateAmountFromPercentage(30, 73)).toBe(21.9);
    expect(calculateAmountFromPercentage(25, 73)).toBe(18.25);
  });

  it("parse percentage con commit aplica Ley del 5", () => {
    const r = parsePercentageInitialInput("27", 73, true);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.percentage).toBe(25);
      expect(r.amount).toBe(18.25);
    }
  });
});

describe("financingInitialInput — modo Monto USD", () => {
  it("factura $73, inicial $20 → financiado $53 y % 27.40", () => {
    const total = 73;
    const parsed = parseUsdInitialInput("20", total);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.amount).toBe(20);
    expect(calculateFinancedAmount(total, parsed.amount)).toBe(53);
    expect(derivePercentageFromAmount(parsed.amount, total)).toBe(27.4);
  });

  it("acepta dos decimales exactos sin Ley del 5", () => {
    const parsed = parseUsdInitialInput("20.50", 73);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.amount).toBe(20.5);
      expect(derivePercentageFromAmount(20.5, 73)).toBe(28.08);
    }
  });

  it("rechaza vacío, inválido, negativo y > total", () => {
    expect(parseUsdInitialInput("", 73).ok).toBe(false);
    expect(parseUsdInitialInput("abc", 73).ok).toBe(false);
    expect(parseUsdInitialInput("-1", 73).ok).toBe(false);
    expect(parseUsdInitialInput("73.01", 73).ok).toBe(false);
    expect(parseUsdInitialInput("73", 73).ok).toBe(true);
  });
});

describe("isFinancingInitialReady", () => {
  it("bloquea modo USD con input inválido", () => {
    expect(
      isFinancingInitialReady({
        financingEnabled: true,
        mode: "usd",
        percentageInput: "",
        usdInput: "20xx",
        initialAmount: 20,
        subtotal: 73,
      })
    ).toBe(false);
  });

  it("acepta modo USD coherente $20 / $73", () => {
    expect(
      isFinancingInitialReady({
        financingEnabled: true,
        mode: "usd",
        percentageInput: "",
        usdInput: "20",
        initialAmount: 20,
        subtotal: 73,
      })
    ).toBe(true);
  });

  it("modo porcentaje vacío solo si amount 0", () => {
    expect(
      isFinancingInitialReady({
        financingEnabled: true,
        mode: "percentage",
        percentageInput: "",
        usdInput: "",
        initialAmount: 0,
        subtotal: 73,
      })
    ).toBe(true);
    expect(
      isFinancingInitialReady({
        financingEnabled: true,
        mode: "percentage",
        percentageInput: "",
        usdInput: "",
        initialAmount: 20,
        subtotal: 73,
      })
    ).toBe(false);
  });
});

describe("buildProcessSaleFinancingFields — mismo ensamblado que POS → process_sale", () => {
  const rate = 36.5;
  const mixed = [
    { method: "cash_usd", amount: 10 },
    { method: "card_usd", amount: 10 },
  ];

  it("Krece USD: $73 / $20 / $53 / 27.40% + Bs consistentes; mixtos sin cambio de forma", () => {
    const fields = buildProcessSaleFinancingFields({
      cartSubtotal: 73,
      bcvRate: rate,
      isKreceEnabled: true,
      isCasheaEnabled: false,
      kreceInitialAmount: 20,
      casheaInitialAmount: 0,
      kreceInitialPaymentMethod: "cash_usd",
      casheaInitialPaymentMethod: "cash_usd",
      selectedPaymentMethod: "transfer_ves",
      isMixedPayment: true,
      mixedPayments: mixed,
    });

    expect(fields.p_krece_enabled).toBe(true);
    expect(fields.p_cashea_enabled).toBe(false);
    expect(fields.p_krece_initial_amount_usd).toBe(20);
    expect(fields.p_krece_financed_amount_usd).toBe(53);
    expect(fields.p_krece_initial_percentage).toBe(27.4);
    expect(fields.p_krece_initial_amount_bs).toBe(Number((20 * rate).toFixed(2)));
    expect(fields.p_krece_financed_amount_bs).toBe(Number((53 * rate).toFixed(2)));
    expect(fields.p_cashea_initial_amount_usd).toBe(0);
    expect(fields.p_cashea_financed_amount_usd).toBe(0);
    expect(fields.p_notes).toBe("financing_type:krece");
    expect(fields.p_payment_method).toBe("cash_usd");
    expect(fields.p_mixed_payments).toEqual([
      { method: "cash_usd", amount: 10 },
      { method: "card_usd", amount: 10 },
    ]);
    // No introduce payment_method/amount_usd (problema preexistente fuera de alcance)
    expect(Object.keys(fields.p_mixed_payments[0]).sort()).toEqual(["amount", "method"]);
  });

  it("Cashea USD: mismos importes exactos $20 / $53 / 27.40%", () => {
    const fields = buildProcessSaleFinancingFields({
      cartSubtotal: 73,
      bcvRate: rate,
      isKreceEnabled: false,
      isCasheaEnabled: true,
      kreceInitialAmount: 0,
      casheaInitialAmount: 20,
      kreceInitialPaymentMethod: "cash_usd",
      casheaInitialPaymentMethod: "pago_movil",
      selectedPaymentMethod: "cash_usd",
      isMixedPayment: false,
      mixedPayments: mixed,
    });

    expect(fields.p_cashea_enabled).toBe(true);
    expect(fields.p_krece_enabled).toBe(false);
    expect(fields.p_cashea_initial_amount_usd).toBe(20);
    expect(fields.p_cashea_financed_amount_usd).toBe(53);
    expect(fields.p_cashea_initial_percentage).toBe(27.4);
    expect(fields.p_cashea_initial_amount_bs).toBe(Number((20 * rate).toFixed(2)));
    expect(fields.p_cashea_financed_amount_bs).toBe(Number((53 * rate).toFixed(2)));
    expect(fields.p_notes).toBe("financing_type:cashea");
    expect(fields.p_payment_method).toBe("pago_movil");
    expect(fields.p_mixed_payments).toEqual([]);
  });

  it("modo porcentaje: inicial desde Ley del 5 (30% de 73 = 21.90) sin recalcular al revés", () => {
    const initial = calculateAmountFromPercentage(30, 73);
    expect(initial).toBe(21.9);
    const fields = buildProcessSaleFinancingFields({
      cartSubtotal: 73,
      bcvRate: rate,
      isKreceEnabled: true,
      isCasheaEnabled: false,
      kreceInitialAmount: initial,
      casheaInitialAmount: 999, // debe ignorarse
      kreceInitialPaymentMethod: "cash_usd",
      casheaInitialPaymentMethod: "cash_usd",
      selectedPaymentMethod: "cash_usd",
      isMixedPayment: false,
      mixedPayments: [],
    });
    expect(fields.p_krece_initial_amount_usd).toBe(21.9);
    expect(fields.p_krece_financed_amount_usd).toBe(51.1);
    expect(fields.p_krece_initial_percentage).toBe(
      derivePercentageFromAmount(21.9, 73)
    );
  });

  it("mapMixedPaymentsForProcessSale conserva forma previa con o sin modo USD", () => {
    expect(mapMixedPaymentsForProcessSale(false, mixed)).toEqual([]);
    expect(mapMixedPaymentsForProcessSale(true, mixed)).toEqual([
      { method: "cash_usd", amount: 10 },
      { method: "card_usd", amount: 10 },
    ]);
  });
});

describe("Step 4 — modalidad, exclusión mutua y bloqueo", () => {
  it("activar Krece apaga Cashea y aplica default 30% (Ley del 5)", () => {
    const next = activateExclusiveFinancingProvider({
      target: "krece",
      subtotal: 73,
      defaultPercentage: 30,
    });
    expect(next.krece.enabled).toBe(true);
    expect(next.cashea.enabled).toBe(false);
    expect(next.cashea.initialAmount).toBe(0);
    expect(next.krece.mode).toBe("percentage");
    expect(next.krece.initialAmount).toBe(21.9);
    expect(next.krece.percentageInput).toBe("30");
  });

  it("activar Cashea apaga Krece y aplica default 50%", () => {
    const next = activateExclusiveFinancingProvider({
      target: "cashea",
      subtotal: 73,
      defaultPercentage: 50,
    });
    expect(next.cashea.enabled).toBe(true);
    expect(next.krece.enabled).toBe(false);
    expect(next.cashea.initialAmount).toBe(36.5);
    expect(next.cashea.percentageInput).toBe("50");
  });

  it("cambio de modalidad % ↔ USD", () => {
    const toUsd = switchFinancingInitialMode({
      nextMode: "usd",
      current: {
        enabled: true,
        mode: "percentage",
        initialAmount: 20,
        percentageInput: "30",
        usdInput: "",
      },
      subtotal: 73,
      fallbackPercentage: 30,
    });
    expect(toUsd.mode).toBe("usd");
    expect(toUsd.usdInput).toBe("20.00");
    expect(toUsd.percentageInput).toBe("");
    expect(toUsd.initialAmount).toBe(20);

    const back = switchFinancingInitialMode({
      nextMode: "percentage",
      current: toUsd,
      subtotal: 73,
      fallbackPercentage: 30,
    });
    expect(back.mode).toBe("percentage");
    expect(back.usdInput).toBe("");
    // 20/73 ≈ 27.4 → Ley del 5 → 25% → 18.25
    expect(back.percentageInput).toBe("25");
    expect(back.initialAmount).toBe(18.25);
  });

  it("isStep4FinancingContinueAllowed bloquea USD inválido y permite $20", () => {
    expect(
      isStep4FinancingContinueAllowed({
        isKreceEnabled: true,
        isCasheaEnabled: false,
        krece: {
          mode: "usd",
          percentageInput: "",
          usdInput: "abc",
          initialAmount: 20,
        },
        cashea: {
          mode: "percentage",
          percentageInput: "",
          usdInput: "",
          initialAmount: 0,
        },
        subtotal: 73,
      })
    ).toBe(false);

    expect(
      isStep4FinancingContinueAllowed({
        isKreceEnabled: true,
        isCasheaEnabled: false,
        krece: {
          mode: "usd",
          percentageInput: "",
          usdInput: "20",
          initialAmount: 20,
        },
        cashea: {
          mode: "percentage",
          percentageInput: "",
          usdInput: "",
          initialAmount: 0,
        },
        subtotal: 73,
      })
    ).toBe(true);
  });
});
