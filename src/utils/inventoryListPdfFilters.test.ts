import { describe, it, expect } from "vitest";
import { sortInventoryListForPdf } from "./inventoryListPdfSort";
import {
  buildInventoryListPdfItems,
  canReusePageProductsForPdf,
  canReusePageStockForPdf,
  inventoryListAvailabilityLabel,
  inventoryListStoreScopeLabel,
  matchesAvailability,
  resolveScopedStockQty,
  stockByStoreMapFromInventoryRows,
} from "./inventoryListPdfFilters";

const STORE_1 = "store-1";
const STORE_2 = "store-2";
const AUTHORIZED = [STORE_1, STORE_2];

describe("resolveScopedStockQty — caso A16", () => {
  it("40 globales / 20 en Sucursal 1", () => {
    const stockByStore = { [STORE_1]: 20, [STORE_2]: 20 };
    expect(
      resolveScopedStockQty({
        stockByStore,
        storeScope: "all",
        authorizedStoreIds: AUTHORIZED,
      })
    ).toBe(40);
    expect(
      resolveScopedStockQty({
        stockByStore,
        storeScope: STORE_1,
        authorizedStoreIds: AUTHORIZED,
      })
    ).toBe(20);
  });

  it("stock global pero 0 en sucursal seleccionada", () => {
    const stockByStore = { [STORE_1]: 0, [STORE_2]: 15 };
    expect(
      resolveScopedStockQty({
        stockByStore,
        storeScope: "all",
        authorizedStoreIds: AUTHORIZED,
      })
    ).toBe(15);
    expect(
      resolveScopedStockQty({
        stockByStore,
        storeScope: STORE_1,
        authorizedStoreIds: AUTHORIZED,
      })
    ).toBe(0);
  });

  it("PDF Sucursal 1 sin stock muestra 0 y pasa filtro out_of_stock pese a stock en otra", () => {
    const stockMap = stockByStoreMapFromInventoryRows(
      [
        { product_id: "p1", store_id: STORE_1, qty: 0 },
        { product_id: "p1", store_id: STORE_2, qty: 15 },
      ],
      AUTHORIZED
    );
    const items = buildInventoryListPdfItems({
      products: [
        {
          id: "p1",
          name: "Con stock solo en S2",
          category: "phones",
          sale_price_usd: 10,
        },
      ],
      stockByProductId: stockMap,
      storeScope: STORE_1,
      availability: "out_of_stock",
      authorizedStoreIds: AUTHORIZED,
    });
    expect(items).toHaveLength(1);
    expect(items[0].total_stock).toBe(0);
  });

  it("sin fila de inventario → 0 tras consulta exitosa (mapa vacío)", () => {
    expect(
      resolveScopedStockQty({
        stockByStore: {},
        storeScope: STORE_1,
        authorizedStoreIds: AUTHORIZED,
      })
    ).toBe(0);
    expect(
      resolveScopedStockQty({
        stockByStore: undefined,
        storeScope: "all",
        authorizedStoreIds: AUTHORIZED,
      })
    ).toBe(0);
  });

  it("consolidado ignora sucursales no autorizadas", () => {
    expect(
      resolveScopedStockQty({
        stockByStore: { [STORE_1]: 5, other: 99 },
        storeScope: "all",
        authorizedStoreIds: AUTHORIZED,
      })
    ).toBe(5);
  });
});

describe("matchesAvailability + seis combinaciones sucursal×disponibilidad", () => {
  const a16 = {
    id: "p-a16",
    name: "Samsung A16",
    category: "phones" as string | null,
    sale_price_usd: 150,
  };
  const orphan = {
    id: "p-orphan",
    name: "Sin fila",
    category: "phones" as string | null,
    sale_price_usd: 10,
  };
  const stockMap = stockByStoreMapFromInventoryRows(
    [
      { product_id: "p-a16", store_id: STORE_1, qty: 20 },
      { product_id: "p-a16", store_id: STORE_2, qty: 20 },
    ],
    AUTHORIZED
  );
  // orphan sin filas → mapa sin entrada

  const cases: Array<{
    store: "all" | typeof STORE_1;
    availability: "all" | "in_stock" | "out_of_stock";
    expectNames: string[];
    expectQty?: Record<string, number>;
  }> = [
    { store: "all", availability: "all", expectNames: ["Samsung A16", "Sin fila"], expectQty: { "Samsung A16": 40, "Sin fila": 0 } },
    { store: "all", availability: "in_stock", expectNames: ["Samsung A16"], expectQty: { "Samsung A16": 40 } },
    { store: "all", availability: "out_of_stock", expectNames: ["Sin fila"], expectQty: { "Sin fila": 0 } },
    { store: STORE_1, availability: "all", expectNames: ["Samsung A16", "Sin fila"], expectQty: { "Samsung A16": 20, "Sin fila": 0 } },
    { store: STORE_1, availability: "in_stock", expectNames: ["Samsung A16"], expectQty: { "Samsung A16": 20 } },
    { store: STORE_1, availability: "out_of_stock", expectNames: ["Sin fila"], expectQty: { "Sin fila": 0 } },
  ];

  for (const c of cases) {
    it(`${c.store} × ${c.availability}`, () => {
      const items = buildInventoryListPdfItems({
        products: [a16, orphan],
        stockByProductId: stockMap,
        storeScope: c.store,
        availability: c.availability,
        authorizedStoreIds: AUTHORIZED,
      });
      expect(items.map((i) => i.name)).toEqual(c.expectNames);
      if (c.expectQty) {
        for (const item of items) {
          expect(item.total_stock).toBe(c.expectQty[item.name]);
        }
      }
    });
  }

  it("matchesAvailability límites", () => {
    expect(matchesAvailability(0, "all")).toBe(true);
    expect(matchesAvailability(0, "in_stock")).toBe(false);
    expect(matchesAvailability(0, "out_of_stock")).toBe(true);
    expect(matchesAvailability(1, "in_stock")).toBe(true);
    expect(matchesAvailability(1, "out_of_stock")).toBe(false);
  });
});

