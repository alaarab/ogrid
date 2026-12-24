// Password hashes for protected sheets (ECMA-376, 18.3.1.85). They keep
// honest people from editing by accident; they don't encrypt anything.

import type { WorksheetProtection, WorksheetProtectionOptions } from './types';

/** How often the hash is repeated. Excel uses this many. */
const SPIN_COUNT = 100_000;

export function protectionFor(password: string | undefined, options: WorksheetProtectionOptions = {}): WorksheetProtection {
  const { spinCount, ...allowed } = options;
  const base: WorksheetProtection = { sheet: true, ...allowed };
  if (!password) return base;
  const rounds = spinCount === undefined || !Number.isFinite(spinCount) ? SPIN_COUNT : Math.max(0, Math.round(spinCount));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { ...base, algorithmName: 'SHA-512', saltValue: toBase64(salt), spinCount: rounds, hashValue: hashPassword(password, salt, rounds) };
}

/** Whether a password opens a protected sheet; undefined when its hash is of a kind not known here. */
export function checkPassword(protection: WorksheetProtection, password: string): boolean | undefined {
  if (protection.algorithmName !== 'SHA-512' || !protection.saltValue) return undefined;
  const salt = Uint8Array.from(atob(protection.saltValue), (ch) => ch.charCodeAt(0));
  return hashPassword(password, salt, protection.spinCount ?? 0) === protection.hashValue;
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

export function hashPassword(password: string, salt: Uint8Array, rounds: number): string {
  const text = new Uint8Array(salt.length + password.length * 2);
  text.set(salt);
  for (let i = 0; i < password.length; i++) {
    const code = password.charCodeAt(i);
    text[salt.length + i * 2] = code & 0xff;
    text[salt.length + i * 2 + 1] = code >> 8;
  }
  let hash = sha512(text);
  const next = new Uint8Array(68);
  for (let i = 0; i < rounds; i++) {
    next.set(hash);
    next[64] = i & 0xff;
    next[65] = (i >>> 8) & 0xff;
    next[66] = (i >>> 16) & 0xff;
    next[67] = i >>> 24;
    hash = sha512(next);
  }
  return toBase64(hash);
}

/** Round constants and start values: the first 64 bits of the fractions of the cube and square roots of primes. */
const { K, H } = (() => {
  const primes: number[] = [];
  for (let n = 2; primes.length < 80; n++) if (primes.every((p) => n % p)) primes.push(n);
  const root = (n: bigint, power: bigint) => {
    // Newton's method on integers, from above.
    let x = 1n << 80n;
    for (;;) {
      const y = ((power - 1n) * x + n / x ** (power - 1n)) / power;
      if (y >= x) return x;
      x = y;
    }
  };
  const words = (power: number, count: number) => Uint32Array.from(primes.slice(0, count).flatMap((p) => {
    const bits = root(BigInt(p) << BigInt(64 * power), BigInt(power)) & 0xffffffffffffffffn;
    return [Number(bits >> 32n), Number(bits & 0xffffffffn)];
  }));
  return { K: words(3, 80), H: words(2, 8) };
})();

const W = new Int32Array(160);

/** SHA-512 on pairs of 32-bit halves: 100,000 rounds take a fraction of a second, where BigInt takes many. */
function sha512(message: Uint8Array): Uint8Array {
  const blocks = Math.ceil((message.length + 17) / 128);
  const data = new Uint8Array(blocks * 128);
  data.set(message);
  data[message.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(data.length - 4, message.length * 8);
  const h = Int32Array.from(H);
  const s = new Int32Array(16);
  for (let block = 0; block < data.length; block += 128) {
    for (let i = 0; i < 32; i++) W[i] = view.getInt32(block + i * 4);
    for (let i = 32; i < 160; i += 2) {
      const [ah, al, bh, bl] = [W[i - 30] as number, W[i - 29] as number, W[i - 4] as number, W[i - 3] as number];
      const s0h = ((ah >>> 1) | (al << 31)) ^ ((ah >>> 8) | (al << 24)) ^ (ah >>> 7);
      const s0l = ((al >>> 1) | (ah << 31)) ^ ((al >>> 8) | (ah << 24)) ^ ((al >>> 7) | (ah << 25));
      const s1h = ((bh >>> 19) | (bl << 13)) ^ ((bl >>> 29) | (bh << 3)) ^ (bh >>> 6);
      const s1l = ((bl >>> 19) | (bh << 13)) ^ ((bh >>> 29) | (bl << 3)) ^ ((bl >>> 6) | (bh << 26));
      const low = (s0l >>> 0) + (s1l >>> 0) + ((W[i - 13] as number) >>> 0) + ((W[i - 31] as number) >>> 0);
      W[i + 1] = low | 0;
      W[i] = (s0h + s1h + (W[i - 14] as number) + (W[i - 32] as number) + Math.floor(low / 0x100000000)) | 0;
    }
    s.set(h);
    for (let i = 0; i < 160; i += 2) {
      const [eh, el, ah, al] = [s[8] as number, s[9] as number, s[0] as number, s[1] as number];
      const S1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23));
      const S1l = ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23));
      const chh = (eh & (s[10] as number)) ^ (~eh & (s[12] as number));
      const chl = (el & (s[11] as number)) ^ (~el & (s[13] as number));
      const low1 = ((s[15] as number) >>> 0) + (S1l >>> 0) + (chl >>> 0) + (K[i + 1] as number) + ((W[i + 1] as number) >>> 0);
      const high1 = ((s[14] as number) + S1h + chh + (K[i] as number) + (W[i] as number) + Math.floor(low1 / 0x100000000)) | 0;
      const S0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25));
      const S0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25));
      const majh = (ah & (s[2] as number)) ^ (ah & (s[4] as number)) ^ ((s[2] as number) & (s[4] as number));
      const majl = (al & (s[3] as number)) ^ (al & (s[5] as number)) ^ ((s[3] as number) & (s[5] as number));
      const low2 = (S0l >>> 0) + (majl >>> 0);
      const high2 = S0h + majh + Math.floor(low2 / 0x100000000);
      s.copyWithin(2, 0, 14);
      const e = ((s[9] as number) >>> 0) + (low1 >>> 0);
      s[9] = e | 0;
      s[8] = ((s[8] as number) + high1 + Math.floor(e / 0x100000000)) | 0;
      const a = (low1 >>> 0) + (low2 >>> 0);
      s[1] = a | 0;
      s[0] = (high1 + high2 + Math.floor(a / 0x100000000)) | 0;
    }
    for (let i = 0; i < 16; i += 2) {
      const low = ((h[i + 1] as number) >>> 0) + ((s[i + 1] as number) >>> 0);
      h[i + 1] = low | 0;
      h[i] = ((h[i] as number) + (s[i] as number) + Math.floor(low / 0x100000000)) | 0;
    }
  }
  const out = new DataView(new ArrayBuffer(64));
  h.forEach((word, i) => { out.setInt32(i * 4, word); });
  return new Uint8Array(out.buffer);
}
