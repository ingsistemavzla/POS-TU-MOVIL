import { describe, expect, it } from 'vitest';
import {
  applyHistorialOperationFilters,
  classifyHistorialMovement,
  consolidateHistorialMovements,
  netQtyOfOperations,
  totalsByHistorialCategory,
  venezuelaDateKeyFromIso,
  venezuelaDayBoundsUtc,
  type HistorialMovementRecord,
} from './historialMovimientos';

const COMPANY = 'company-tu-movil';
const STORE_CENTRO = 'store-centro';
const PRODUCT = 'product-ue300';
const SKU = '1210002617871';

function row(partial: Partial<HistorialMovementRecord> & Pick<HistorialMovementRecord, 'id' | 'type' | 'qty' | 'created_at'>): HistorialMovementRecord {
  return {
    company_id: COMPANY,
    product_id: PRODUCT,
    product_name: 'adaptador de red TP-Link UE300 USB 3.0 A RJ45',
    product_sku: SKU,
    old_qty: null,
    new_qty: null,
    store_name: 'Tu Móvil Centro',
    store_from_id: null,
    store_to_id: STORE_CENTRO,
    store_from_name: null,
    store_to_name: 'Tu Móvil Centro',
    user_id: 'user-admin',
    user_name: 'Admin',
    reason: null,
    sale_id: null,
    ...partial,
  };
}

function manualAdjust(
  id: string,
  qty: number,
  created_at: string,
  old_qty: number | null = null,
  new_qty: number | null = null
): HistorialMovementRecord {
  return row({
    id,
    type: 'ADJUST',
    qty,
    old_qty,
    new_qty,
    store_from_id: STORE_CENTRO,
    store_to_id: old_qty == null ? null : STORE_CENTRO,
    created_at,
    reason:
      old_qty == null
        ? qty > 0
          ? 'Aumento manual de stock (1 unidades) en Tu Móvil Centro'
          : 'Disminución manual de stock (1 unidades) en Tu Móvil Centro'
        : qty > 0
          ? 'Ajuste manual (almacén) - Aumento'
          : 'Ajuste manual (almacén) - Disminución',
  });
}

function automaticAdjust(
  id: string,
  qty: number,
  created_at: string,
  old_qty: number,
  new_qty: number
): HistorialMovementRecord {
  return row({
    id,
    type: 'ADJUST',
    qty,
    old_qty,
    new_qty,
    created_at,
    reason: qty > 0 ? 'Ajuste automático de auditoría - Aumento' : 'Ajuste automático de auditoría - Disminución',
  });
}

describe('historialMovimientos — día America/Caracas', () => {
  it('asigna al 19/12 un instante de las 23:30 VE aunque en UTC ya sea 20/12', () => {
    expect(venezuelaDateKeyFromIso('2026-12-20T03:30:00.000Z')).toBe('2026-12-19');
  });

  it('abre el 20/12 VE en medianoche Caracas (04:00 UTC)', () => {
    expect(venezuelaDateKeyFromIso('2026-12-20T04:00:00.000Z')).toBe('2026-12-20');
    expect(venezuelaDayBoundsUtc('2026-12-19')).toEqual({
      startIso: '2026-12-19T04:00:00.000Z',
      endIso: '2026-12-20T04:00:00.000Z',
    });
  });

  it('incluye los ajustes matutinos certificados dentro del 19/12 VE', () => {
    const { startIso, endIso } = venezuelaDayBoundsUtc('2026-12-19');
    const morning = '2026-12-19T13:23:05.000Z';
    expect(morning >= startIso && morning < endIso).toBe(true);
  });
});

