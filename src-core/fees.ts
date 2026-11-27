/**
 * Fee policy and estimation.
 *
 * The wallet merges fee hints from every source it can see, then enforces
 * sanity bounds before any fee lands in a transaction:
 *   floor   = 1 sat/vB (relay dust) unless the user types a bigger custom fee
 *   ceiling = 1000 sat/vB — above that the UI demands an explicit typed number
 *             and a confirm checkbox (the "fee accident" guard)
 *
 * Estimates are numeric sat/vB (v1: no fractional rates in the UI presets).
 * Custom input accepts up to 2 decimals and is stored *100 (BigInt).
 */
export interface FeeEstimates {
  /** sat/vB targets from the connected node source. May be missing. */
  economy?: number;
  hour?: number;
  halfHour?: number;
  fastest?: number;
  /** Where these came from, shown in the UI. */
  source: string;
  /** Time the estimate was fetched. */
  fetchedAt: number;
}

export const FEE_FLOOR_SAT_VB = 1;
export const FEE_CEILING_SAT_VB = 1000;
export const FEE_MAX_INPUT_SAT_VB = 100; // custom input without confirm
export const FEE_HURRY_SAT_VB = 10; // "confirmed soon" fallback when blind

export function sanitizeEstimates(raw: Partial<FeeEstimates>): FeeEstimates {
  const clamp = (v: number | undefined): number | undefined => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return undefined;
    return Math.min(Math.max(Math.round(v), FEE_FLOOR_SAT_VB), FEE_CEILING_SAT_VB);
  };
  const out: FeeEstimates = {
    economy: clamp(raw.economy),
    hour: clamp(raw.hour),
    halfHour: clamp(raw.halfHour),
    fastest: clamp(raw.fastest),
    source: raw.source ?? 'unknown',
    fetchedAt: raw.fetchedAt ?? Date.now(),
  };
  return out;
}

export type FeeChoice =
  | { kind: 'preset'; level: 'economy' | 'hour' | 'halfHour' | 'fastest' }
  | { kind: 'custom'; rateHundredths: bigint; acknowledged: boolean };

/** Resolve a choice to the actual rate used (sat/vB*100). */
export function resolveFeeRate(choice: FeeChoice, estimates: FeeEstimates): bigint {
  if (choice.kind === 'custom') {
    if (choice.rateHundredths < 1n) throw new Error('fee: below 0.01 sat/vB');
    if (choice.rateHundredths > BigInt(FEE_CEILING_SAT_VB) * 100n && !choice.acknowledged) {
      throw new Error('fee: above 1000 sat/vB requires acknowledgement');
    }
    return choice.rateHundredths;
  }
  const v = estimates[choice.level];
  if (v === undefined) {
    // Node gave us nothing useful: fall back to a safe default rather than
    // blocking the user; the UI shows "estimated blindly".
    return BigInt(FEE_HURRY_SAT_VB * 100);
  }
  return BigInt(Math.max(1, Math.round(v)) * 100);
}

/** mempool.space /api/v1/fees/recommended-shaped response -> estimates. */
export function estimatesFromMempoolSpace(json: unknown, source = 'mempool.space'): FeeEstimates {
  const j = json as Record<string, number>;
  return sanitizeEstimates({
    economy: j?.economyFee,
    hour: j?.hourFee,
    halfHour: j?.halfHourFee,
    fastest: j?.fastestFee,
    source,
    fetchedAt: Date.now(),
  });
}
