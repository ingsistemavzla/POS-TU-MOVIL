import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  deletedSaleToastCopy,
  executeAuthorizedSaleDelete,
  interpretDeleteSaleRpcResult,
  type SaleDeleteRoute,
} from './authorizedSaleDelete';

type RouteHarness = {
  route: SaleDeleteRoute;
  currentSaleId: string | null;
  contextActive: boolean;
  inFlight: { current: boolean };
  requestAuthorization: ReturnType<typeof vi.fn>;
  invokeDelete: ReturnType<typeof vi.fn>;
  run: (saleId?: string | null) => ReturnType<typeof executeAuthorizedSaleDelete>;
};

function createRouteHarness(route: SaleDeleteRoute): RouteHarness {
  const harness: RouteHarness = {
    route,
    currentSaleId: 'sale-1',
    contextActive: true,
    inFlight: { current: false },
    requestAuthorization: vi.fn(async () => true),
    invokeDelete: vi.fn(async (saleId: string) => ({
      data: { success: true, sale_id: saleId },
      error: null,
    })),
    run: (saleId = 'sale-1') =>
      executeAuthorizedSaleDelete({
        saleId,
        getCurrentSaleId: () => harness.currentSaleId,
        isContextActive: () => harness.contextActive,
        requestAuthorization: () => harness.requestAuthorization(),
        invokeDelete: (id) => harness.invokeDelete(id),
        inFlight: harness.inFlight,
      }),
  };
  return harness;
}

describe.each<SaleDeleteRoute>(['list', 'detail'])(
  'eliminación autorizada desde la ruta %s',
  (route) => {
    it('cancelar no llama al RPC', async () => {
      const harness = createRouteHarness(route);
      harness.requestAuthorization.mockResolvedValue(false);

      await expect(harness.run()).resolves.toEqual({
        status: 'aborted',
        reason: 'unauthorized',
      });
      expect(harness.invokeDelete).not.toHaveBeenCalled();
    });

    it('PIN incorrecto no llama al RPC', async () => {
      const harness = createRouteHarness(route);
      harness.requestAuthorization.mockResolvedValue(false);

      await expect(harness.run()).resolves.toEqual({
        status: 'aborted',
        reason: 'unauthorized',
      });
      expect(harness.invokeDelete).not.toHaveBeenCalled();
    });

    it('PIN válido llama una sola vez con p_sale_id', async () => {
      const harness = createRouteHarness(route);

      await expect(harness.run('sale-1')).resolves.toEqual({
        status: 'deleted',
        warnings: [],
      });
      expect(harness.invokeDelete).toHaveBeenCalledTimes(1);
      expect(harness.invokeDelete).toHaveBeenCalledWith('sale-1');
    });

    it('el doble clic no envía un segundo RPC', async () => {
      const harness = createRouteHarness(route);
      let releaseAuth: (value: boolean) => void = () => undefined;
      harness.requestAuthorization.mockImplementation(
        () =>
          new Promise<boolean>((resolve) => {
            releaseAuth = resolve;
          })
      );

      const first = harness.run('sale-1');
      const second = harness.run('sale-1');

      await expect(second).resolves.toEqual({ status: 'aborted', reason: 'busy' });
      releaseAuth(true);
      await expect(first).resolves.toEqual({ status: 'deleted', warnings: [] });
      expect(harness.invokeDelete).toHaveBeenCalledTimes(1);
    });

    it('si cambia la factura seleccionada no llama al RPC', async () => {
      const harness = createRouteHarness(route);
      harness.requestAuthorization.mockImplementation(async () => {
        harness.currentSaleId = 'sale-2';
        return true;
      });

      await expect(harness.run('sale-1')).resolves.toEqual({
        status: 'aborted',
        reason: 'stale',
      });
      expect(harness.invokeDelete).not.toHaveBeenCalled();
    });

    it('el rechazo de transporte no se trata como éxito', async () => {
      const harness = createRouteHarness(route);
      harness.invokeDelete.mockResolvedValue({
        data: null,
        error: { message: 'network down' },
      });

      await expect(harness.run()).resolves.toEqual({
        status: 'transport_error',
        message: 'network down',
      });
    });

    it('success:false no se trata como eliminación confirmada', async () => {
      const harness = createRouteHarness(route);
      harness.invokeDelete.mockResolvedValue({
        data: { success: false, error: 'Permisos insuficientes' },
        error: null,
      });

      await expect(harness.run()).resolves.toEqual({
        status: 'rejected',
        message: 'Permisos insuficientes',
      });
    });

    it('success:true con advertencias conserva la eliminación y no sugiere repetirla', async () => {
      const harness = createRouteHarness(route);
      harness.invokeDelete.mockResolvedValue({
        data: {
          success: true,
          warnings: ['No se pudo registrar un movimiento de auditoría'],
        },
        error: null,
      });

      const outcome = await harness.run();
      expect(outcome).toEqual({
        status: 'deleted',
        warnings: ['No se pudo registrar un movimiento de auditoría'],
      });

      const copy = deletedSaleToastCopy(
        'FAC-1',
        outcome.status === 'deleted' ? outcome.warnings : []
      );
      expect(copy.title).toBe('Venta eliminada con advertencias');
      expect(copy.description).toContain('No se pudo registrar un movimiento de auditoría');
      expect(copy.description.toLowerCase()).not.toMatch(/reintent|repetir|vuelve a eliminar/);
      expect(copy.description.toLowerCase()).not.toMatch(/se repuso|inventario restaurado|restituci[oó]n verificada/);
    });
  }
);