describe('historialMovimientos — clasificación', () => {
  it('clasifica venta, aumento manual, disminución manual, transferencia y restitución', () => {
    expect(
      classifyHistorialMovement(
        row({
          id: 'out-1',
          type: 'OUT',
          qty: -1,
          store_from_id: STORE_CENTRO,
          store_to_id: null,
          sale_id: 'sale-1',
          reason: 'Venta - Factura: FAC-1',
          created_at: '2026-12-19T14:00:00.000Z',
        })
      )
    ).toBe('VENTA');
    expect(classifyHistorialMovement(manualAdjust('m-up', 1, '2026-12-19T13:23:05.000Z'))).toBe(
      'AUMENTO_MANUAL'
    );
    expect(classifyHistorialMovement(manualAdjust('m-down', -1, '2026-12-19T13:23:32.000Z'))).toBe(
      'DISMINUCION_MANUAL'
    );
    expect(
      classifyHistorialMovement(
        row({
          id: 'tr-1',
          type: 'TRANSFER',
          qty: -2,
          store_from_id: STORE_CENTRO,
          store_to_id: 'store-marino',
          reason: 'Transferencia a Tu Móvil Marino',
          created_at: '2026-12-19T16:00:00.000Z',
        })
      )
    ).toBe('TRANSFERENCIA');
    expect(
      classifyHistorialMovement(
        row({
          id: 'in-1',
          type: 'IN',
          qty: 1,
          store_from_id: STORE_CENTRO,
          store_to_id: null,
          reason: 'Restitución por cancelación de venta - Factura: FAC-1',
          created_at: '2026-12-19T17:00:00.000Z',
        })
      )
    ).toBe('RESTITUCION');
  });

  it('no clasifica un ADJUST automático de venta como disminución manual', () => {
    expect(
      classifyHistorialMovement(automaticAdjust('auto-sale', -1, '2026-12-19T14:00:00.100Z', 5, 4))
    ).toBe('AUDITORIA_AUTOMATICA');
  });
});

