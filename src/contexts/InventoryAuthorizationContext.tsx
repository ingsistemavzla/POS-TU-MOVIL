import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { InventoryAuthorizationModal } from '@/components/auth/InventoryAuthorizationModal';
import {
  readInventoryAuthConfig,
  verifyInventoryAuthKey,
} from '@/utils/inventoryAuthVerifier';

type InventoryAuthorizationContextValue = {
  requestInventoryAuthorization: () => Promise<boolean>;
};

const InventoryAuthorizationContext = createContext<InventoryAuthorizationContextValue | null>(
  null
);

export const InventoryAuthorizationProvider: React.FC<{ children: ReactNode }> = ({
  children,
}) => {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const resolverRef = useRef<((ok: boolean) => void) | null>(null);
  const pendingRef = useRef<Promise<boolean> | null>(null);
  const settledRef = useRef(false);

  const settle = useCallback((ok: boolean) => {
    if (settledRef.current) return;
    settledRef.current = true;
    setOpen(false);
    setError(null);
    setBusy(false);
    const resolve = resolverRef.current;
    resolverRef.current = null;
    pendingRef.current = null;
    resolve?.(ok);
  }, []);

  const requestInventoryAuthorization = useCallback(() => {
    if (pendingRef.current) {
      return pendingRef.current;
    }

    settledRef.current = false;
    setError(null);
    setBusy(false);
    setOpen(true);

    const promise = new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
    pendingRef.current = promise;
    return promise;
  }, []);

  const handleCancel = useCallback(() => {
    if (busy) return;
    settle(false);
  }, [busy, settle]);

  const handleAuthorize = useCallback(
    async (secret: string) => {
      if (busy || settledRef.current) return;
      setBusy(true);
      setError(null);

      const config = readInventoryAuthConfig();
      if (!config) {
        setBusy(false);
        setError('Clave incorrecta');
        return;
      }

      const ok = await verifyInventoryAuthKey(secret, config);
      if (!ok) {
        setBusy(false);
        setError('Clave incorrecta');
        return;
      }

      settle(true);
    },
    [busy, settle]
  );

  const value = useMemo(
    () => ({ requestInventoryAuthorization }),
    [requestInventoryAuthorization]
  );

  return (
    <InventoryAuthorizationContext.Provider value={value}>
      {children}
      <InventoryAuthorizationModal
        open={open}
        error={error}
        busy={busy}
        onCancel={handleCancel}
        onAuthorize={handleAuthorize}
      />
    </InventoryAuthorizationContext.Provider>
  );
};

export function useInventoryAuthorization(): InventoryAuthorizationContextValue {
  const ctx = useContext(InventoryAuthorizationContext);
  if (!ctx) {
    throw new Error('useInventoryAuthorization debe usarse dentro de InventoryAuthorizationProvider');
  }
  return ctx;
}
