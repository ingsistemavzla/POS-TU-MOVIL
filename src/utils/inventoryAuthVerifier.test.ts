import { describe, expect, it } from 'vitest';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import {
  INVENTORY_AUTH_KEY_BYTES,
  INVENTORY_AUTH_PBKDF2_ITERATIONS,
  isInventoryAuthPin,
  readInventoryAuthConfig,
  sanitizeInventoryAuthPinInput,
  timingSafeEqualHex,
  verifyInventoryAuthKey,
} from './inventoryAuthVerifier';

/** PIN sintético de prueba. No es el PIN operativo. */
const TEST_PIN = '00000001';

function makeConfig(secret: string) {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(
    secret,
    salt,
    INVENTORY_AUTH_PBKDF2_ITERATIONS,
    INVENTORY_AUTH_KEY_BYTES,
    'sha256'
  );
  return {
    saltHex: salt.toString('hex'),
    verifierHex: derived.toString('hex'),
  };
}

describe('inventoryAuthVerifier 08A.2', () => {
  it('acepta el PIN correcto como string, con ceros iniciales', async () => {
    const config = makeConfig(TEST_PIN);
    await expect(verifyInventoryAuthKey(TEST_PIN, config)).resolves.toBe(true);
    expect(typeof TEST_PIN).toBe('string');
    expect(TEST_PIN.startsWith('0')).toBe(true);
  });

  it('rechaza PIN incorrecto, vacío o con formato inválido', async () => {
    const config = makeConfig(TEST_PIN);
    await expect(verifyInventoryAuthKey('00000002', config)).resolves.toBe(false);
    await expect(verifyInventoryAuthKey('', config)).resolves.toBe(false);
    await expect(verifyInventoryAuthKey('1234567', config)).resolves.toBe(false);
    await expect(verifyInventoryAuthKey('123456789', config)).resolves.toBe(false);
    await expect(verifyInventoryAuthKey('1234567a', config)).resolves.toBe(false);
    await expect(verifyInventoryAuthKey('1234 567', config)).resolves.toBe(false);
  });

  it('valida formato de PIN sin convertirlo a número', () => {
    expect(isInventoryAuthPin('00000001')).toBe(true);
    expect(isInventoryAuthPin('12345678')).toBe(true);
    expect(isInventoryAuthPin(12345678 as unknown as string)).toBe(false);
    expect(isInventoryAuthPin('1234567')).toBe(false);
    expect(sanitizeInventoryAuthPinInput('12a3 456789')).toBe('12345678');
  });

  it('bloquea si falta configuración', async () => {
    await expect(verifyInventoryAuthKey(TEST_PIN, null)).resolves.toBe(false);
    expect(readInventoryAuthConfig({})).toBeNull();
    expect(
      readInventoryAuthConfig({
        VITE_INVENTORY_AUTH_SALT: 'zz',
        VITE_INVENTORY_AUTH_VERIFIER: 'aa',
      })
    ).toBeNull();
  });

  it('compara hex en tiempo constante de longitud', () => {
    expect(timingSafeEqualHex('abcd', 'abcd')).toBe(true);
    expect(timingSafeEqualHex('abcd', 'abce')).toBe(false);
    expect(timingSafeEqualHex('ab', 'abcd')).toBe(false);
  });
});