describe('historialMovimientos — consolidación fiable', () => {
  it('SKU 1210002617871: operativos NULL y automáticos con saldos, cuatro operaciones y neto cero', () => {
    const rows = [
      manualAdjust('man-1', 1, '2026-12-19T13:23:05.000Z'),
      automaticAdjust('auto-1', 1, '2026-12-19T13:23:05.000Z', 3, 4),
      manualAdjust('man-2', -1, '2026-12-19T13:23:32.000Z'),
      automaticAdjust('auto-2', -1, '2026-12-19T13:23:32.000Z', 4, 3),
      manualAdjust('man-3', 1, '2026-12-19T15:36:45.000Z'),
      automaticAdjust('auto-3', 1, '2026-12-19T15:36:45.000Z', 3, 4),
      manualAdjust('man-4', -1, '2026-12-19T15:37:20.000Z'),
      automaticAdjust('auto-4', -1, '2026-12-19T15:37:20.000Z', 4, 3),
    ];

    expect(rows.filter((r) => r.id.startsWith('man-')).every((r) => r.old_qty == null && r.new_qty == null)).toBe(
      true
    );
    expect(rows.filter((r) => r.id.startsWith('auto-')).every((r) => r.old_qty != null && r.new_qty != null)).toBe(
      true
    );

    const ops = consolidateHistorialMovements(rows);
    expect(ops).toHaveLength(4);
    expect(ops.map((op) => op.primary.id)).toEqual(['man-4', 'man-3', 'man-2', 'man-1']);
    expect(ops.every((op) => op.primary.old_qty == null && op.auditRecords[0]?.old_qty != null)).toBe(true);
    expect(ops.filter((op) => op.category === 'AUMENTOS')).toHaveLength(2);
    expect(ops.filter((op) => op.category === 'DISMINUCIONES')).toHaveLength(2);
    expect(netQtyOfOperations(ops)).toBe(0);

    const totals = totalsByHistorialCategory(ops);
    expect(totals.AUMENTOS).toBe(2);
    expect(totals.DISMINUCIONES).toBe(-2);
    expect(totals.OTROS).toBe(0);
  });

  it('deja las cuatro operaciones manuales si no existe eco automático', () => {
    const ops = consolidateHistorialMovements([
      manualAdjust('man-1', 1, '2026-12-19T13:23:05.000Z'),
      manualAdjust('man-2', -1, '2026-12-19T13:23:32.000Z'),
      manualAdjust('man-3', 1, '2026-12-19T15:36:45.000Z'),
      manualAdjust('man-4', -1, '2026-12-19T15:37:20.000Z'),
    ]);
    expect(ops).toHaveLength(4);
    expect(netQtyOfOperations(ops)).toBe(0);
    expect(ops.every((op) => op.auditRecords.length === 0)).toBe(true);
  });

  it('no fusiona dos aumentos manuales del mismo SKU separados por 27 segundos', () => {
    const ops = consolidateHistorialMovements([
      manualAdjust('man-1', 1, '2026-12-19T13:23:05.000Z'),
      manualAdjust('man-3', 1, '2026-12-19T13:23:32.000Z'),
    ]);
    expect(ops).toHaveLength(2);
  });

  it('consolida una venta con su eco ADJUST y no la cuenta como disminución manual', () => {
    const sale = row({
      id: 'out-1',
      type: 'OUT',
      qty: -1,
      store_from_id: STORE_CENTRO,
      store_to_id: null,
      sale_id: 'sale-1',
      user_id: 'cashier-1',
      reason: 'Venta - Factura: FAC-20261219-0001',
      created_at: '2026-12-19T14:10:01.000Z',
    });
    const echo = automaticAdjust('auto-sale', -1, '2026-12-19T14:10:01.000Z', 6, 5);
    const ops = consolidateHistorialMovements([sale, echo]);

    expect(ops).toHaveLength(1);
    expect(ops[0].category).toBe('VENTAS');
    expect(ops[0].auditRecords[0]?.id).toBe('auto-sale');
    expect(totalsByHistorialCategory(ops).VENTAS).toBe(-1);
    expect(totalsByHistorialCategory(ops).DISMINUCIONES).toBe(0);
  });

  it('consolida restitución por anulación con su eco de aumento', () => {
    const restitution = row({
      id: 'in-1',
      type: 'IN',
      qty: 1,
      store_from_id: STORE_CENTRO,
      store_to_id: null,
      reason: 'Restitución por cancelación de venta - Factura: FAC-1',
      created_at: '2026-12-19T17:00:01.000Z',
    });
    const echo = automaticAdjust('auto-in', 1, '2026-12-19T17:00:01.000Z', 5, 6);
    const ops = consolidateHistorialMovements([restitution, echo]);
    expect(ops).toHaveLength(1);
    expect(ops[0].category).toBe('RESTITUCIONES');
    expect(ops[0].auditRecords).toHaveLength(1);
    expect(totalsByHistorialCategory(ops).RESTITUCIONES).toBe(1);
    expect(totalsByHistorialCategory(ops).AUMENTOS).toBe(0);
  });

  it('pliega los dos ecos de una transferencia sobre las filas TRANSFER', () => {
    const out = row({
      id: 'tr-out',
      type: 'TRANSFER',
      qty: -3,
      store_from_id: STORE_CENTRO,
      store_to_id: 'store-marino',
      reason: 'Transferencia a Tu Móvil Marino',
      created_at: '2026-12-19T16:00:01.000Z',
    });
    const inn = row({
      id: 'tr-in',
      type: 'TRANSFER',
      qty: 3,
      store_from_id: STORE_CENTRO,
      store_to_id: 'store-marino',
      store_to_name: 'Tu Móvil Marino',
      reason: 'Transferencia desde Tu Móvil Centro',
      created_at: '2026-12-19T16:00:01.000Z',
    });
    const echoOut = automaticAdjust('auto-tr-out', -3, '2026-12-19T16:00:01.000Z', 8, 5);
    const echoIn = row({
      id: 'auto-tr-in',
      type: 'ADJUST',
      qty: 3,
      old_qty: 1,
      new_qty: 4,
      store_to_id: 'store-marino',
      store_name: 'Tu Móvil Marino',
      reason: 'Ajuste automático de auditoría - Aumento',
      created_at: '2026-12-19T16:00:01.000Z',
    });

    const ops = consolidateHistorialMovements([out, inn, echoOut, echoIn]);
    expect(ops).toHaveLength(2);
    expect(ops.every((op) => op.category === 'TRANSFERENCIAS')).toBe(true);
    expect(ops.every((op) => op.auditRecords.length === 1)).toBe(true);
    const allStores = totalsByHistorialCategory(ops, 'all');
    expect(allStores.AUMENTOS).toBe(0);
    expect(allStores.DISMINUCIONES).toBe(0);
    expect(allStores.transferVolume).toBe(3);
    expect(allStores.transferNet).toBe(0);
  });

  it('muestra como pendiente un automático sin operación correspondiente', () => {
    const ops = consolidateHistorialMovements([
      automaticAdjust('orphan', -1, '2026-12-19T18:00:00.000Z', 2, 1),
    ]);
    expect(ops).toHaveLength(1);
    expect(ops[0].category).toBe('OTROS');
    expect(ops[0].pendingClassification).toBe(true);
  });

  it('no consolida si hay dos ecos automáticos candidatos para la misma operación', () => {
    const sale = row({
      id: 'out-amb',
      type: 'OUT',
      qty: -1,
      store_from_id: STORE_CENTRO,
      store_to_id: null,
      sale_id: 'sale-amb',
      reason: 'Venta - Factura: FAC-AMB',
      created_at: '2026-12-19T14:10:01.000Z',
    });
    const ops = consolidateHistorialMovements([
      sale,
      automaticAdjust('auto-a', -1, '2026-12-19T14:10:01.000Z', 6, 5),
      automaticAdjust('auto-b', -1, '2026-12-19T14:10:01.000Z', 5, 4),
    ]);
    expect(ops).toHaveLength(3);
    expect(ops.filter((op) => op.pendingClassification)).toHaveLength(2);
    expect(ops.find((op) => op.primary.id === 'out-amb')?.auditRecords).toHaveLength(0);
  });

  it('no consolida solo por SKU, cantidad o cercanía horaria si falta empresa o sucursal', () => {
    const sale = row({
      id: 'out-store',
      type: 'OUT',
      qty: -1,
      store_from_id: STORE_CENTRO,
      store_to_id: null,
      sale_id: 'sale-store',
      reason: 'Venta - Factura: FAC-STORE',
      created_at: '2026-12-19T14:10:01.000Z',
    });
    const otherStore = automaticAdjust('auto-other-store', -1, '2026-12-19T14:10:01.000Z', 6, 5);
    otherStore.store_to_id = 'store-marino';
    const otherCompany = automaticAdjust('auto-other-co', -1, '2026-12-19T14:10:01.000Z', 6, 5);
    otherCompany.company_id = 'company-otra';

    const ops = consolidateHistorialMovements([sale, otherStore, otherCompany]);
    expect(ops.find((op) => op.primary.id === 'out-store')?.auditRecords).toHaveLength(0);
    expect(ops.filter((op) => op.category === 'OTROS')).toHaveLength(2);
  });
});

