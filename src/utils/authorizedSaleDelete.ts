/**
 * Eliminación de factura con autorización de PIN en interfaz.
 * El PIN no se recibe, no se guarda y no se envía al servidor.
 *
 * Permisos (esta fase no los modifica):
 * - Lista (`SalesPage`): el botón solo se muestra a `admin` y `master_admin`.
 * - Detalle (`SaleDetailModal`): el botón "Eliminar Venta" no filtra por rol.
 * - Producción: `delete_sale_and_restore_inventory` acepta `admin` y `manager`
 *   de la misma empresa, y solo ventas `completed`. `master_admin` ve el botón
 *   en la lista, pero el RPC de producción no lo incluye.
 */

export type SaleDeleteRoute = 'list' | 'detail';

export type DeleteSaleRpcError = {
  message?: string;
} | null;

export type AuthorizedSaleDeleteOutcome =
  | { status: 'aborted'; reason: 'busy' | 'missing' | 'unauthorized' | 'stale' }
  | { status: 'transport_error'; message: string }
  | { status: 'rejected'; message: string }
  | { status: 'deleted'; warnings: string[] };

export type ExecuteAuthorizedSaleDeleteArgs = {
  saleId: string | null | undefined;
  getCurrentSaleId: () => string | null | undefined;
  isContextActive: () => boolean;
  requestAuthorization: () => Promise<boolean>;
  invokeDelete: (saleId: string) => Promise<{
    data: unknown;
    error: DeleteSaleRpcError;
  }>;
  inFlight: { current: boolean };
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function collectDeleteSaleWarnings(data: unknown): string[] {
  const record = asRecord(data);
  if (!record) return [];

  const warnings: string[] = [];
  const pushText = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) {
      warnings.push(value.trim());
    }
  };

  pushText(record.warning);
  if (typeof record.warnings === 'string') {
    pushText(record.warnings);
  } else if (Array.isArray(record.warnings)) {
    for (const item of record.warnings) {
      if (typeof item === 'string') {
        pushText(item);
      } else {
        const nested = asRecord(item);
        if (nested) pushText(nested.message);
      }
    }
  }

  return warnings;
}

export function interpretDeleteSaleRpcResult(
  error: DeleteSaleRpcError,
  data: unknown
): AuthorizedSaleDeleteOutcome {
  if (error) {
    return {
      status: 'transport_error',
      message: error.message?.trim() || 'Error de transporte al eliminar la venta',
    };
  }

  const record = asRecord(data);
  if (!record) {
    return {
      status: 'rejected',
      message: 'No se recibió una confirmación válida del servidor',
    };
  }

  if (record.success !== true) {
    const message =
      (typeof record.error === 'string' && record.error.trim()) ||
      (typeof record.message === 'string' && record.message.trim()) ||
      'El servidor no confirmó la eliminación';
    return { status: 'rejected', message };
  }

  return {
    status: 'deleted',
    warnings: collectDeleteSaleWarnings(record),
  };
}

export function deletedSaleToastCopy(
  invoiceLabel: string,
  warnings: string[]
): { title: string; description: string; variant: 'success' | 'default' } {
  if (warnings.length > 0) {
    return {
      title: 'Venta eliminada con advertencias',
      description: `La factura ${invoiceLabel} se eliminó. ${warnings.join(' ')}`,
      variant: 'default',
    };
  }

  return {
    title: 'Venta eliminada',
    description: `La factura ${invoiceLabel} se eliminó.`,
    variant: 'success',
  };
}

export async function executeAuthorizedSaleDelete(
  args: ExecuteAuthorizedSaleDeleteArgs
): Promise<AuthorizedSaleDeleteOutcome> {
  const saleId = args.saleId?.trim();
  if (!saleId) {
    return { status: 'aborted', reason: 'missing' };
  }

  if (args.inFlight.current) {
    return { status: 'aborted', reason: 'busy' };
  }

  args.inFlight.current = true;

  try {
    const authorized = await args.requestAuthorization();
    if (!authorized) {
      return { status: 'aborted', reason: 'unauthorized' };
    }

    const currentSaleId = args.getCurrentSaleId()?.trim() || null;
    if (!args.isContextActive() || currentSaleId !== saleId) {
      return { status: 'aborted', reason: 'stale' };
    }

    const { data, error } = await args.invokeDelete(saleId);
    return interpretDeleteSaleRpcResult(error, data);
  } finally {
    args.inFlight.current = false;
  }
}
