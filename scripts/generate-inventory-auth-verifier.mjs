#!/usr/bin/env node
/**
 * CASO-015 Fase 08A.2 — genera salt + verificador PBKDF2 a partir de un PIN.
 * PIN: exactamente 8 dígitos numéricos, tratado como string (ceros iniciales válidos).
 * Preferir la utilidad gráfica de Escritorio; no pasar el PIN como argumento.
 * No imprime el PIN. Pegar salt/verifier en .env.local o Render.
 *
 * Protección operativa temporal. La Fase 08B deberá validar en servidor
 * y limitar intentos de forma efectiva.
 */
import { pbkdf2Sync, randomBytes } from 'node:crypto';

const ITERATIONS = 100_000;
const KEY_BYTES = 32;
const PIN_RE = /^\d{8}$/;

const secret = process.env.INVENTORY_AUTH_KEY;
if (typeof secret !== 'string' || !PIN_RE.test(secret)) {
  console.error('Defina INVENTORY_AUTH_KEY como PIN de exactamente 8 dígitos. No la pase como argumento.');
  process.exit(1);
}

const salt = randomBytes(16);
const verifier = pbkdf2Sync(secret, salt, ITERATIONS, KEY_BYTES, 'sha256');

console.log('VITE_INVENTORY_AUTH_SALT=' + salt.toString('hex'));
console.log('VITE_INVENTORY_AUTH_VERIFIER=' + verifier.toString('hex'));
console.log('# Iteraciones PBKDF2-SHA256: ' + ITERATIONS);
console.log('# Reinicie el servidor Vite / rebuild tras cambiar estas variables.');
