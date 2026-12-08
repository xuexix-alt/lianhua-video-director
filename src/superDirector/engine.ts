import { CORE_RULES, TECHNIQUES } from './knowledge';
import type { DirectorContext, DirectorIntent, DirectorModule, DirectorSettings } from './types';

const DEPTH_LIMIT = { fast: 4, director: 9, production: 18 } as const;
const DEFAULT_BUDGET = 1200;
const priorities: Readonly<Record<DirectorIntent['task'], readonly DirectorModule[]>> = {
  shot: ['narrative','camera','aesthetics','blocking','continuity','performance','editing','sound'],
  storyboard: ['narrative','blocking','performance','editing','camera','continuity','aesthetics','sound'],
  longtake: ['blocking','camera','continuity','narrative','editing','aesthetics','performance','sound'],
  transition: ['continuity','blocking','editing','camera','aesthetics','narrative','sound'],
  mv: ['editing','sound','aesthetics','narrative','camera','continuity','performance','blocking'],
  repair: ['continuity','blocking','camera','performance'],
};

/** Planning-only context. No I/O, mutations, generated facts, calls or runtime gates. */
export function buildDirectorContext(settings: DirectorSettings, intent: DirectorIntent): DirectorContext {
  if (!settings.enabled) return {version:1,ruleText:'',techniqueIds:[]};
  const supplied = settings.optionalCharacterBudget;
  const budget = typeof supplied === 'number' && Number.isFinite(supplied)
    ? Math.max(0,Math.min(4000,Math.floor(supplied))) : DEFAULT_BUDGET;
  const order = priorities[intent.task];
  const candidates = TECHNIQUES.filter(t =>
    t.tasks.includes(intent.task) && order.includes(t.module) &&
    !(intent.hasPeople === false && t.module === 'performance') &&
    !(intent.hasMusic === false && t.id === 'music-anchor')
  );
  const priorityIds = [
    ...(intent.task === 'repair' ? ['single-variable'] : []),
    ...(intent.singleTake ? ['world-axis','occlusion-path','motion-geometry'] : []),
    ...(intent.hasReferences ? ['asset-lock'] : []),
    ...(intent.hasMusic ? ['music-anchor'] : []),
  ];
  const rank = (id:string) => {const i=priorityIds.indexOf(id); return i < 0 ? priorityIds.length : i;};
  // One useful technique per module first, then fill remaining capacity.
  const sorted = [...candidates].sort((a,b) => rank(a.id)-rank(b.id) || order.indexOf(a.module)-order.indexOf(b.module));
  const seen = new Set<DirectorModule>();
  const first = sorted.filter(t => !seen.has(t.module) && Boolean(seen.add(t.module)));
  const remaining = sorted.filter(t => !first.includes(t));
  const selected: typeof candidates = [];
  let used = 0;
  const max = DEPTH_LIMIT[settings.depth ?? 'director'];
  for (const t of [...first,...remaining]) {
    if (selected.length >= max) break;
    const length = t.rule.length + 1;
    if (used + length > budget) continue;
    selected.push(t);
    used += length;
  }
  return {version:1,ruleText:[...CORE_RULES,...selected.map(t=>t.rule)].join('\n'),techniqueIds:selected.map(t=>t.id)};
}
