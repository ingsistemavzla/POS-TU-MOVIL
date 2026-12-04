import { describe, it, expect } from "vitest";
import {
  LOW_STOCK_MAX_QTY,
  applyRawStockEdit,
  attachRawStockToProducts,
  buildInventoryScopeKey,
  payloadHasRawStock,
  resolveQuantitativeState,
  summarizeFilteredInventory,
} from "./inventoryHeaderSummary";

const STORE_1 = "store-1";
const STORE_2 = "store-2";

type P = { id: string; name: string };

function product(id: string, name: string): P {
  return { id, name };
}

/** Réplica del predicado de búsqueda de Almacén (nombre, case-insensitive). */
function search(products: ReadonlyArray<P>, term: string): P[] {
  const t = term.toLowerCase();
  return products.filter((p) => p.name.toLowerCase().includes(t));
}

function rows(spec: Array<[string, string, number]>) {
  return spec.map(([product_id, store_id, qty]) => ({ product_id, store_id, qty }));
}

describe("búsqueda «Pantalla» sobre el conjunto filtrado completo", () => {
  // 25 pantallas (más que una página de 20) + 5 productos ajenos
  const screens = Array.from({ length: 25 }, (_, i) => product(`s${i}`, `Pantalla modelo ${i}`));
  const others = Array.from({ length: 5 }, (_, i) => product(`o${i}`, `Cable ${i}`));
  const catalog = [...screens, ...others];
  const inventory = rows([
    ...screens.map((p, i): [string, string, number] => [p.id, STORE_1, i + 1]), // 1..25
    ...others.map((p): [string, string, number] => [p.id, STORE_1, 100]),
  ]);
  const withRaw = attachRawStockToProducts(catalog, inventory);

  it("cuenta TODAS las referencias coincidentes (no solo la página de 20)", () => {
    const filtered = search(withRaw, "Pantalla");
    const summary = summarizeFilteredInventory(filtered);
    expect(filtered.length).toBeGreaterThan(20);
    expect(summary.referenceCount).toBe(25);
  });

  it("unidades ≠ referencias: suma real de cantidades", () => {
    const summary = summarizeFilteredInventory(search(withRaw, "Pantalla"));
    expect(summary.totalUnits).toBe((25 * 26) / 2); // 1+2+...+25 = 325
    expect(summary.totalUnits).not.toBe(summary.referenceCount);
  });

  it("limpiar la búsqueda recupera los totales generales del ámbito", () => {
    const filtered = summarizeFilteredInventory(search(withRaw, "Pantalla"));
    const cleared = summarizeFilteredInventory(search(withRaw, ""));
    expect(cleared.referenceCount).toBe(30);
    expect(cleared.totalUnits).toBe(325 + 500);
    expect(cleared.totalUnits).toBeGreaterThan(filtered.totalUnits);
    // Mismo resultado que el conjunto completo sin pasar por filtro
    expect(cleared).toEqual(summarizeFilteredInventory(withRaw));
  });

  it("stock bajo y sin stock respetan la búsqueda", () => {
    const summary = summarizeFilteredInventory(search(withRaw, "Pantalla"));
    // cantidades 1..5 → 5 referencias con stock bajo (0 < q <= 5)
    expect(summary.lowStockCount).toBe(5);
    expect(summary.outOfStockCount).toBe(0);
  });
});

describe("sucursal concreta frente a consolidado", () => {
  const catalog = [product("a16", "Samsung A16")];
  const consolidatedRows = rows([
    ["a16", STORE_1, 20],
    ["a16", STORE_2, 20],
  ]);
  const store1Rows = rows([["a16", STORE_1, 20]]);

  it("consolidado suma todas las sucursales cargadas", () => {
    const s = summarizeFilteredInventory(attachRawStockToProducts(catalog, consolidatedRows));
    expect(s.totalUnits).toBe(40);
    expect(s.referenceCount).toBe(1);
  });

  it("sucursal concreta cuenta solo su inventario", () => {
    const s = summarizeFilteredInventory(attachRawStockToProducts(catalog, store1Rows));
    expect(s.totalUnits).toBe(20);
  });

  it("claves de ámbito distintas para consolidado y sucursal", () => {
    const all = buildInventoryScopeKey({ companyId: "c1", storeId: "all", category: "all", stockStatus: "all" });
    const one = buildInventoryScopeKey({ companyId: "c1", storeId: STORE_1, category: "all", stockStatus: "all" });
    expect(all).not.toBe(one);
  });
});

