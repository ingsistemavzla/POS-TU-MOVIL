/**
 * CASO-015 Fase 08A.2 — verificador temporal frontend.
 * PIN de autorización: exactamente 8 dígitos, siempre como string.
 * Protección operativa temporal: el salt y el hash PBKDF2 viajan en el bundle
 * y son visibles en el navegador. Se elude con llamadas directas al backend.
 * La Fase 08B deberá incorporar validación obligatoria en servidor y
 * limitación efectiva de intentos.
 */

export const INVENTORY_AUTH_PBKDF2_ITERATIONS = 100_000;
export const INVENTORY_AUTH_KEY_BYTES = 32;
export const INVENTORY_AUTH_PIN_LENGTH = 8;

const PIN_RE = /^\d{8}$/;

const HEX_RE = /^[0-9a-f]+$/i;

export type InventoryAuthConfig = {
  saltHex: string;
  verifierHex: string;
};

export function readInventoryAuthConfig(
  env: Record<string, string | undefined> = import.meta.env as Record<string, string | undefined>
): InventoryAuthConfig | null {
  const saltHex = (env.VITE_INVENTORY_AUTH_SALT || '').trim().toLowerCase();
  const verifierHex = (env.VITE_INVENTORY_AUTH_VERIFIER || '').trim().toLowerCase();
  if (!saltHex || !verifierHex) return null;
  if (!HEX_RE.test(saltHex) || !HEX_RE.test(verifierHex)) return null;
  if (saltHex.length < 16 || saltHex.length % 2 !== 0) return null;
  if (verifierHex.length !== INVENTORY_AUTH_KEY_BYTES * 2) return null;
  return { saltHex, verifierHex };
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (!HEX_RE.test(clean) || clean.length % 2 !== 0) {
    throw new Error('hex inválido');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

async function deriveVerifierHex(secret: string, saltHex: string): Promise<string> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: hexToBytes(saltHex),
      iterations: INVENTORY_AUTH_PBKDF2_ITERATIONS,
    },
    keyMaterial,
    INVENTORY_AUTH_KEY_BYTES * 8
  );
  return bytesToHex(new Uint8Array(bits));
}

/** PIN de 8 dígitos. Nunca convertir a número (conserva ceros iniciales). */
export function isInventoryAuthPin(candidate: unknown): candidate is string {
  return typeof candidate === 'string' && PIN_RE.test(candidate);
}

export function sanitizeInventoryAuthPinInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, INVENTORY_AUTH_PIN_LENGTH);
}

export async function verifyInventoryAuthKey(
  candidate: string,
  config: InventoryAuthConfig | null = readInventoryAuthConfig()
): Promise<boolean> {
  if (!config) return false;
  if (!isInventoryAuthPin(candidate)) return false;
  try {
    const derived = await deriveVerifierHex(candidate, config.saltHex);
    return timingSafeEqualHex(derived, config.verifierHex);
  } catch {
    return false;
  }
}
