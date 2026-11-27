/**
 * Amount and fee math.
 *
 * RULE: amounts are BigInt satoshis from here to the wire. JavaScript Number
 * (53-bit float) silently loses precision at 2^53 satoshis (~92.9 BTC); any
 * arithmetic on Number is a latent funds-loss bug. UI keeps strings; the core
 * converts once with strict parsing.
 */
export const MAX_SATS = 2_100_000_000_000_000n; // 21M BTC in sats
export const MAX_SATOSHI = 2_100_000_000_000_000n; // same constant under its BIP name
export const SATS_PER_BTC = 100_000_000n;

/** Parse a user-supplied BTC amount string into satoshis. Strict:
 *  - up to 8 decimals, no rounding, trailing zeros fine
 *  - rejects: negative, non-numeric chars, > 21M BTC, empty, exponent form
 */
export function parseBtcToSats(input: string): bigint {
  const raw = input.trim();
  if (raw.length === 0 || raw.length > 20) throw new Error('amount: invalid length');
  const m = /^([0-9]+)(?:\.([0-9]{1,8}))?$/.exec(raw);
  if (!m) throw new Error('amount: not a valid BTC amount');
  const whole = m[1]!;
  const frac = m[2] ?? '';
  const padded = (frac + '00000000').slice(0, 8);
  const sats = BigInt(whole + padded);
  if (sats > MAX_SATS) throw new Error('amount: exceeds 21M BTC cap');
  return sats;
}

/** Parse plain satoshis (integer string). */
export function parseSats(input: string): bigint {
  const raw = input.trim().replace(/,/g, '');
  if (!/^[0-9]{1,16}$/.test(raw)) throw new Error('amount: not a valid satoshi integer');
  const sats = BigInt(raw);
  if (sats > MAX_SATS) throw new Error('amount: exceeds 21M BTC cap');
  return sats;
}

/** Format satoshis for display: "0.00123456" (no locale, no symbols). */
export function formatSatsToBtc(sats: bigint, decimals = 8): string {
  if (sats < 0n) throw new Error('format: negative amount');
  if (sats > MAX_SATS) throw new Error('format: amount exceeds cap');
  const neg = false;
  const divisor = 10n ** BigInt(decimals);
  const whole = sats / divisor;
  const frac = (sats % divisor).toString().padStart(decimals, '0').slice(0, decimals);
  const fracTrimmed = decimals > 0 ? '.' + frac.replace(/0+$/, '') : '';
  const prefix = neg ? '-' : '';
  return prefix + whole.toString() + (fracTrimmed === '.' ? '' : fracTrimmed);
}

/** Grouped integer display for sats: "123,456". */
export function formatSatsInteger(sats: bigint): string {
  const s = sats.toString();
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Fee rate parsing: accepts integer sat/vB strings like "12" or "12.5". */
export function parseFeeRateSatVb(input: string): bigint {
  const raw = input.trim();
  const m = /^([0-9]+)(?:\.([0-9]{1,2}))?$/.exec(raw);
  if (!m) throw new Error('fee: not a valid sat/vB rate');
  const whole = m[1]!;
  const frac = (m[2] ?? '').padEnd(2, '0').slice(0, 2);
  const rate = BigInt(whole + frac); // hundredths of a sat/vB
  if (rate < 1n) throw new Error('fee: rate below 0.01 sat/vB');
  if (rate > 1_000_00n) throw new Error('fee: rate above 1000 sat/vB requires explicit override');
  return rate;
}

/** Absolute fee from vsize and rate (both BigInt, rate in sat/vB*100). */
export function feeForVsize(vsize: bigint, rateHundredths: bigint): bigint {
  // ceil(vsize * rate / 100)
  const num = vsize * rateHundredths;
  return (num + 99n) / 100n;
}

/** Total output value of a set of outputs (overflow-checked). */
export function sumOutputs(values: bigint[]): bigint {
  let total = 0n;
  for (const v of values) {
    if (v < 0n) throw new Error('sumOutputs: negative value');
    total += v;
    if (total > MAX_SATS) throw new Error('sumOutputs: exceeds cap');
  }
  return total;
}
