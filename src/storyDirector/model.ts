import { splitChapterAnalysisSource } from '../chapterEntities';
import { activeChapter, orderedChapters } from '../chapters';
import { sourceContentHash } from '../sourceContentHash';
import { readProjectStoryDraft } from '../storyDraft';
import type { Project, SourceDocument } from '../types';
import {
  storyDecisionLabels, storyFindingLabels, type StoryDecision, type StoryDevelopmentWorkspace, type StoryDiagnosis,
  type StoryRewrite, type StoryEvent, type StoryEvidence, type StoryExtraction, type StoryFinding, type StorySourceRef,
} from './types';

export interface StorySourceBatch {
  source: StorySourceRef;
  chapterName: string;
  sourceStart: number;
  content: string;
}

export interface StoryExtractionPlan {
  sources: StorySourceRef[];
  batches: StorySourceBatch[];
}

export const storyRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const storyText = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
export const storyArray = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const ids = (value: unknown): string[] => [...new Set(storyArray(value).map(storyText).filter(Boolean))];
const time = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : 0;

export const emptyStoryDevelopment = (): StoryDevelopmentWorkspace => ({
  version: 1, chapterIds: [], brief: '', extractions: [], diagnoses: [],
});

export function planStoryExtraction(documents: SourceDocument[], chapterIds: readonly string[]): StoryExtractionPlan {
  const selected = new Set(chapterIds);
  const chapters = orderedChapters({ sourceDocuments: documents }).filter(chapter =>
    selected.has(chapter.id) && chapter.content.trim(),
  );
  const sources = chapters.map(chapter => ({ sourceDocumentId: chapter.id, contentHash: sourceContentHash(chapter.content) }));
  const batches = chapters.flatMap((chapter, index) => splitChapterAnalysisSource(chapter.content)
    .filter(chunk => chunk.content.trim())
    .map(chunk => ({ source: sources[index], chapterName: chapter.name, sourceStart: chunk.sourceStart, content: chunk.content })));
  return { sources, batches };
}

export const storySourcesCurrent = (sources: readonly StorySourceRef[], documents: readonly SourceDocument[]): boolean =>
  sources.length > 0 && sources.every(source => {
    const chapter = documents.find(item => item.id === source.sourceDocumentId && !item.archived);
    return Boolean(chapter && sourceContentHash(chapter.content) === source.contentHash);
  });

/** Resolve only an exact quote unique in the source range actually sent to the model. */
export function locateStoryEvidence(batch: StorySourceBatch, value: unknown): StoryEvidence {
  const quote = storyText(value);
  if (!quote || quote.length > 240) return { quote: '' };
  const start = batch.content.indexOf(quote);
  if (start < 0 || batch.content.indexOf(quote, start + 1) >= 0) return { quote };
  const sourceStart = batch.sourceStart + start;
  return { quote, sourceStart, sourceEnd: sourceStart + quote.length };
}

export function readStoryEvidence(
  extraction: StoryExtraction, event: StoryEvent, documents: readonly SourceDocument[],
): { chapter: SourceDocument; before: string; quote: string; after: string } | undefined {
  const chapter = documents.find(item => item.id === event.sourceDocumentId && !item.archived);
  const source = extraction.sources.find(item => item.sourceDocumentId === event.sourceDocumentId);
  const { quote, sourceStart, sourceEnd } = event.evidence;
  if (!chapter || !source || !quote || sourceStart === undefined || sourceEnd === undefined
    || sourceContentHash(chapter.content) !== source.contentHash || chapter.content.slice(sourceStart, sourceEnd) !== quote) return undefined;
  return {
    chapter, before: chapter.content.slice(Math.max(0, sourceStart - 260), sourceStart), quote,
    after: chapter.content.slice(sourceEnd, sourceEnd + 260),
  };
}

export function updateStoryDecision(
  decision: StoryDecision, patch: Partial<Pick<StoryDecision, 'title' | 'rationale' | 'impact' | 'status'>>,
): StoryDecision {
  const next = { ...decision, ...patch };
  const changed = ['title', 'rationale', 'impact'].some(key => {
    const field = key as 'title' | 'rationale' | 'impact';
    return next[field] !== decision[field];
  });
  return { ...next, status: changed ? 'pending' : next.status };
}

const normalizeEvidence = (raw: unknown): StoryEvidence => {
  const item = storyRecord(raw);
  const quote = storyText(item.quote).slice(0, 240);
  const sourceStart = item.sourceStart;
  const sourceEnd = item.sourceEnd;
  return typeof sourceStart === 'number' && Number.isSafeInteger(sourceStart) && sourceStart >= 0
    && quote && sourceEnd === sourceStart + quote.length ? { quote, sourceStart, sourceEnd } : { quote };
};

const normalizeExtraction = (raw: unknown): StoryExtraction | undefined => {
  const item = storyRecord(raw);
  const id = storyText(item.id);
  const sources = storyArray(item.sources).map(storyRecord).map(source => ({
    sourceDocumentId: storyText(source.sourceDocumentId), contentHash: storyText(source.contentHash),
  })).filter(source => source.sourceDocumentId && source.contentHash);
  const sourceIds = new Set(sources.map(source => source.sourceDocumentId));
  const events = storyArray(item.events).map(storyRecord).map(event => ({
    id: storyText(event.id), sourceDocumentId: storyText(event.sourceDocumentId), title: storyText(event.title),
    detail: storyText(event.detail), ...(event.edited === true ? { edited: true } : {}), evidence: normalizeEvidence(event.evidence),
  })).filter(event => event.id && event.title && sourceIds.has(event.sourceDocumentId));
  return id && sources.length && events.length ? { id, createdAt: time(item.createdAt), sources, events } : undefined;
};

