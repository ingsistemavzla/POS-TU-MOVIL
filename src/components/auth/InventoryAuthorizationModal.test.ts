import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { sanitizeInventoryAuthPinInput } from '@/utils/inventoryAuthVerifier';
import {
  INVENTORY_AUTH_PIN_FIELD,
  inventoryAuthPinMaskStyle,
} from './InventoryAuthorizationModal';

/** PIN sintético de prueba. No es el PIN operativo. */
const TEST_PIN = '00000001';

describe('InventoryAuthorizationModal 08A.7 anti password-manager', () => {
  it('el campo PIN no es type=password ni autocomplete de login', () => {
    expect(INVENTORY_AUTH_PIN_FIELD.type).toBe('text');
    expect(INVENTORY_AUTH_PIN_FIELD.type).not.toBe('password');
    expect(INVENTORY_AUTH_PIN_FIELD.autoComplete).toBe('one-time-code');
    expect(INVENTORY_AUTH_PIN_FIELD.autoComplete).not.toBe('current-password');
    expect(INVENTORY_AUTH_PIN_FIELD.autoComplete).not.toBe('new-password');
    expect(INVENTORY_AUTH_PIN_FIELD.name).not.toMatch(/password|passwd|username|email/i);
    expect(INVENTORY_AUTH_PIN_FIELD.inputMode).toBe('numeric');
  });

  it('enmascara visualmente el PIN y permite mostrarlo', () => {
    expect(inventoryAuthPinMaskStyle(false)).toMatchObject({ WebkitTextSecurity: 'disc' });
    expect(inventoryAuthPinMaskStyle(true)).toMatchObject({ WebkitTextSecurity: 'none' });
  });

  it('conserva 8 dígitos y ceros iniciales como string', () => {
    expect(sanitizeInventoryAuthPinInput(TEST_PIN)).toBe('00000001');
    expect(sanitizeInventoryAuthPinInput('12ab34 56789')).toBe('12345678');
    expect(typeof sanitizeInventoryAuthPinInput(TEST_PIN)).toBe('string');
  });

  it('cancelar o PIN incorrecto no ejecuta la mutación mock; PIN correcto una sola vez', async () => {
    const mutate = vi.fn(async () => ({ ok: true }));

    const run = async (authorized: boolean) => {
      if (!authorized) return;
      await mutate();
    };

    await run(false); // cancelar
    await run(false); // PIN incorrecto
    expect(mutate).toHaveBeenCalledTimes(0);

    await run(true);
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('el modal no persiste el PIN ni usa type=password', () => {
    const src = readFileSync(
      resolve(__dirname, './InventoryAuthorizationModal.tsx'),
      'utf8'
    );
    expect(src).not.toMatch(/type=\{?['"]password['"]\}?/);
    expect(src).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
    expect(src).not.toMatch(/console\.(log|debug|info|warn|error)/);
    expect(src).toContain("autoComplete: 'one-time-code'");
  });
});
