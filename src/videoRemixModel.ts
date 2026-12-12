import { storyRecord, storyText, storyArray } from './storyDirector/model';
export interface RemixShot { from?: number; seconds: number; action: string; camera: string; sound: string; added: boolean }
export interface RemixPlan {
  videoId: string;
  cast: { source: string; imageId: string; identity?:string; use?:string }[];
  brief: string;
  shots: RemixShot[];
  music: string;
}
export const newPlan = (videoId: string, duration = 5): RemixPlan => ({
  videoId, cast: [{ source: '主角', imageId: '' }], brief: '', music: '',
  shots: [{ from: 0, seconds: Number(duration.toFixed(2)) || 5, action: '', camera: '', sound: '', added: false }],
});

export function readShots(input: unknown): RemixShot[] {
  return storyArray(input).map(storyRecord).map(s => ({
    from: typeof s.from === "number" && s.from >= 0 ? s.from : undefined,
    seconds: Number.isFinite(s.seconds) && Number(s.seconds) > 0 ? Number(s.seconds) : 5,
    action: storyText(s.action), camera: storyText(s.camera), sound: storyText(s.sound), added: s.added === true,
  }));
}
export function readPlans(input: unknown): RemixPlan[] {
  return storyArray(input).map(storyRecord).filter(p => storyText(p.videoId)).map(p => ({
    videoId: storyText(p.videoId), brief: storyText(p.brief), music: storyText(p.music),
    cast: storyArray(p.cast).map(storyRecord).map(c => ({source: storyText(c.source), imageId: storyText(c.imageId), ...(storyText(c.identity)?{identity:storyText(c.identity)}:{}), ...(storyText(c.use)?{use:storyText(c.use)}:{})})),
    shots: readShots(p.shots),
  }));
}
