/**
 * The shared POS PIN in local/demo mode. WebCrypto's PBKDF2 keeps it out of
 * the browser storage as plain text; with the Laravel server the PIN is sent
 * once over HTTPS and only a bcrypt hash is stored there.
 */
import {
  PBKDF2_ITERATIONS,
  deriveHex,
  fromHex,
  newSalt,
  toHex,
} from "./pbkdf2";

export const PIN_ITERATIONS = PBKDF2_ITERATIONS;

export async function hashPin(pin: string) {
  const salt = newSalt();
  return {
    pinHash: await deriveHex(pin, salt, PIN_ITERATIONS),
    pinSalt: toHex(salt.buffer),
    pinIterations: PIN_ITERATIONS,
    hasPin: 1,
  };
}

export async function checkPin(
  pin: string,
  hash: string,
  salt: string,
  iterations = PIN_ITERATIONS,
) {
  if (!hash || !salt) return false;
  const value = Number(iterations);
  return (
    (await deriveHex(pin, fromHex(salt), value > 0 ? value : PIN_ITERATIONS)) ===
    hash
  );
}