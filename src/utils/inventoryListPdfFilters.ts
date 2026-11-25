/**
 * Filtros de sucursal/disponibilidad para Lista de Inventario PDF.
 * Puros: no tocan Almacén, sort ni RPC.
 */

export type InventoryListStoreScope = "all" | (string & {});
export type InventoryListAvailability = "all" | "in_stock" | "out_of_stock";

export type InventoryListPdfProduct = {
  id: string;
  name: string;
  category: string | null;
  sale_price_usd: number;
  stockByStore?: Record<string, number>;
  total_stock?: number;
};

export type InventoryListPdfReadyItem = {
  name: string;
  category: string | null;
  total_stock: number;
  sale_price_usd: number;
};

/** ¿La pantalla Almacén ya cargó el universo de productos usable para este PDF? */
export function canReusePageProductsForPdf(params: {
  pageCategoryFilter: string;
  pdfCategory: string;
  /** stockStatus efectivo usado en el fetch de pantalla */
  pageEffectiveStockStatus: "all" | "in_stock" | "out_of_stock";
}): boolean {
  if (params.pageEffectiveStockStatus !== "all") return false;
  if (params.pageCategoryFilter === "all") return true;
  return params.pageCategoryFilter === params.pdfCategory;
}

/**
 * ¿El stock en memoria cubre el ámbito pedido?
 * Solo reutilizar tras fetch de pantalla con stockStatus=all (filas completas;
 * ausencia de clave = 0 solo en ese caso).
 */
export function canReusePageStockForPdf(params: {
  pageStoreId: string | null;
  pageEffectiveStockStatus: "all" | "in_stock" | "out_of_stock";
  pdfStoreScope: InventoryListStoreScope;
}): boolean {
  if (params.pageEffectiveStockStatus !== "all") return false;
  if (!params.pageStoreId) return true; // consolidado en pantalla → matriz completa
  if (params.pdfStoreScope === "all") return false;
  return params.pdfStoreScope === params.pageStoreId;
}

/** Qty del ámbito (sucursal o consolidado de sucursales autorizadas). */
export function resolveScopedStockQty(params: {
  stockByStore: Record<string, number> | undefined;
  storeScope: InventoryListStoreScope;
  authorizedStoreIds: readonly string[];
}): number {
  const byStore = params.stockByStore ?? {};
  if (params.storeScope !== "all") {
    return Math.max(0, Number(byStore[params.storeScope]) || 0);
  }
  return params.authorizedStoreIds.reduce((sum, storeId) => {
    return sum + Math.max(0, Number(byStore[storeId]) || 0);
  }, 0);
}

export function matchesAvailability(
  qty: number,
  availability: InventoryListAvailability
): boolean {
  if (availability === "all") return true;
  if (availability === "in_stock") return qty > 0;
  return qty <= 0;
}

export function inventoryListStoreScopeLabel(
  storeScope: InventoryListStoreScope,
  stores: ReadonlyArray<{ id: string; name: string }>
): string {
  if (storeScope === "all") return "Todas las sucursales";
  const found = stores.find((s) => s.id === storeScope);
  return found?.name?.trim() || "Sucursal";
}

export function inventoryListAvailabilityLabel(
  availability: InventoryListAvailability
): string {
  if (availability === "in_stock") return "Solo productos con stock";
  if (availability === "out_of_stock") return "Solo productos sin stock";
  return "Todos los productos";
}

/** Arma mapa product_id → stockByStore desde filas de inventories (consulta exitosa). */
export function stockByStoreMapFromInventoryRows(
  rows: ReadonlyArray<{ product_id: string; store_id: string; qty: number }>,
  authorizedStoreIds: readonly string[]
): Map<string, Record<string, number>> {
  const allowed = new Set(authorizedStoreIds);
  const map = new Map<string, Record<string, number>>();
  for (const row of rows) {
    if (!allowed.has(row.store_id)) continue;
    const qty = Math.max(0, Number(row.qty) || 0);
    let byStore = map.get(row.product_id);
    if (!byStore) {
      byStore = {};
      map.set(row.product_id, byStore);
    }
    byStore[row.store_id] = qty;
  }
  return map;
}

/**
 * Resuelve qty por ámbito, aplica disponibilidad y proyecta items PDF.
 * No ordena (eso sigue en sortInventoryListForPdf).
 */
export function buildInventoryListPdfItems(params: {
  products: ReadonlyArray<InventoryListPdfProduct>;
  stockByProductId: Map<string, Record<string, number>>;
  storeScope: InventoryListStoreScope;
  availability: InventoryListAvailability;
  authorizedStoreIds: readonly string[];
}): InventoryListPdfReadyItem[] {
  const items: InventoryListPdfReadyItem[] = [];
  for (const product of params.products) {
    const stockByStore =
      params.stockByProductId.get(product.id) ?? product.stockByStore ?? {};
    const qty = resolveScopedStockQty({
      stockByStore,
      storeScope: params.storeScope,
      authorizedStoreIds: params.authorizedStoreIds,
    });
    if (!matchesAvailability(qty, params.availability)) continue;
    items.push({
      name: product.name,
      category: product.category ?? null,
      total_stock: qty,
      sale_price_usd: Number(product.sale_price_usd) || 0,
    });
  }
  return items;
}
