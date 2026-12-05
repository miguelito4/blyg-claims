// A track record's rules, in one place: which version of a claim counts, where
// a claim stands, and who decides it. Pure; shared by the scan, the `score`
// command, the track-record page and the Studio extension. FORMAT.md states
// the same rules for anyone writing their own reader.

import { resolvesBy } from './check.ts';
import { parseContent } from './parse.ts';
import { shapeOf } from './shapes.ts';
import type { ClaimBlock, ResolutionBlock } from './types.ts';

export type Status = 'open' | 'due' | 'resolved' | 'void' | 'record' | 'withdrawn';
export type DecidedBy = 'automatic' | 'record' | 'judgment' | 'author';

/** The members whose change makes a version a different forecast. Prose, links and other members don't. */
export const CLAIM_KEYS = ['claim', 'shape', 'probability', 'pick', 'outcomes', 'size', 'range', 'confidence', 'resolves_by', 'check', 'voids_if'] as const;

export const sameClaim = (a: ClaimBlock, b: ClaimBlock): boolean =>
  CLAIM_KEYS.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

export interface PinnedVersion {
  version: number;
  at: string;
  content_md: string;
  /** sha256 of content_md matches the pin's content_hash. */
  hashOk: boolean;
}

export interface Counted {
  claim: ClaimBlock;
  version: number;
  at: string;
  hashOk: boolean;
}

/** The claim that counts: the one in the earliest pinned version that carries a claim block. */
export function claimThatCounts(pins: PinnedVersion[]): Counted | null {
  for (const pin of [...pins].sort((a, b) => a.version - b.version)) {
    const claim = parseContent(pin.content_md).claims[0]?.value;
    if (claim) return { claim, version: pin.version, at: pin.at, hashOk: pin.hashOk };
  }
  return null;
}

/** Where a claim stands on `today` (YYYY-MM-DD). A claim is due on its resolves_by date. */
export function statusOf(claim: ClaimBlock, resolution: ResolutionBlock | null, withdrawn: boolean, today: string): Status {
  if (withdrawn) return 'withdrawn';
  if (resolution) return resolution.outcome === 'void' ? 'void' : 'resolved';
  if (shapeOf(claim as Record<string, unknown>) === 'record') return 'record';
  return String(claim.resolves_by) <= today ? 'due' : 'open';
}

/** No check, or a judgment by the author alone, is the author deciding. */
export function decidedBy(claim: ClaimBlock): DecidedBy {
  const check = claim.check;
  if (!check || (check.oracle === 'judgment' && check.by === 'author')) return 'author';
  return resolvesBy(check);
}
