/**
 * Helpers puros para inicial Krece/Cashea (modo % con Ley del 5 vs Monto USD).
 * Solo presentación/cálculo de cliente; no toca RPC ni persistencia.
 */

export type FinancingInitialMode = 'percentage' | 'usd';

/** Snap al múltiplo de 5 más cercano (Ley del 5). */
export function snapToNearestFive(percentage: number): number {
  return Math.round(percentage / 5) * 5;
}

/**
 * Normaliza porcentaje: clamp 0–100 + Ley del 5 + 2 decimales.
 * Solo para modo Porcentaje.
 */
export function normalizePercentage(percentage: number): number {
  const clamped = Math.min(Math.max(0, percentage), 100);
  const snapped = Math.round(clamped / 5) * 5;
  return Number(snapped.toFixed(2));
}

/** Monto USD desde % ya normalizado (Ley del 5). */
export function calculateAmountFromPercentage(percentage: number, subtotal: number): number {
  const normalizedPercentage = normalizePercentage(percentage);
  const amount = (subtotal * normalizedPercentage) / 100;
  return Number(amount.toFixed(2));
}

/** % derivado desde monto (sin Ley del 5). */
export function derivePercentageFromAmount(amountUsd: number, subtotal: number): number {
  if (!(subtotal > 0)) return 0;
  return Number(((amountUsd / subtotal) * 100).toFixed(2));
}

export function calculateFinancedAmount(totalUsd: number, initialUsd: number): number {
  return Number((totalUsd - initialUsd).toFixed(2));
}

export type UsdInitialParseResult =
  | { ok: true; amount: number }
  | { ok: false; reason: 'empty' | 'invalid' | 'negative' | 'exceeds_total' };

/**
 * Parsea input de Monto USD. No corrige silenciosamente valores inválidos.
 */
export function parseUsdInitialInput(raw: string, totalUsd: number): UsdInitialParseResult {
  const trimmed = String(raw ?? '').trim();
  if (trimmed === '') return { ok: false, reason: 'empty' };

  // Rechazar notación rara / basura; permitir "20" y "20.5" / "20.50"
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return { ok: false, reason: 'invalid' };
  }

  const n = Number(trimmed);
  if (!Number.isFinite(n)) return { ok: false, reason: 'invalid' };
  if (n < 0) return { ok: false, reason: 'negative' };

  const amount = Number(n.toFixed(2));
  const total = Number((Number(totalUsd) || 0).toFixed(2));
  if (amount > total) return { ok: false, reason: 'exceeds_total' };

  return { ok: true, amount };
}

export type PercentageInitialParseResult =
  | { ok: true; percentage: number; amount: number }
  | { ok: false; reason: 'empty' | 'invalid' };

/**
 * Parsea % en modo Porcentaje. Aplica Ley del 5 al confirmar (blur).
 * `commit=false` permite preview sin snap; `commit=true` aplica normalizePercentage.
 */
export function parsePercentageInitialInput(
  raw: string,
  subtotal: number,
  commit: boolean
): PercentageInitialParseResult {
  const trimmed = String(raw ?? '').trim();
  if (trimmed === '') return { ok: false, reason: 'empty' };
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return { ok: false, reason: 'invalid' };

  const n = Number(trimmed);
  if (!Number.isFinite(n)) return { ok: false, reason: 'invalid' };

  const percentage = commit ? normalizePercentage(n) : Math.min(Math.max(0, n), 100);
  const amount = calculateAmountFromPercentage(
    commit ? percentage : normalizePercentage(n),
    subtotal
  );
  // En preview (commit=false) aún usamos Ley del 5 para el monto mostrado (comportamiento actual onChange).
  // El % mostrado en input puede ser el crudo hasta blur.
  return {
    ok: true,
    percentage: commit ? percentage : n,
    amount: commit
      ? amount
      : calculateAmountFromPercentage(normalizePercentage(n), subtotal),
  };
}

/** Bloqueo de confirmación cuando el financiamiento está activo pero la inicial no es usable. */
export function isFinancingInitialReady(params: {
  financingEnabled: boolean;
  mode: FinancingInitialMode;
  percentageInput: string;
  usdInput: string;
  initialAmount: number;
  subtotal: number;
}): boolean {
  if (!params.financingEnabled) return true;
  if (!(params.subtotal > 0)) return false;

  if (params.mode === 'percentage') {
    // Vacío: permitir solo amount 0 (sin inicial). Si hay texto, debe parsear y coincidir.
    if (params.percentageInput.trim() === '') {
      return Number(params.initialAmount.toFixed(2)) === 0;
    }
    const parsed = parsePercentageInitialInput(params.percentageInput, params.subtotal, true);
    return parsed.ok && parsed.amount === Number(params.initialAmount.toFixed(2));
  }

  const parsed = parseUsdInitialInput(params.usdInput, params.subtotal);
  if (!parsed.ok) return false;
  return parsed.amount === Number(params.initialAmount.toFixed(2));
}

