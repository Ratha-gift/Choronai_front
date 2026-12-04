/**
 * PBKDF2-SHA-256 for secrets this browser keeps (local/demo passwords, POS
 * PIN). A random salt per secret and a high iteration count replace the old
 * single unsalted SHA-256. With the Laravel server the secret is sent once
 * over HTTPS and only bcrypt is stored there.
 */
export const PBKDF2_ITERATIONS = 200_000;

const encoder = new TextEncoder();

export const toHex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

export const fromHex = (value: string) => {
  const bytes = new Uint8Array(Math.floor(value.length / 2));
  for (let i = 0; i < bytes.length; i++)
    bytes[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
};

export const newSalt = () => crypto.getRandomValues(new Uint8Array(16));

export async function deriveHex(
  secret: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS,
) {
  if (!globalThis.crypto?.subtle)
    throw new Error("Hashing needs HTTPS or localhost.");
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    key,
    256,
  );
  return toHex(bits);
}

/**
 * `pbkdf2$<iterations>$<salt hex>$<hash hex>` — self-describing, so the local
 * server can verify it (and still accept older SHA-256 rows once each).
 */
export async function hashLocalPassword(password: string) {
  const salt = newSalt();
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt.buffer)}$${await deriveHex(password, salt)}`;
}