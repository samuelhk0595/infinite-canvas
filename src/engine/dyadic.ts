/** Exact finite binary rational. A world coordinate is n * 2^e, never a global double.
 * The resource budget bounds allocations, not the camera's magnification.
 */
export interface Dyadic { n: bigint; e: number }
export const ZERO: Dyadic = Object.freeze({ n: 0n, e: 0 });
export const MAX_BITS = 2_000_000;
const bits = (n: bigint) => (n < 0n ? -n : n).toString(2).length;
const lengths = new WeakMap<Dyadic, { n: bigint; bits: number }>();
function bitLength(a: Dyadic): number {
  const cached = lengths.get(a);
  if (cached?.n === a.n) return cached.bits;
  const count = bits(a.n); lengths.set(a, { n: a.n, bits: count }); return count;
}

export function dyadic(n: bigint, e = 0): Dyadic {
  if (!Number.isSafeInteger(e)) throw new Error('Expoente fora da capacidade de representação.');
  if (!n) return ZERO;
  // Chunk normalization matters for long exact cancellation chains.
  while ((n & 0xffffffffn) === 0n) { n >>= 32n; e += 32; }
  while ((n & 1n) === 0n) { n >>= 1n; e++; }
  const count = bits(n);
  if (!Number.isSafeInteger(e) || count > MAX_BITS) throw new Error('Orçamento de precisão excedido; o documento foi preservado.');
  const result = { n, e }; lengths.set(result, { n, bits: count }); return result;
}
const buffer = new DataView(new ArrayBuffer(8));
export function fromNumber(value: number): Dyadic {
  if (!Number.isFinite(value)) throw new Error('Coordenada não finita.');
  if (value === 0) return ZERO;
  buffer.setFloat64(0, value);
  const raw = buffer.getBigUint64(0);
  const exponent = Number((raw >> 52n) & 2047n);
  let mantissa = raw & ((1n << 52n) - 1n);
  if (exponent) mantissa |= 1n << 52n;
  if (raw >> 63n) mantissa = -mantissa;
  return dyadic(mantissa, exponent ? exponent - 1023 - 52 : -1074);
}
export function shift(a: Dyadic, e: number): Dyadic {
  if (!a.n) return ZERO;
  const exponent = a.e + e;
  if (!Number.isSafeInteger(exponent)) throw new Error('Expoente fora da capacidade de representação.');
  if ((a.n & 1n) === 0n) return dyadic(a.n, exponent);
  const count = bitLength(a);
  if (count > MAX_BITS) throw new Error('Orçamento de precisão excedido; o documento foi preservado.');
  const result = { n: a.n, e: exponent }; lengths.set(result, { n: a.n, bits: count }); return result;
}
export function neg(a: Dyadic): Dyadic {
  const result = { n: -a.n, e: a.e }; lengths.set(result, { n: result.n, bits: bitLength(a) }); return result;
}
export function add(a: Dyadic, b: Dyadic): Dyadic {
  if (!a.n) return b;
  if (!b.n) return a;
  const e = Math.min(a.e, b.e);
  if (Math.max(a.e - e + bitLength(a), b.e - e + bitLength(b)) > MAX_BITS) {
    throw new Error('Orçamento de precisão excedido; reduza a distância entre escalas.');
  }
  return dyadic((a.n << BigInt(a.e - e)) + (b.n << BigInt(b.e - e)), e);
}
export const sub = (a: Dyadic, b: Dyadic) => add(a, neg(b));
export const mul = (a: Dyadic, b: Dyadic) => dyadic(a.n * b.n, a.e + b.e);
export function compare(a: Dyadic, b: Dyadic): number {
  if (a.n === b.n && a.e === b.e) return 0;
  if (a.n >= 0n && b.n < 0n) return 1;
  if (a.n < 0n && b.n >= 0n) return -1;
  if (!a.n) return b.n > 0n ? -1 : 1;
  if (!b.n) return a.n > 0n ? 1 : -1;
  const magnitude = (bitLength(a) + a.e) - (bitLength(b) + b.e);
  if (magnitude) return Math.sign(magnitude) * (a.n > 0n ? 1 : -1);
  const d = sub(a, b).n;
  return d > 0n ? 1 : d < 0n ? -1 : 0;
}
/** Convert only AFTER cancellation. Infinity denotes a proven far-away value. */
export function toNumber(a: Dyadic, relativeExponent = 0): number {
  if (!a.n) return 0;
  const length = bitLength(a), exponent = a.e - relativeExponent;
  if (exponent + length - 1 > 1023) return a.n < 0n ? -Infinity : Infinity;
  const magnitude = a.n < 0n ? -a.n : a.n;
  // Round once to the binary64 grid (including subnormals), ties to even.
  const discard = Math.max(0, length - 53, -1074 - exponent);
  if (discard > length) return a.n < 0n ? -0 : 0;
  let leading = magnitude >> BigInt(discard);
  if (discard) {
    const remainder = magnitude - (leading << BigInt(discard));
    const half = 1n << BigInt(discard - 1);
    if (remainder > half || (remainder === half && (leading & 1n))) leading++;
  }
  const v = Number(leading) * 2 ** (exponent + discard);
  return a.n < 0n ? -v : v;
}
export const magnitudeExponent = (a: Dyadic) => a.n ? a.e + bitLength(a) - 1 : -Infinity;
export const equal = (a: Dyadic, b: Dyadic) => a.n === b.n && a.e === b.e;
export function ratio(a: Dyadic, b: Dyadic): number {
  if (!b.n) throw new Error('Divisão por zero.');
  if (!a.n) return 0;
  const ea = a.e + bitLength(a) - 1, eb = b.e + bitLength(b) - 1;
  const mantissa = toNumber(a, ea) / toNumber(b, eb), delta = ea - eb;
  if (delta > 2048) return Math.sign(mantissa) * Infinity;
  if (delta < -2048) return Math.sign(mantissa) * 0;
  return toNumber(shift(fromNumber(mantissa), delta));
}
export type PackedDyadic = [string, number];
export const pack = (a: Dyadic): PackedDyadic => [a.n.toString(16), a.e];
export function unpack(value: unknown): Dyadic {
  if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== 'string' || !/^-?[0-9a-f]+$/.test(value[0]) || value[0].length > MAX_BITS / 4 + 2 || !Number.isSafeInteger(value[1])) {
    throw new Error('Coordenada inválida no arquivo.');
  }
  const s = value[0];
  const n = s[0] === '-' ? -BigInt(`0x${s.slice(1)}`) : BigInt(`0x${s}`);
  return dyadic(n, value[1]);
}