/** Misma forma que envía POS en `p_mixed_payments` (no corrige el drift FE↔RPC). */
export type MixedPaymentUiItem = { method: string; amount: number };

export function mapMixedPaymentsForProcessSale(
  isMixedPayment: boolean,
  mixedPayments: ReadonlyArray<MixedPaymentUiItem>
): Array<{ method: string; amount: number }> {
  if (!isMixedPayment) return [];
  return mixedPayments.map((payment) => ({
    method: String(payment.method || 'unknown').trim(),
    amount: Math.max(0, Number(payment.amount) || 0),
  }));
}

export type ProcessSaleFinancingInput = {
  cartSubtotal: number;
  bcvRate: number;
  isKreceEnabled: boolean;
  isCasheaEnabled: boolean;
  kreceInitialAmount: number;
  casheaInitialAmount: number;
  kreceInitialPaymentMethod: string;
  casheaInitialPaymentMethod: string;
  selectedPaymentMethod: string;
  isMixedPayment: boolean;
  mixedPayments: ReadonlyArray<MixedPaymentUiItem>;
};

/**
 * Ensambla los campos de financiamiento + notas + método + mixtos que POS envía a `process_sale`.
 * Fuente monetaria: montos USD de inicial (no recalcula inicial desde %).
 */
export function buildProcessSaleFinancingFields(input: ProcessSaleFinancingInput) {
  const cartSubtotal = Number(input.cartSubtotal) || 0;
  const finalBcvRate = Number(input.bcvRate) || 41.73;

  const kreceInitialUsd = input.isKreceEnabled ? input.kreceInitialAmount : 0;
  const kreceFinancedUsd = input.isKreceEnabled
    ? calculateFinancedAmount(cartSubtotal, input.kreceInitialAmount)
    : 0;
  const kreceInitialPercentage =
    input.isKreceEnabled && cartSubtotal > 0
      ? Number(((input.kreceInitialAmount / cartSubtotal) * 100).toFixed(2)) || 0
      : 0;
  const kreceInitialBs = input.isKreceEnabled
    ? Number((input.kreceInitialAmount * finalBcvRate).toFixed(2))
    : null;
  const kreceFinancedBs = input.isKreceEnabled
    ? Number((calculateFinancedAmount(cartSubtotal, input.kreceInitialAmount) * finalBcvRate).toFixed(2))
    : null;

  const casheaInitialUsd = input.isCasheaEnabled ? input.casheaInitialAmount : 0;
  const casheaFinancedUsd = input.isCasheaEnabled
    ? calculateFinancedAmount(cartSubtotal, input.casheaInitialAmount)
    : 0;
  const casheaInitialPercentage =
    input.isCasheaEnabled && cartSubtotal > 0
      ? Number(((input.casheaInitialAmount / cartSubtotal) * 100).toFixed(2)) || 0
      : 0;
  const casheaInitialBs = input.isCasheaEnabled
    ? Number((input.casheaInitialAmount * finalBcvRate).toFixed(2))
    : null;
  const casheaFinancedBs = input.isCasheaEnabled
    ? Number((calculateFinancedAmount(cartSubtotal, input.casheaInitialAmount) * finalBcvRate).toFixed(2))
    : null;

  const finalPaymentMethod =
    input.isKreceEnabled || input.isCasheaEnabled
      ? String(
          input.isKreceEnabled
            ? input.kreceInitialPaymentMethod || 'cash_usd'
            : input.casheaInitialPaymentMethod || 'cash_usd'
        ).trim()
      : String(input.selectedPaymentMethod || 'cash_usd').trim();

  return {
    p_payment_method: finalPaymentMethod,
    p_notes:
      input.isKreceEnabled || input.isCasheaEnabled
        ? input.isKreceEnabled
          ? 'financing_type:krece'
          : 'financing_type:cashea'
        : null,
    p_is_mixed_payment: Boolean(input.isMixedPayment),
    p_mixed_payments: mapMixedPaymentsForProcessSale(input.isMixedPayment, input.mixedPayments),
    p_krece_enabled: Boolean(input.isKreceEnabled),
    p_krece_initial_amount_usd: Number(kreceInitialUsd) || 0,
    p_krece_financed_amount_usd: Number(kreceFinancedUsd) || 0,
    p_krece_initial_percentage: kreceInitialPercentage,
    p_krece_initial_amount_bs: kreceInitialBs,
    p_krece_financed_amount_bs: kreceFinancedBs,
    p_cashea_enabled: Boolean(input.isCasheaEnabled),
    p_cashea_initial_amount_usd: Number(casheaInitialUsd) || 0,
    p_cashea_financed_amount_usd: Number(casheaFinancedUsd) || 0,
    p_cashea_initial_percentage: casheaInitialPercentage,
    p_cashea_initial_amount_bs: casheaInitialBs,
    p_cashea_financed_amount_bs: casheaFinancedBs,
  };
}