export function normalizeStoryDiagnosis(raw: unknown, source: StoryExtraction): StoryDiagnosis | undefined {
  const item = storyRecord(raw);
  const id = storyText(item.id);
  const events = new Map(source.events.map(event => [event.id, event]));
  const eventIds = (value: unknown) => ids(value).filter(key => events.has(key));
  const findings: StoryFinding[] = storyArray(item.findings).flatMap(rawFinding => {
    const finding = storyRecord(rawFinding);
    const category = storyText(finding.category);
    const id = storyText(finding.id);
    const title = storyText(finding.title);
    if (!id || !title || !Object.prototype.hasOwnProperty.call(storyFindingLabels, category)) return [];
    const references = eventIds(finding.eventIds);
    const anyLocated = references.some(key => events.get(key)?.evidence.sourceStart !== undefined);
    return [{
      id, category: category as StoryFinding['category'], origin: finding.origin === 'source_fact' && anyLocated ? 'source_fact' : 'inference',
      title, detail: storyText(finding.detail), eventIds: references,
    }];
  });
  const decisions: StoryDecision[] = storyArray(item.decisions).flatMap(rawDecision => {
    const decision = storyRecord(rawDecision);
    const action = storyText(decision.action);
    const id = storyText(decision.id);
    const title = storyText(decision.title);
    if (!id || !title || !Object.prototype.hasOwnProperty.call(storyDecisionLabels, action)) return [];
    return [{
      id, action: action as StoryDecision['action'], title, rationale: storyText(decision.rationale),
      impact: storyText(decision.impact), eventIds: eventIds(decision.eventIds),
      status: decision.status === 'accepted' || decision.status === 'rejected' ? decision.status : 'pending',
    }];
  });
  return id && (findings.length || decisions.length) ? {
    id, createdAt: time(item.createdAt), sourceRevisionId: source.id, brief: storyText(item.brief), findings, decisions,
  } : undefined;
}

export function normalizeStoryDevelopment(raw: unknown): StoryDevelopmentWorkspace | undefined {
  const item = storyRecord(raw);
  if (item.version !== 1) return undefined;
  const extractions = storyArray(item.extractions).flatMap(value => normalizeExtraction(value) ?? []);
  const sources = new Map(extractions.map(source => [source.id, source]));
  const diagnoses = storyArray(item.diagnoses).flatMap(value => {
    const source = sources.get(storyText(storyRecord(value).sourceRevisionId));
    return source ? normalizeStoryDiagnosis(value, source) ?? [] : [];
  });
  const rewrites = storyArray(item.rewrites).map(storyRecord).flatMap((row): StoryRewrite[] => {
    const id = storyText(row.id), chapterId = storyText(row.chapterId);
    if (!id || !chapterId || typeof row.before !== 'string' || typeof row.text !== 'string') return [];
    return [{ id, chapterId, createdAt: time(row.createdAt), before: row.before, text: row.text,
      changes: storyArray(row.changes).map(storyText).filter(Boolean), brief: storyText(row.brief),
      instructions: storyText(row.instructions), sourceId: storyText(row.sourceId), diagnosisId: storyText(row.diagnosisId) }];
  });
  return { version: 1, chapterIds: ids(item.chapterIds), brief: storyText(item.brief), extractions, diagnoses,
    ...(rewrites.length ? { rewrites } : {}) };
}


// The editor may be ahead of the saved source. Only the active chapter has a live editor.
export function developmentDocuments(project: Project) {
  const chapter = activeChapter(project);
  const draft = readProjectStoryDraft(project);
  return project.sourceDocuments.map(doc => doc.id === chapter?.id
    ? { ...doc, name: draft.storyName || doc.name, content: draft.storyInput } : doc);
}

export function chapterExtraction(workspace: StoryDevelopmentWorkspace | undefined, chapterId: string) {
  return workspace?.extractions.slice().reverse().find(source =>
    source.sources.some(ref => ref.sourceDocumentId === chapterId));
}

export function chapterChanges(chapterId: string, source?: StoryExtraction, diagnosis?: StoryDiagnosis) {
  if (!source?.sources.some(ref => ref.sourceDocumentId === chapterId)) return [];
  const events = source.events.filter(event => event.sourceDocumentId === chapterId);
  const edits = events.filter(event => event.edited).map(event => ({
    id: 'edit-' + event.id, action: '修订事件', title: event.title, rationale: event.detail,
    impact: '', anchors: [event.evidence.quote].filter(Boolean),
  }));
  const decisions = diagnosis?.sourceRevisionId === source.id ? diagnosis.decisions : [];
  const accepted = decisions.flatMap(decision => {
    if (decision.status !== 'accepted' || decision.action === 'unresolved') return [];
    const linked = events.filter(event => decision.eventIds.includes(event.id));
    if (decision.eventIds.length && !linked.length) return [];
    return [{ id: decision.id, action: storyDecisionLabels[decision.action], title: decision.title,
      rationale: decision.rationale, impact: decision.impact, anchors: linked.map(event => event.title) }];
  });
  return [...edits, ...accepted];
}


export function currentChapterAdaptation(project: Project) {
  const workspace = project.storyDevelopment;
  const chapterId = activeChapter(project)?.id;
  if (!workspace || !chapterId) return undefined;
  const source = chapterExtraction(workspace, chapterId);
  if (!source || !storySourcesCurrent(source.sources, developmentDocuments(project))) return undefined;
  const diagnosis = workspace.diagnoses.slice().reverse().find(item => item.sourceRevisionId === source.id);
  const changes = chapterChanges(chapterId, source, diagnosis);
  return changes.length ? { brief: workspace.brief, changes } : undefined;
}