describe('ruta de detalle: cierre del modal', () => {
  it('si se cierra el detalle durante el PIN no llama al RPC', async () => {
    const harness = createRouteHarness('detail');
    harness.requestAuthorization.mockImplementation(async () => {
      harness.contextActive = false;
      harness.currentSaleId = null;
      return true;
    });

    await expect(harness.run('sale-1')).resolves.toEqual({
      status: 'aborted',
      reason: 'stale',
    });
    expect(harness.invokeDelete).not.toHaveBeenCalled();
  });
});

describe('interpretación del RPC', () => {
  it('no presenta la restitución como verificada solo por success', () => {
    const copy = deletedSaleToastCopy('FAC-9', []);
    expect(copy.description).toBe('La factura FAC-9 se eliminó.');
    expect(copy.description.toLowerCase()).not.toMatch(/se repuso|inventario/);
  });

  it('success distinto de true no es éxito aunque no haya error de transporte', () => {
    expect(interpretDeleteSaleRpcResult(null, { success: false })).toMatchObject({
      status: 'rejected',
    });
    expect(interpretDeleteSaleRpcResult(null, { message: 'ok' })).toMatchObject({
      status: 'rejected',
    });
    expect(interpretDeleteSaleRpcResult(null, 'Venta eliminada')).toMatchObject({
      status: 'rejected',
    });
  });
});

describe('integración de las dos rutas en la interfaz', () => {
  const salesPage = readFileSync(resolve(__dirname, '../pages/SalesPage.tsx'), 'utf8');
  const detailModal = readFileSync(
    resolve(__dirname, '../components/sales/SaleDetailModal.tsx'),
    'utf8'
  );

  it.each([
    ['lista', salesPage],
    ['detalle', detailModal],
  ])('%s pide PIN después de confirmar y no envía el PIN al RPC', (_label, source) => {
    expect(source).toContain('requestInventoryAuthorization');
    expect(source).toContain('executeAuthorizedSaleDelete');
    expect(source).toContain("rpc('delete_sale_and_restore_inventory'");
    expect(source).toContain('p_sale_id');
    expect(source).not.toMatch(/p_pin|p_password|inventoryAuthVerifier|verifyInventoryAuthKey/);
    expect(source).not.toMatch(/localStorage.*[Pp]in|sessionStorage.*[Pp]in/);
  });

  it('conserva la visibilidad actual de los botones y documenta la diferencia con producción', () => {
    expect(salesPage).toContain("userProfile?.role === 'master_admin' || userProfile?.role === 'admin'");
    expect(salesPage).not.toContain("userProfile?.role === 'manager'");
    expect(detailModal).toContain('Eliminar Venta');
    expect(salesPage).toMatch(/admin y manager/);
    expect(detailModal).toMatch(/admin y manager/);
  });
});
