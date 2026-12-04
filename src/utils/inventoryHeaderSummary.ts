/**
 * Indicadores cuantitativos de Almacén calculados sobre el conjunto filtrado
 * (`filteredProducts`, antes de paginar). Funciones puras: sin red, sin RPC.
 *
 * Fuente de cantidades: filas crudas de `inventories` ya cargadas por Almacén
 * (misma consulta certificada que alimenta la tabla). Se guardan como
 * `raw_total_stock` / `raw_stock_by_store` SIN clamp, porque
 * `buildCatalogWithStock` convierte negativos a 0 para la tabla y ese
 * comportamiento (compartido con Artículos) no se modifica aquí.
 *
 * Tratamiento documentado:
 * - Producto activo SIN fila de inventario en el ámbito → 0 unidades ("sin stock"),
 *   válido solo tras una consulta exitosa y completa. Se cuenta aparte en
 *   `withoutInventoryRecordCount` para auditoría.
 * - Cantidad negativa → se conserva el valor real: entra en `totalUnits` (neto),
 *   NO cuenta como sin stock ni como stock bajo y se reporta en `negativeCount`.
 * - Cantidad desconocida (error de consulta, payload de caché sin cantidades
 *   originales) → `unknownCount`; nunca se convierte en 0.
 */

/** Umbral vigente de "stock bajo": mayor que 0 y menor o igual a 5. */
export const LOW_STOCK_MAX_QTY = 5;

export type RawStockFields = {
  /** Suma real (sin clamp) de las filas de inventario del ámbito cargado. */
  raw_total_stock?: number;
  /** Cantidad real por sucursal; `{}` = el producto no tiene filas en el ámbito. */
  raw_stock_by_store?: Record<string, number>;
};

type RawInventoryRow = { product_id: string; store_id: string; qty: number };

/**
 * Adjunta cantidades originales a los productos de Almacén.
 * Solo debe llamarse tras una consulta de inventario exitosa y completa.
 * Una fila con qty nula/no numérica deja ese producto como desconocido.
 */
export function attachRawStockToProducts<T extends { id: string }>(
  products: ReadonlyArray<T>,
  rows: ReadonlyArray<RawInventoryRow>
): Array<T & RawStockFields> {
  const byProduct = new Map<string, Record<string, number>>();
  const poisoned = new Set<string>();

  for (const row of rows) {
    const qty = Number(row.qty);
    if (row.qty === null || row.qty === undefined || !Number.isFinite(qty)) {
      poisoned.add(row.product_id);
      continue;
    }
    let byStore = byProduct.get(row.product_id);
    if (!byStore) {
      byStore = {};
      byProduct.set(row.product_id, byStore);
    }
    byStore[row.store_id] = qty;
  }

  return products.map((product) => {
    if (poisoned.has(product.id)) {
      return { ...product, raw_total_stock: undefined, raw_stock_by_store: undefined };
    }
    const rawByStore = byProduct.get(product.id) ?? {};
    const rawTotal = Object.values(rawByStore).reduce((sum, qty) => sum + qty, 0);
    return { ...product, raw_total_stock: rawTotal, raw_stock_by_store: rawByStore };
  });
}

/**
 * Refleja una edición inline de stock en las cantidades originales.
 * Si el producto no tiene cantidades originales (desconocido) no se inventan.
 */
export function applyRawStockEdit<T extends RawStockFields>(
  product: T,
  storeId: string,
  newQty: number
): T {
  if (!product.raw_stock_by_store) return product;
  const rawByStore = { ...product.raw_stock_by_store, [storeId]: newQty };
  const rawTotal = Object.values(rawByStore).reduce((sum, qty) => sum + qty, 0);
  return { ...product, raw_stock_by_store: rawByStore, raw_total_stock: rawTotal };
}

/** ¿Todos los productos del payload traen cantidades originales? (vacío = sí). */
export function payloadHasRawStock(products: ReadonlyArray<unknown>): boolean {
  return products.every((item) => {
    const raw = (item as RawStockFields | null)?.raw_total_stock;
    return typeof raw === 'number' && Number.isFinite(raw);
  });
}

export interface FilteredInventorySummary {
  /** Referencias (productos distintos) del conjunto filtrado. */
  referenceCount: number;
  /** Unidades netas reales (los negativos restan; no hay clamp). */
  totalUnits: number;
  /** Referencias con cantidad exactamente 0 (incluye las sin fila de inventario). */
  outOfStockCount: number;
  /** Referencias con 0 < cantidad <= LOW_STOCK_MAX_QTY. */
  lowStockCount: number;
  /** Referencias con cantidad negativa (no son "sin stock" ni "stock bajo"). */
  negativeCount: number;
  /** Suma de las cantidades negativas (<= 0), para auditoría. */
  negativeUnits: number;
  /** Referencias activas sin ninguna fila de inventario en el ámbito cargado. */
  withoutInventoryRecordCount: number;
  /** Referencias sin cantidad verificada; excluidas de unidades y alertas. */
  unknownCount: number;
}

export function summarizeFilteredInventory(
  products: ReadonlyArray<{ id: string } & RawStockFields>
): FilteredInventorySummary {
  const seen = new Set<string>();
  const summary: FilteredInventorySummary = {
    referenceCount: 0,
    totalUnits: 0,
    outOfStockCount: 0,
    lowStockCount: 0,
    negativeCount: 0,
    negativeUnits: 0,
    withoutInventoryRecordCount: 0,
    unknownCount: 0,
  };

  for (const product of products) {
    if (seen.has(product.id)) continue;
    seen.add(product.id);
    summary.referenceCount += 1;

    const raw = product.raw_total_stock;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      summary.unknownCount += 1;
      continue;
    }

    summary.totalUnits += raw;
    if (raw === 0) {
      summary.outOfStockCount += 1;
    } else if (raw > 0 && raw <= LOW_STOCK_MAX_QTY) {
      summary.lowStockCount += 1;
    } else if (raw < 0) {
      summary.negativeCount += 1;
      summary.negativeUnits += raw;
    }

    if (Object.keys(product.raw_stock_by_store ?? {}).length === 0) {
      summary.withoutInventoryRecordCount += 1;
    }
  }

  return summary;
}

/** Identifica el ámbito de datos cargado: empresa + sucursal + categoría + disponibilidad. */
export function buildInventoryScopeKey(params: {
  companyId: string;
  storeId: string;
  category?: string | null;
  stockStatus: string;
}): string {
  const category = params.category && params.category !== 'all' ? params.category : 'all';
  return `${params.companyId}|${params.storeId}|${category}|${params.stockStatus || 'all'}`;
}

export type QuantitativeIndicatorState = 'ready' | 'loading' | 'error';

/**
 * Decide si los indicadores cuantitativos pueden mostrarse.
 * - `error`: la carga del ámbito actual falló → nunca mostrar ceros sintéticos.
 * - `loading`: los productos en memoria son de otro ámbito (sucursal/categoría
 *   anterior) o todavía no tienen cantidades verificadas.
 */
export function resolveQuantitativeState(params: {
  currentScopeKey: string | null;
  loadedScopeKey: string | null;
  errorScopeKey: string | null;
  summary: Pick<FilteredInventorySummary, 'unknownCount'>;
}): QuantitativeIndicatorState {
  const { currentScopeKey, loadedScopeKey, errorScopeKey, summary } = params;
  if (currentScopeKey && errorScopeKey === currentScopeKey) return 'error';
  if (!currentScopeKey || loadedScopeKey !== currentScopeKey) return 'loading';
  if (summary.unknownCount > 0) return 'loading';
  return 'ready';
}