/** Estado mínimo de un panel de financiamiento (Step 4). */
export type FinancingPanelState = {
  enabled: boolean;
  mode: FinancingInitialMode;
  initialAmount: number;
  percentageInput: string;
  usdInput: string;
};

export function createDisabledFinancingPanel(): FinancingPanelState {
  return {
    enabled: false,
    mode: 'percentage',
    initialAmount: 0,
    percentageInput: '',
    usdInput: '',
  };
}

/** Activa un proveedor y apaga el otro (exclusión mutua Step 4). */
export function activateExclusiveFinancingProvider(params: {
  target: 'krece' | 'cashea';
  subtotal: number;
  defaultPercentage: number;
}): { krece: FinancingPanelState; cashea: FinancingPanelState } {
  const amount = calculateAmountFromPercentage(params.defaultPercentage, params.subtotal);
  const active: FinancingPanelState = {
    enabled: true,
    mode: 'percentage',
    initialAmount: amount,
    percentageInput: String(normalizePercentage(params.defaultPercentage)),
    usdInput: '',
  };
  const inactive = createDisabledFinancingPanel();
  return params.target === 'krece'
    ? { krece: active, cashea: inactive }
    : { krece: inactive, cashea: active };
}

/** Cambio de modalidad % ↔ USD sin conservar importes incompatibles. */
export function switchFinancingInitialMode(params: {
  nextMode: FinancingInitialMode;
  current: FinancingPanelState;
  subtotal: number;
  fallbackPercentage: number;
}): FinancingPanelState {
  const { nextMode, current, subtotal, fallbackPercentage } = params;
  if (nextMode === current.mode) return current;

  if (nextMode === 'usd') {
    return {
      ...current,
      mode: 'usd',
      percentageInput: '',
      usdInput: current.initialAmount > 0 ? current.initialAmount.toFixed(2) : '',
    };
  }

  const pct =
    current.initialAmount > 0 && subtotal > 0
      ? normalizePercentage((current.initialAmount / subtotal) * 100)
      : normalizePercentage(fallbackPercentage);
  const amount = calculateAmountFromPercentage(pct, subtotal);
  return {
    ...current,
    mode: 'percentage',
    initialAmount: amount,
    percentageInput: pct.toString(),
    usdInput: '',
  };
}

/** Gate Step 4 “Continuar a Resumen” por inicial (además de mixtos/IMEI externos). */
export function isStep4FinancingContinueAllowed(params: {
  isKreceEnabled: boolean;
  isCasheaEnabled: boolean;
  krece: Pick<FinancingPanelState, 'mode' | 'percentageInput' | 'usdInput' | 'initialAmount'>;
  cashea: Pick<FinancingPanelState, 'mode' | 'percentageInput' | 'usdInput' | 'initialAmount'>;
  subtotal: number;
}): boolean {
  if (params.isKreceEnabled) {
    return isFinancingInitialReady({
      financingEnabled: true,
      mode: params.krece.mode,
      percentageInput: params.krece.percentageInput,
      usdInput: params.krece.usdInput,
      initialAmount: params.krece.initialAmount,
      subtotal: params.subtotal,
    });
  }
  if (params.isCasheaEnabled) {
    return isFinancingInitialReady({
      financingEnabled: true,
      mode: params.cashea.mode,
      percentageInput: params.cashea.percentageInput,
      usdInput: params.cashea.usdInput,
      initialAmount: params.cashea.initialAmount,
      subtotal: params.subtotal,
    });
  }
  return true;
}
