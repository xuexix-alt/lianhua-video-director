import data from './data/cameraEvidence.json';

export type H3Mode = 'T2VA' | 'I2VA' | 'FL2VA' | 'L2VA' | 'REF2VA';
export type CameraCommand = (typeof data.commands)[number];
export type EvidenceRow = (typeof data.rows)[number];
export const cameraSource = data.source;
export const cameraCommands: readonly CameraCommand[] = data.commands;
export const h3EvidenceRows: readonly EvidenceRow[] = data.rows;
export const h3GenerationProfiles = data.profiles;

/** Exact canonical ID lookup; not a DSL parser and not a natural-language guesser. */
export function getCameraCommand(id: string): CameraCommand | undefined {
  const key = id.trim().replace(/^\//, '').toUpperCase();
  return cameraCommands.find(command => command.id === key);
}

export interface EvidenceQuery {
  mode?: H3Mode;
  profile?: string;
  input?: string;
  dsl: string;
  /** The actual executed prompt identity, not a hash guessed from camera words. */
  promptSha?: string;
  /** Explicit attestation of the same fixture/assets, generation and validation configuration. */
  fixtureMatched?: boolean;
  coreSnapshot?: string;
  wrapperSnapshot?: string;
}

export interface EvidenceResult {
  status: 'EXACT_REPRODUCTION' | 'RELATED_ONLY' | 'UNVERIFIED';
  /** Reported upstream records, not an estimated probability for this user. */
  rows: readonly EvidenceRow[];
}

/** Do not normalize DSL beyond outer whitespace; speed, framing and command order matter.
 * Historical rows or unknown fixture/profile/prompt cannot confer a grade on a new shot.
 * A new creative scene normally remains RELATED_ONLY, even when the camera motion matches. */
export function queryCameraEvidence(query: EvidenceQuery): EvidenceResult {
  const dsl = query.dsl.trim();
  if (!dsl) return {status:'UNVERIFIED',rows:[]};
  const related = h3EvidenceRows.filter(row => row.dsl === dsl
    && (!query.mode || row.mode === query.mode)
    && (!query.profile || row.profile === query.profile)
    && (!query.input || row.input === query.input));
  const exact = related.filter(row => query.fixtureMatched === true
    && !!query.mode && !!query.profile && !!query.input && !!query.promptSha
    && !!query.coreSnapshot && !!query.wrapperSnapshot
    && row.promptSha === query.promptSha && row.coreSnapshot === query.coreSnapshot
    && row.wrapperSnapshot === query.wrapperSnapshot
    && row.compatibility === 'CURRENT_CORE_EXACT_MATCH');
  if (exact.length) return {status:'EXACT_REPRODUCTION',rows:exact};
  return {status: related.length ? 'RELATED_ONLY' : 'UNVERIFIED',rows:related};
}

export { cameraPlanningRules } from './cameraPlanning';
