/** The legacy director-settings tuple has 27 fields. Keep its disabled form
 * byte-for-byte unchanged; an opt-in is a versioned trailing field, never a
 * replacement for the director style or an inferred property of a preset. */
export const SUPER_DIRECTOR_OVERLAY_MARKER = 'super-director-overlay-v1';
const CONFIRMED_OVERLAY_INDEX = 27;
export type DirectorOverlayFormat = 'h3' | 'seedance' | 'wan3' | 'happywan';

export function superDirectorOverlaySuffix(format: DirectorOverlayFormat, enabled: boolean): readonly string[] {
  return format === 'h3' && enabled === true ? [SUPER_DIRECTOR_OVERLAY_MARKER] : [];
}

export function readSuperDirectorOverlayTuple(value: unknown): boolean {
  return Array.isArray(value) && value[CONFIRMED_OVERLAY_INDEX] === SUPER_DIRECTOR_OVERLAY_MARKER;
}

export function readSuperDirectorOverlayFingerprint(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try { return readSuperDirectorOverlayTuple(JSON.parse(value)); } catch { return false; }
}

/** A chapter's explicit editor choice wins only for the draft controls. An
 * absent legacy control can restore a known confirmed choice; missing/malformed
 * values never enable the feature on their own. */
export function restoreSuperDirectorOverlayDraft(saved: unknown, confirmed: boolean): boolean {
  return typeof saved === 'boolean' ? saved : confirmed === true;
}

type PlanningScope = { kind: 'single'; enabled: boolean }
  | { kind: 'master' | 'segment'; fingerprint: unknown }
  | { kind: 'inactive' };

/** A full-film or segment request reads only the request's frozen confirmation,
 * never a checkbox changed after approval. The existing host bypasses new
 * planning for a confirmed master slice before using this result. */
export function superDirectorOverlayForPlanning(format: DirectorOverlayFormat, scope: PlanningScope): boolean {
  if (format !== 'h3') return false;
  if (scope.kind === 'single') return scope.enabled === true;
  if (scope.kind === 'master' || scope.kind === 'segment') return readSuperDirectorOverlayFingerprint(scope.fingerprint);
  return false;
}