describe("cobertura memoria vs fetch puntual", () => {
  it("pantalla en Sucursal 1 no reutiliza stock para Sucursal 2 ni consolidado", () => {
    expect(
      canReusePageStockForPdf({
        pageStoreId: STORE_1,
        pageEffectiveStockStatus: "all",
        pdfStoreScope: STORE_2,
      })
    ).toBe(false);
    expect(
      canReusePageStockForPdf({
        pageStoreId: STORE_1,
        pageEffectiveStockStatus: "all",
        pdfStoreScope: "all",
      })
    ).toBe(false);
    expect(
      canReusePageStockForPdf({
        pageStoreId: STORE_1,
        pageEffectiveStockStatus: "all",
        pdfStoreScope: STORE_1,
      })
    ).toBe(true);
  });

  it("pantalla filtrada con stock no reutiliza productos ni stock", () => {
    expect(
      canReusePageProductsForPdf({
        pageCategoryFilter: "all",
        pdfCategory: "all",
        pageEffectiveStockStatus: "in_stock",
      })
    ).toBe(false);
    expect(
      canReusePageStockForPdf({
        pageStoreId: STORE_1,
        pageEffectiveStockStatus: "in_stock",
        pdfStoreScope: STORE_1,
      })
    ).toBe(false);
  });

  it("pantalla consolidado + all permite reutilizar para PDF sin stock en otra sucursal", () => {
    expect(
      canReusePageStockForPdf({
        pageStoreId: null,
        pageEffectiveStockStatus: "all",
        pdfStoreScope: STORE_2,
      })
    ).toBe(true);
  });
});

describe("labels y ordenamiento conservado", () => {
  it("labels de encabezado", () => {
    expect(inventoryListStoreScopeLabel("all", [])).toBe("Todas las sucursales");
    expect(
      inventoryListStoreScopeLabel(STORE_1, [{ id: STORE_1, name: "Sucursal 1" }])
    ).toBe("Sucursal 1");
    expect(inventoryListAvailabilityLabel("all")).toBe("Todos los productos");
    expect(inventoryListAvailabilityLabel("in_stock")).toBe("Solo productos con stock");
    expect(inventoryListAvailabilityLabel("out_of_stock")).toBe(
      "Solo productos sin stock"
    );
  });

  it("build + sortInventoryListForPdf conserva bloques phones→accessories", () => {
    const products = [
      {
        id: "1",
        name: "cable usb",
        category: "accessories",
        sale_price_usd: 5,
      },
      {
        id: "2",
        name: "samsung a16",
        category: "phones",
        sale_price_usd: 150,
      },
      {
        id: "3",
        name: "iphone 13",
        category: "phones",
        sale_price_usd: 300,
      },
    ];
    const stockMap = stockByStoreMapFromInventoryRows(
      [
        { product_id: "1", store_id: STORE_1, qty: 2 },
        { product_id: "2", store_id: STORE_1, qty: 20 },
        { product_id: "3", store_id: STORE_1, qty: 1 },
      ],
      AUTHORIZED
    );
    const items = buildInventoryListPdfItems({
      products,
      stockByProductId: stockMap,
      storeScope: STORE_1,
      availability: "all",
      authorizedStoreIds: AUTHORIZED,
    });
    const sorted = sortInventoryListForPdf("all", items);
    expect(sorted.map((p) => p.category)).toEqual([
      "phones",
      "phones",
      "accessories",
    ]);
    expect(sorted[0].name.toLowerCase()).toContain("iphone");
    expect(sorted.map((p) => p.total_stock)).toEqual([1, 20, 2]);
  });
});

describe("error de consulta — contrato de cancelación", () => {
  it("documenta que sin mapa exitoso no se debe inventar stock (caller cancela)", () => {
    // El helper no genera PDF; ante fallo el caller no debe llamar build con datos parciales.
    // Un mapa vacío solo es válido tras consulta exitosa completa (0 filas legítimas).
    const emptyOk = stockByStoreMapFromInventoryRows([], AUTHORIZED);
    expect(emptyOk.size).toBe(0);
    const items = buildInventoryListPdfItems({
      products: [
        {
          id: "x",
          name: "X",
          category: "phones",
          sale_price_usd: 1,
        },
      ],
      stockByProductId: emptyOk,
      storeScope: STORE_1,
      availability: "out_of_stock",
      authorizedStoreIds: AUTHORIZED,
    });
    expect(items).toHaveLength(1);
    expect(items[0].total_stock).toBe(0);
  });
});