describe("productos sin stock y sin registro de inventario", () => {
  it("fila con 0 y producto sin fila cuentan como sin stock (consulta exitosa)", () => {
    const catalog = [product("p0", "Con fila en cero"), product("p1", "Sin fila"), product("p2", "Con stock")];
    const s = summarizeFilteredInventory(
      attachRawStockToProducts(catalog, rows([["p0", STORE_1, 0], ["p2", STORE_1, 9]]))
    );
    expect(s.outOfStockCount).toBe(2);
    expect(s.withoutInventoryRecordCount).toBe(1); // solo "Sin fila"
    expect(s.totalUnits).toBe(9);
    expect(s.unknownCount).toBe(0);
  });

  it("umbral de stock bajo: 0 y 6 quedan fuera; 1 y 5 dentro", () => {
    expect(LOW_STOCK_MAX_QTY).toBe(5);
    const catalog = [product("q0", "q0"), product("q1", "q1"), product("q5", "q5"), product("q6", "q6")];
    const s = summarizeFilteredInventory(
      attachRawStockToProducts(
        catalog,
        rows([["q0", STORE_1, 0], ["q1", STORE_1, 1], ["q5", STORE_1, 5], ["q6", STORE_1, 6]])
      )
    );
    expect(s.lowStockCount).toBe(2);
    expect(s.outOfStockCount).toBe(1);
  });
});

describe("cantidades negativas (sin clamp)", () => {
  const catalog = [product("n1", "Negativo"), product("ok", "Normal")];
  const withRaw = attachRawStockToProducts(catalog, rows([["n1", STORE_1, -2], ["ok", STORE_1, 10]]));

  it("conserva el valor real y no se oculta", () => {
    expect(withRaw[0].raw_total_stock).toBe(-2);
    const s = summarizeFilteredInventory(withRaw);
    expect(s.totalUnits).toBe(8); // neto: -2 + 10
    expect(s.negativeCount).toBe(1);
    expect(s.negativeUnits).toBe(-2);
  });

  it("un negativo no cuenta como sin stock ni como stock bajo", () => {
    const s = summarizeFilteredInventory(withRaw);
    expect(s.outOfStockCount).toBe(0);
    expect(s.lowStockCount).toBe(0);
  });
});

describe("lista vacía", () => {
  it("todo en cero y listo (0 real, no desconocido)", () => {
    const s = summarizeFilteredInventory([]);
    expect(s).toEqual({
      referenceCount: 0,
      totalUnits: 0,
      outOfStockCount: 0,
      lowStockCount: 0,
      negativeCount: 0,
      negativeUnits: 0,
      withoutInventoryRecordCount: 0,
      unknownCount: 0,
    });
    expect(
      resolveQuantitativeState({
        currentScopeKey: "k",
        loadedScopeKey: "k",
        errorScopeKey: null,
        summary: s,
      })
    ).toBe("ready");
  });
});

describe("cantidades desconocidas nunca se vuelven cero", () => {
  it("producto sin cantidades originales cuenta como desconocido, no como 0", () => {
    const s = summarizeFilteredInventory([{ id: "x" }, { id: "y", raw_total_stock: 4, raw_stock_by_store: { [STORE_1]: 4 } }]);
    expect(s.unknownCount).toBe(1);
    expect(s.outOfStockCount).toBe(0);
    expect(s.totalUnits).toBe(4);
  });

  it("fila con qty nula deja el producto desconocido", () => {
    const withRaw = attachRawStockToProducts(
      [product("bad", "Fila rota"), product("good", "Fila sana")],
      [
        { product_id: "bad", store_id: STORE_1, qty: null as unknown as number },
        { product_id: "good", store_id: STORE_1, qty: 3 },
      ]
    );
    const s = summarizeFilteredInventory(withRaw);
    expect(s.unknownCount).toBe(1);
    expect(s.totalUnits).toBe(3);
  });

  it("payload de caché sin cantidades originales se detecta", () => {
    expect(payloadHasRawStock([{ id: "a", total_stock: 3 }])).toBe(false);
    expect(payloadHasRawStock([{ id: "a", raw_total_stock: 3 }])).toBe(true);
    expect(payloadHasRawStock([])).toBe(true);
  });
});

