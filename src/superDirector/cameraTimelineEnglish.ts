import { compileCameraEnglish, type ExplicitCameraMotion } from './cameraEnglish';

/** A request-local draft derived only from an explicit, completely parsed DSL.
 * The original instruction remains authoritative; no H3 fields or cut times are invented. */
export interface CameraTimelineInput {
  complete: boolean;
  diagnostics: readonly { level: 'error' | 'warning' | 'info' }[];
  shots: readonly { label: string; continuous: boolean; phases: readonly {
    start?: number; end?: number; commands: readonly ExplicitCameraMotion[];
  }[] }[];
}
export interface CameraTimelineEnglishDraft {
  source: 'explicit-camera-dsl';
  shots: Array<{ label: string; continuous: boolean; shotFraming?: string; phases: Array<{
    startSec?: number; endSec?: number; text: string;
  }> }>;
}
const frames = new Map([
  ['EWS','extreme wide shot'], ['WS','wide shot'], ['FS','full shot'],
  ['MFS','medium full shot'], ['COWBOY','mid-thigh shot'], ['MS','medium shot'],
  ['MCU','medium close-up'], ['CU','close-up'], ['ECU','extreme close-up'],
]);
function framing(commands: readonly ExplicitCameraMotion[]): string | undefined {
  if (commands.length !== 1 || Object.keys(commands[0].args).length) return;
  const frame = frames.get(commands[0].id);
  return frame ? 'The framing is a '+frame+'.' : undefined;
}
function phaseEnglish(commands: readonly ExplicitCameraMotion[], names: Readonly<Record<string,string>>): string | undefined {
  const sizes = commands.filter(c => frames.has(c.id));
  const motions = commands.filter(c => !frames.has(c.id));
  const frame = framing(sizes);
  // Do not flatten simultaneous complex motion into an invented sequence.
  if (sizes.length && !frame || motions.length > 1) return;
  // A standalone fixed-size framing and an independently specified framing range
  // can have different scopes. Leave this combination to the existing planner.
  if (frame && motions.some(c => c.args.size_range)) return;
  const compiled = compileCameraEnglish(motions, names);
  if (compiled.unsupported.length) return;
  return [frame, compiled.text].filter(Boolean).join(' ') || undefined;
}
/** All-or-nothing optional guidance, not a runtime generation gate. Times retain
 * their authored coordinates; the host determines shot-local/global interpretation. */
export function compileCameraTimelineEnglish(input: CameraTimelineInput, names: Readonly<Record<string,string>> = {}): CameraTimelineEnglishDraft | undefined {
  if (!input.complete || input.diagnostics.some(d => d.level !== 'info') || !input.shots.length || input.shots.length > 16) return;
  const result: CameraTimelineEnglishDraft = { source:'explicit-camera-dsl', shots:[] };
  for (const shot of input.shots) {
    if (!/^S\d+$/.test(shot.label) || !shot.phases.length || shot.phases.length > 32) return;
    const timed = shot.phases.some(p => p.start !== undefined || p.end !== undefined);
    let phases = [...shot.phases];
    let shotFraming: string | undefined;
    if (timed && phases[0].start === undefined && phases[0].end === undefined) {
      const leading = phases.shift()!;
      if (leading.commands.length) {
        shotFraming = framing(leading.commands);
        if (!shotFraming) return;
      }
    }
    if (!phases.length) return;
    let lastEnd: number | undefined;
    const compiled: CameraTimelineEnglishDraft['shots'][number]['phases'] = [];
    for (const phase of phases) {
      if (timed) {
        if (phase.start === undefined || phase.end === undefined || !Number.isFinite(phase.start) || !Number.isFinite(phase.end) || phase.start < 0 || phase.end <= phase.start || lastEnd !== undefined && phase.start < lastEnd) return;
        lastEnd = phase.end;
      }
      const text = phaseEnglish(phase.commands, names);
      if (!text) return;
      compiled.push({ ...(timed ? { startSec:phase.start, endSec:phase.end } : {}), text });
    }
    result.shots.push({ label:shot.label, continuous:shot.continuous, ...(shotFraming ? { shotFraming } : {}), phases:compiled });
  }
  // Omit only the optional derived data when large; never truncate original intent.
  return JSON.stringify(result).length <= 8000 ? result : undefined;
}
