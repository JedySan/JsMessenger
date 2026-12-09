// Файл с ключами чатов в формате Element («-----BEGIN MEGOLM SESSION DATA-----»): такой файл открывают
// Element, FluffyChat и другие клиенты Matrix. Формат: версия 1, соль, IV, число раундов PBKDF2,
// AES-256-CTR и HMAC-SHA-256 (ключи — из пароля через PBKDF2-SHA-512).
const HEADER = "-----BEGIN MEGOLM SESSION DATA-----";
const FOOTER = "-----END MEGOLM SESSION DATA-----";
const ROUNDS = 500_000;

const subtle = () => {
  if (!globalThis.crypto?.subtle) throw new Error("WebCrypto is not available");
  return globalThis.crypto.subtle;
};

async function deriveKeys(salt: Uint8Array<ArrayBuffer>, rounds: number, password: string) {
  const base = await subtle().importKey("raw", new TextEncoder().encode(password), { name: "PBKDF2" }, false, ["deriveBits"]);
  const bits = new Uint8Array(await subtle().deriveBits({ name: "PBKDF2", salt, iterations: rounds, hash: "SHA-512" }, base, 512));
  const aes = await subtle().importKey("raw", bits.slice(0, 32), { name: "AES-CTR" }, false, ["encrypt", "decrypt"]);
  const hmac = await subtle().importKey("raw", bits.slice(32, 64), { name: "HMAC", hash: { name: "SHA-256" } }, false, ["sign", "verify"]);
  return { aes, hmac };
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Зашифровать JSON с ключами (из exportRoomKeysAsJson) паролем — получается текст файла. */
export async function encryptKeyExport(json: string, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(16));
  // старший бит второй половины IV — ноль, чтобы счётчик AES-CTR не переполнялся (как у Element)
  iv[8] &= 0x7f;
  const { aes, hmac } = await deriveKeys(salt, ROUNDS, password);
  const cipher = new Uint8Array(await subtle().encrypt({ name: "AES-CTR", counter: iv, length: 64 }, aes, new TextEncoder().encode(json)));

  const body = new Uint8Array(1 + 16 + 16 + 4 + cipher.length + 32);
  let i = 0;
  body[i++] = 1; // версия
  body.set(salt, i);
  i += 16;
  body.set(iv, i);
  i += 16;
  new DataView(body.buffer).setUint32(i, ROUNDS);
  i += 4;
  body.set(cipher, i);
  i += cipher.length;
  const mac = new Uint8Array(await subtle().sign("HMAC", hmac, body.subarray(0, i)));
  body.set(mac, i);

  const b64 = toBase64(body);
  const lines = b64.match(/.{1,96}/g) ?? [];
  return [HEADER, ...lines, FOOTER, ""].join("\n");
}

/** Расшифровать текст файла с ключами. Неверный пароль — ошибка «bad password». */
export async function decryptKeyExport(text: string, password: string): Promise<string> {
  const start = text.indexOf(HEADER);
  const end = text.indexOf(FOOTER);
  if (start < 0 || end < 0) throw new Error("not a key file");
  const body = fromBase64(text.slice(start + HEADER.length, end).replace(/\s+/g, ""));
  if (body.length < 1 + 16 + 16 + 4 + 32 || body[0] !== 1) throw new Error("not a key file");
  const salt = body.slice(1, 17);
  const iv = body.slice(17, 33);
  const rounds = new DataView(body.buffer).getUint32(33);
  const cipher = body.slice(37, body.length - 32);
  const mac = body.slice(body.length - 32);
  const { aes, hmac } = await deriveKeys(salt, rounds, password);
  const ok = await subtle().verify("HMAC", hmac, mac, body.slice(0, body.length - 32));
  if (!ok) throw new Error("bad password");
  const plain = await subtle().decrypt({ name: "AES-CTR", counter: iv, length: 64 }, aes, cipher);
  return new TextDecoder().decode(plain);
}