describe("referencias duplicadas y edición inline", () => {
  it("no duplica referencias ni unidades si un id se repite", () => {
    const p = { id: "dup", raw_total_stock: 7, raw_stock_by_store: { [STORE_1]: 7 } };
    const s = summarizeFilteredInventory([p, p]);
    expect(s.referenceCount).toBe(1);
    expect(s.totalUnits).toBe(7);
  });

  it("la edición inline actualiza las cantidades originales", () => {
    const edited = applyRawStockEdit(
      { id: "e", raw_total_stock: 15, raw_stock_by_store: { [STORE_1]: 10, [STORE_2]: 5 } },
      STORE_1,
      3
    );
    expect(edited.raw_stock_by_store).toEqual({ [STORE_1]: 3, [STORE_2]: 5 });
    expect(edited.raw_total_stock).toBe(8);
  });

  it("la edición inline no fabrica cantidades si eran desconocidas", () => {
    const unknown = { id: "u" } as { id: string; raw_total_stock?: number; raw_stock_by_store?: Record<string, number> };
    expect(applyRawStockEdit(unknown, STORE_1, 3)).toBe(unknown);
  });
});

describe("error de carga y cambio de alcance", () => {
  const keyA = buildInventoryScopeKey({ companyId: "c1", storeId: STORE_1, category: "all", stockStatus: "all" });
  const keyB = buildInventoryScopeKey({ companyId: "c1", storeId: STORE_2, category: "all", stockStatus: "all" });
  const ready = { unknownCount: 0 };

  it("ámbito cargado = ámbito actual y sin error → ready", () => {
    expect(
      resolveQuantitativeState({ currentScopeKey: keyA, loadedScopeKey: keyA, errorScopeKey: null, summary: ready })
    ).toBe("ready");
  });

  it("cambio de sucursal: datos de la anterior NO se muestran como de la nueva", () => {
    expect(
      resolveQuantitativeState({ currentScopeKey: keyB, loadedScopeKey: keyA, errorScopeKey: null, summary: ready })
    ).toBe("loading");
  });

  it("error de carga del ámbito actual → error (no ceros)", () => {
    expect(
      resolveQuantitativeState({ currentScopeKey: keyA, loadedScopeKey: keyA, errorScopeKey: keyA, summary: ready })
    ).toBe("error");
  });

  it("error de otro ámbito no contamina el ámbito actual", () => {
    expect(
      resolveQuantitativeState({ currentScopeKey: keyB, loadedScopeKey: keyB, errorScopeKey: keyA, summary: ready })
    ).toBe("ready");
  });

  it("cantidades desconocidas pendientes de refresco → loading", () => {
    expect(
      resolveQuantitativeState({
        currentScopeKey: keyA,
        loadedScopeKey: keyA,
        errorScopeKey: null,
        summary: { unknownCount: 3 },
      })
    ).toBe("loading");
  });

  it("sin datos cargados todavía → loading", () => {
    expect(
      resolveQuantitativeState({ currentScopeKey: keyA, loadedScopeKey: null, errorScopeKey: null, summary: ready })
    ).toBe("loading");
  });

  it("categoría y disponibilidad forman parte del ámbito", () => {
    const phones = buildInventoryScopeKey({ companyId: "c1", storeId: STORE_1, category: "phones", stockStatus: "all" });
    const inStock = buildInventoryScopeKey({ companyId: "c1", storeId: STORE_1, category: "all", stockStatus: "in_stock" });
    expect(new Set([keyA, phones, inStock]).size).toBe(3);
  });
});
