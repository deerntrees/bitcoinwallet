import { describe, expect, it } from 'vitest';
import {
  parseBtcToSats,
  parseSats,
  formatSatsToBtc,
  parseFeeRateSatVb,
  feeForVsize,
  sumOutputs,
  MAX_SATS,
} from '../src-core/amount.js';

describe('amounts (BigInt discipline)', () => {
  it('parses BTC amounts into satoshis', () => {
    expect(parseBtcToSats('1')).toBe(100_000_000n);
    expect(parseBtcToSats('0.001')).toBe(100_000n);
    expect(parseBtcToSats('0.00000001')).toBe(1n);
    expect(parseBtcToSats('0.00000000')).toBe(0n);
    expect(parseBtcToSats('1.23456789')).toBe(123_456_789n);
  });

  it('rejects garbage, negatives, and precision loss risks', () => {
    // '21.5' is deliberately absent: 21.5 BTC is a VALID amount (> the 21M
    // cap only in whole-coin terms) — the cap check is on satoshis.
    const bad = ['', '-1', '1..2', '1,000', '1e3', 'abc', '0.123456789', '1.2.3', '0x1', '12.'];
    for (const b of bad) expect(() => parseBtcToSats(b)).toThrow(/amount/);
    expect(() => parseBtcToSats('21000001')).toThrow(/21M/);
    expect(parseBtcToSats('21.5')).toBe(2_150_000_000n);
  });

  it('parses plain satoshi integers', () => {
    expect(parseSats('123456')).toBe(123456n);
    expect(parseSats('123,456')).toBe(123456n);
    expect(() => parseSats('1.5')).toThrow();
    expect(() => parseSats('-1')).toThrow();
  });

  it('formats satoshis to BTC strings without locale surprises', () => {
    expect(formatSatsToBtc(0n)).toBe('0');
    expect(formatSatsToBtc(1n)).toBe('0.00000001');
    expect(formatSatsToBtc(100_000n)).toBe('0.001');
    expect(formatSatsToBtc(123_456_789n)).toBe('1.23456789');
    expect(formatSatsToBtc(MAX_SATS)).toBe('21000000');
    expect(() => formatSatsToBtc(-1n)).toThrow();
  });

  it('sumOutputs guards the 21M cap', () => {
    expect(sumOutputs([1n, 2n, 3n])).toBe(6n);
    expect(() => sumOutputs([MAX_SATS, 1n])).toThrow(/cap/);
  });

  it('fee math: ceil(vsize*rate/100) in pure BigInt', () => {
    expect(feeForVsize(141n, 100n)).toBe(141n);
    expect(feeForVsize(141n, 1250n)).toBe(1763n); // 141*12.50=1762.5 -> ceil 1763
    expect(feeForVsize(1n, 1n)).toBe(1n);
  });

  it('fee rates: two decimals, bounds enforced', () => {
    expect(parseFeeRateSatVb('12')).toBe(1200n);
    expect(parseFeeRateSatVb('12.5')).toBe(1250n);
    expect(parseFeeRateSatVb('0.01')).toBe(1n);
    expect(() => parseFeeRateSatVb('0.009')).toThrow();
    expect(() => parseFeeRateSatVb('1001')).toThrow(/1000 sat\/vB/);
    expect(() => parseFeeRateSatVb('-5')).toThrow();
    expect(() => parseFeeRateSatVb('12.')).toThrow();
  });
});