describe('historialMovimientos — filtros', () => {
  it('busca por SKU y conserva el orden descendente consolidado', () => {
    const ops = consolidateHistorialMovements([
      manualAdjust('man-1', 1, '2026-12-19T13:23:05.000Z'),
      automaticAdjust('auto-1', 1, '2026-12-19T13:23:05.000Z', 3, 4),
      manualAdjust('man-4', -1, '2026-12-19T15:37:20.000Z'),
    ]);
    const filtered = applyHistorialOperationFilters(ops, 'ALL', 'all', SKU);
    expect(filtered.map((op) => op.primary.id)).toEqual(['man-4', 'man-1']);
  });
});

describe('historialMovimientos — proximidad no es prueba suficiente', () => {
  it('no consolida una venta con su eco si el instante no es exacto, aunque diste 200 ms', () => {
    const sale = row({
      id: 'out-near',
      type: 'OUT',
      qty: -1,
      store_from_id: STORE_CENTRO,
      store_to_id: null,
      sale_id: 'sale-near',
      reason: 'Venta - Factura: FAC-NEAR',
      created_at: '2026-12-19T14:10:01.000Z',
    });
    const echo = automaticAdjust('auto-near', -1, '2026-12-19T14:10:00.800Z', 6, 5);
    const ops = consolidateHistorialMovements([sale, echo]);
    expect(ops).toHaveLength(2);
    expect(ops.find((op) => op.primary.id === 'out-near')?.auditRecords).toHaveLength(0);
    expect(ops.find((op) => op.primary.id === 'auto-near')?.pendingClassification).toBe(true);
  });

  it('mantiene visibles dos ventas independientes separadas por 1.2 segundos', () => {
    const saleA = row({
      id: 'out-a',
      type: 'OUT',
      qty: -1,
      store_from_id: STORE_CENTRO,
      store_to_id: null,
      sale_id: 'sale-a',
      reason: 'Venta - Factura: FAC-A',
      created_at: '2026-12-19T14:00:00.000Z',
    });
    const saleB = row({
      id: 'out-b',
      type: 'OUT',
      qty: -1,
      store_from_id: STORE_CENTRO,
      store_to_id: null,
      sale_id: 'sale-b',
      reason: 'Venta - Factura: FAC-B',
      created_at: '2026-12-19T14:00:01.200Z',
    });
    const ops = consolidateHistorialMovements([saleA, saleB]);
    expect(ops.map((op) => op.primary.id)).toEqual(['out-b', 'out-a']);
    expect(totalsByHistorialCategory(ops).VENTAS).toBe(-2);
  });

  it('no fusiona dos aumentos manuales independientes dentro de 2 segundos', () => {
    const ops = consolidateHistorialMovements([
      manualAdjust('man-a', 1, '2026-12-19T13:00:00.000Z'),
      manualAdjust('man-b', 1, '2026-12-19T13:00:01.500Z'),
    ]);
    expect(ops).toHaveLength(2);
    expect(totalsByHistorialCategory(ops).AUMENTOS).toBe(2);
  });

  it('deja visibles ventas y ecos ambiguos ocurridos dentro de 2 segundos', () => {
    const saleA = row({
      id: 'out-a',
      type: 'OUT',
      qty: -1,
      store_from_id: STORE_CENTRO,
      store_to_id: null,
      sale_id: 'sale-a',
      reason: 'Venta - Factura: FAC-A',
      created_at: '2026-12-19T14:00:00.000Z',
    });
    const saleB = row({
      id: 'out-b',
      type: 'OUT',
      qty: -1,
      store_from_id: STORE_CENTRO,
      store_to_id: null,
      sale_id: 'sale-b',
      reason: 'Venta - Factura: FAC-B',
      created_at: '2026-12-19T14:00:01.200Z',
    });
    const ops = consolidateHistorialMovements([
      saleA,
      saleB,
      automaticAdjust('echo-a', -1, '2026-12-19T14:00:00.000Z', 6, 5),
      automaticAdjust('echo-b', -1, '2026-12-19T14:00:01.200Z', 5, 4),
    ]);
    expect(ops.filter((op) => op.category === 'VENTAS')).toHaveLength(2);
    expect(ops.find((op) => op.primary.id === 'out-a')?.auditRecords[0]?.id).toBe('echo-a');
    expect(ops.find((op) => op.primary.id === 'out-b')?.auditRecords[0]?.id).toBe('echo-b');
  });

  it('si dos ecos comparten el mismo instante que una venta, conserva los tres registros visibles', () => {
    const sale = row({
      id: 'out-same',
      type: 'OUT',
      qty: -1,
      store_from_id: STORE_CENTRO,
      store_to_id: null,
      sale_id: 'sale-same',
      reason: 'Venta - Factura: FAC-SAME',
      created_at: '2026-12-19T14:00:00.000Z',
    });
    const ops = consolidateHistorialMovements([
      sale,
      automaticAdjust('echo-1', -1, '2026-12-19T14:00:00.000Z', 6, 5),
      automaticAdjust('echo-2', -1, '2026-12-19T14:00:00.000Z', 5, 4),
    ]);
    expect(ops).toHaveLength(3);
    expect(ops.find((op) => op.primary.id === 'out-same')?.auditRecords).toHaveLength(0);
    expect(ops.filter((op) => op.pendingClassification)).toHaveLength(2);
  });
});

