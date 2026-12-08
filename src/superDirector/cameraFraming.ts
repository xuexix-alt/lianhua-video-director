export const DIRECTOR_FRAMING = {
  EWS: { zh: '大远景', en: 'extreme wide shot' },
  WS: { zh: '远景', en: 'wide shot' },
  FS: { zh: '全景', en: 'full shot' },
  MFS: { zh: '中全景', en: 'medium full shot' },
  COWBOY: { zh: '七分景', en: 'mid-thigh shot' },
  MS: { zh: '中景', en: 'medium shot' },
  MCU: { zh: '中近景', en: 'medium close-up' },
  CU: { zh: '特写', en: 'close-up' },
  ECU: { zh: '大特写', en: 'extreme close-up' },
} as const;

export type DirectorFraming = keyof typeof DIRECTOR_FRAMING;
type FramingLanguage = keyof typeof DIRECTOR_FRAMING.CU;
type FramedShot = { index: number; directorFraming?: DirectorFraming };

export const isDirectorFraming = (value: unknown): value is DirectorFraming =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(DIRECTOR_FRAMING, value);

export const DIRECTOR_FRAMING_RULE = 'directorFramingByShot记录用户明确指定的逐镜景别。保留精确景别，不把 close-up（特写）换成 medium close-up（中近景）或近景。景别独立于推拉摇移的运动、幅度和速度。只用自然语言表达，不复制字段名、摄影代号或内部规则。';

export const directorFramingByShot = (shots: readonly FramedShot[]) => shots.flatMap(({ index, directorFraming }) =>
  isDirectorFraming(directorFraming) ? [{ shotIndex: index, ...DIRECTOR_FRAMING[directorFraming] }] : []);

// Replace a conflicting framing term within this shot's visual prose, leaving
// quoted speech, signs, and explicitly described previous-shot sizes alone.
const framingPattern = /<d(?:\s[^>]*)?>[\s\S]*?<\/d>|“[^”]*”|"[^"\r\n]*"|「[^」]*」|(?<size>超大特写|极近特写|大特写|极远景|大远景|中全景|中近景|近特写|近景|远景|全景|七分景|中景|特写|\b(?:extreme wide shot|medium full shot|medium close[- ]up|extreme close[- ]up|full shot|wide shot|cowboy shot|mid[- ]thigh shot|medium shot|close[- ]up)(?: shot)?\b)/giu;

function replaceFraming(text: string, label: string): { text: string; found: boolean } {
  let found = false;
  const replaced = text.replace(framingPattern, (match: string, size: string | undefined, offset: number) => {
    if (!size || /(?:上一镜|前一镜|previous shot(?:'s)?)(?:的|[ \t]+)?$/iu.test(text.slice(Math.max(0, offset - 32), offset))
      || size === '中景' && /^[ \t]*[-－—：:]/u.test(text.slice(offset + size.length))) return match;
    found = true;
    return /^[A-Z]/u.test(size) && /^[a-z]/u.test(label) ? label[0].toUpperCase() + label.slice(1) : label;
  });
  return { text: replaced, found };
}

export function applyDirectorCameraFraming(camera: string, framing: DirectorFraming): string {
  if (!isDirectorFraming(framing)) return camera;
  const label = DIRECTOR_FRAMING[framing].zh;
  const result = replaceFraming(camera, label);
  return result.found ? result.text : [label, camera].filter(Boolean).join('，');
}

export function applyH3DirectorFraming(prompt: string, shots: readonly FramedShot[], language: FramingLanguage): string {
  const byIndex = new Map(shots.flatMap(({ index, directorFraming }) =>
    isDirectorFraming(directorFraming) ? [[index, DIRECTOR_FRAMING[directorFraming][language]] as const] : []));
  if (!byIndex.size) return prompt;
  const header = /^(?:integrated_multimodal_description|detailed_description)[ \t]*[:：][ \t]*/mu.exec(prompt);
  const start = header ? header.index + header[0].length : 0;
  const bodyAndTail = prompt.slice(start);
  const tokens = [...bodyAndTail.matchAll(/<d(?:\s[^>]*)?>[\s\S]*?<\/d>|^[ \t]*\[Shot (\d+)\](?:[ \t]+At[ \t]+\d{2}:\d{2}\.\d{3})?|^(overall_soundscape|non_diegetic_music)[ \t]*[:：]/gimu)];
  const end = tokens.find(token => token[2])?.index ?? bodyAndTail.length;
  const body = bodyAndTail.slice(0, end);
  const markers = tokens.filter(token => token[1] && token.index < end);
  if (!markers.length) return prompt;
  return prompt.slice(0, start) + body.slice(0, markers[0].index)
    + markers.map((marker, n) => {
      const label = byIndex.get(Number(marker[1]));
      const contents = body.slice(marker.index! + marker[0].length, markers[n + 1]?.index ?? body.length);
      if (!label) return marker[0] + contents;
      const result = replaceFraming(contents, label);
      return marker[0] + (result.found ? result.text
        : '\n' + (language === 'en' ? 'The framing is a ' + label + '.' : '画面采用' + label + '。') + '\n' + contents.trimStart());
    }).join('') + bodyAndTail.slice(end);
}