describe('historialMovimientos — totales y sucursales', () => {
  const transferRows = () => {
    const out = row({
      id: 'tr-out',
      type: 'TRANSFER',
      qty: -3,
      store_from_id: STORE_CENTRO,
      store_to_id: 'store-marino',
      reason: 'Transferencia a Tu Móvil Marino',
      created_at: '2026-12-19T16:00:01.000Z',
    });
    const inn = row({
      id: 'tr-in',
      type: 'TRANSFER',
      qty: 3,
      store_from_id: STORE_CENTRO,
      store_to_id: 'store-marino',
      store_to_name: 'Tu Móvil Marino',
      reason: 'Transferencia desde Tu Móvil Centro',
      created_at: '2026-12-19T16:00:01.000Z',
    });
    return consolidateHistorialMovements([
      out,
      inn,
      automaticAdjust('auto-tr-out', -3, '2026-12-19T16:00:01.000Z', 8, 5),
      row({
        id: 'auto-tr-in',
        type: 'ADJUST',
        qty: 3,
        old_qty: 1,
        new_qty: 4,
        store_to_id: 'store-marino',
        reason: 'Ajuste automático de auditoría - Aumento',
        created_at: '2026-12-19T16:00:01.000Z',
      }),
    ]);
  };

  it('en todas las sucursales una transferencia de 3 cuenta 3 uds y neto 0', () => {
    const ops = transferRows();
    const all = applyHistorialOperationFilters(ops, 'ALL', 'all', '');
    const totals = totalsByHistorialCategory(all, 'all');
    expect(totals.transferVolume).toBe(3);
    expect(totals.transferNet).toBe(0);
    expect(totals.AUMENTOS).toBe(0);
    expect(totals.DISMINUCIONES).toBe(0);
  });

  it('en sucursal origen muestra 3 uds transferidas y neto -3', () => {
    const ops = transferRows();
    const centro = applyHistorialOperationFilters(ops, 'ALL', STORE_CENTRO, '');
    expect(centro).toHaveLength(2);
    const totals = totalsByHistorialCategory(centro, STORE_CENTRO);
    expect(totals.transferVolume).toBe(3);
    expect(totals.transferNet).toBe(-3);
  });

  it('en sucursal destino muestra 3 uds transferidas y neto +3', () => {
    const ops = transferRows();
    const marino = applyHistorialOperationFilters(ops, 'ALL', 'store-marino', '');
    expect(marino).toHaveLength(2);
    const totals = totalsByHistorialCategory(marino, 'store-marino');
    expect(totals.transferVolume).toBe(3);
    expect(totals.transferNet).toBe(3);
  });
});
