import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceContentHash } from '../src/sourceContentHash';
import {
  emptyStoryDevelopment, locateStoryEvidence, planStoryExtraction, storySourcesCurrent, updateStoryDecision,
} from '../src/storyDirector/model';
import { requestStoryExtraction, requestStoryDiagnosis, requestStoryDiscussion } from '../src/storyDirector/requests';
import { createInitialState, normalizeState, serializeStateForStorage } from '../src/storage';
import type { SourceDocument, TextApiConfig } from '../src/types';

const chapter = (id: string, content: string, order: number): SourceDocument => ({
  id, name: id, content, order, createdAt: 1, updatedAt: 1,
});
const first = chapter('门外', '林岚把信交给韩竹。🙂\n门关上了。\n门关上了。', 1);
const second = chapter('拆信', '韩竹拆开信，才知道林岚一直在找他。', 2);
const config: TextApiConfig = {
  enabled: true, provider: 'local_antigravity', model: '', apiKey: '', baseUrl: '', temperature: 0, maxTokens: 4096, vision: false,
};

test('story extraction follows chapter order, verifies quotes and detects changed sources', () => {
  const plan = planStoryExtraction([second, first], [second.id, first.id]);
  assert.deepEqual(plan.sources.map(source => source.sourceDocumentId), [first.id, second.id]);
  assert.equal(plan.sources[0].contentHash, sourceContentHash(first.content));
  const proof = locateStoryEvidence(plan.batches[0], '门关上了。');
  assert.equal(proof.sourceStart, undefined);
  const located = locateStoryEvidence(plan.batches[0], '林岚把信交给韩竹。');
  assert.equal(first.content.slice(located.sourceStart, located.sourceEnd), located.quote);
  assert.equal(storySourcesCurrent(plan.sources, [first, second]), true);
  assert.equal(storySourcesCurrent(plan.sources, [{ ...first, content: first.content + '后来。' }, second]), false);
  assert.equal(storySourcesCurrent(plan.sources, [{ ...first, archived: true }, second]), false);
});

test('two chapters reach diagnosis and focused discussion through the existing text bridge', async (t) => {
  const plan = planStoryExtraction([first, second], [first.id, second.id]);
  const original = globalThis.window;
  t.after(() => Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: original }));
  const calls: Array<{ system: string; prompt: string }> = [];
  const replies = [
    { events: [{ title: '交信', detail: '林岚把信交给韩竹', quote: '林岚把信交给韩竹。' }] },
    { events: [{ title: '真相', detail: '韩竹读信后得知林岚的目标', quote: second.content }] },
    {
      findings: [{ category: 'knowledge', origin: 'source_fact', title: '韩竹此时才知情', detail: '读信后才知道', eventIds: ['event-2'] }],
      decisions: [{ action: 'new_proposal', title: '增加送信起因', rationale: '补上林岚的决定', impact: '松开因果断点', eventIds: ['event-1'] }],
    },
    '起因可以由林岚独自写信来交代。',
  ];
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: { lianhuaDesktop: {
    requestLocalAntigravity: async (request: { system: string; prompt: string }) => {
      const reply = replies[calls.length];
      assert.ok(reply, 'no hidden model request');
      calls.push(request);
      return { kind: 'text', text: typeof reply === 'string' ? reply : JSON.stringify(reply) };
    },
  } } });
  const controller = new AbortController();
  const progress: number[] = [];
  const extraction = await requestStoryExtraction(config, plan, controller.signal, done => progress.push(done));
  assert.deepEqual(progress, [1, 2]);
  assert.equal(extraction.events[0].evidence.sourceStart, 0);
  assert.equal(extraction.events[1].sourceDocumentId, second.id);
  const diagnosis = await requestStoryDiagnosis(config, extraction, '延后揭示', controller.signal);
  assert.equal(diagnosis.sourceRevisionId, extraction.id);
  const decision = diagnosis.decisions[0];
  assert.equal(decision.status, 'pending');
  const accepted = updateStoryDecision(decision, { status: 'accepted' });
  assert.equal(accepted.action, 'new_proposal');
  assert.equal(accepted.status, 'accepted');
  assert.equal(updateStoryDecision(accepted, { title: '新起因' }).status, 'pending');
  const answer = await requestStoryDiscussion(config, extraction, diagnosis, decision.id, [], '为什么新增？', controller.signal);
  assert.match(answer, /林岚/u);
  assert.equal(calls.length, 4);
  assert.match(calls[0].prompt, /林岚把信交给韩竹/u);
  assert.match(calls[2].prompt, /延后揭示/u);
  assert.match(calls[3].prompt, /为什么新增/u);
  assert.doesNotMatch(calls.map(call => call.system).join('\n'), /\[NSFW前置检测\]/u);

  const state = createInitialState();
  const project = { ...state.project, sourceDocuments: [first, second], storyDevelopment: {
    ...emptyStoryDevelopment(), chapterIds: [first.id, second.id], extractions: [extraction],
    diagnoses: [{ ...diagnosis, decisions: [accepted] }],
  } };
  const reloaded = normalizeState(serializeStateForStorage({
    ...state, project, projects: [project],
  }).serializedState);
  assert.equal(reloaded.project.storyDevelopment?.extractions[0].events[0].evidence.quote, '林岚把信交给韩竹。');
  assert.equal(reloaded.project.storyDevelopment?.diagnoses[0].decisions[0].status, 'accepted');
  assert.equal(reloaded.project.sourceDocuments[0].content, first.content);
  await assert.rejects(requestStoryExtraction(config, plan, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(calls.length, 4);
});

test('chapter changes include manual edits and confirmed decisions only for the selected chapter', async () => {
  const { chapterChanges, currentChapterAdaptation } = await import('../src/storyDirector/model');
  const { withProjectStoryDraft } = await import('../src/storyDraft');
  const state = createInitialState();
  const source = { id: 'rev', createdAt: 1, sources: planStoryExtraction([first, second], [first.id, second.id]).sources,
    events: [first, second].map((doc, i) => ({ id: String(i), sourceDocumentId: doc.id, edited: true, title: doc.name,
      detail: '手工调整' + i, evidence: { quote: '' } })) };
  const accepted = { id: 'a', action: 'reorder', title: '调整交信时机', rationale: '保留悬念', impact: '', eventIds: ['0'], status: 'accepted' } as const;
  const diagnosis: import('../src/storyDirector/types').StoryDiagnosis = {
    id: 'd', sourceRevisionId: 'rev', brief: '', createdAt: 2, findings: [],
    decisions: [{ ...accepted, eventIds: ['0'] }, { ...accepted, id: 'b', eventIds: ['1'] },
      { ...accepted, id: 'c', eventIds: [], status: 'pending' }, { ...accepted, id: 'd', eventIds: [], status: 'rejected' },
      { ...accepted, id: 'e', eventIds: [], action: 'unresolved' }],
  };
  const project = { ...state.project, sourceDocuments: [first, second], activeChapterId: first.id, chapterWorkspaces: {}, storyDraft: undefined,
    storyDevelopment: { ...emptyStoryDevelopment(), brief: '保留结尾', extractions: [source], diagnoses: [diagnosis] } };
  assert.deepEqual(currentChapterAdaptation(project)?.changes.map(x => x.id), ['edit-0', 'a']);
  assert.deepEqual(chapterChanges(second.id, source, diagnosis).map(x => x.id), ['edit-1', 'b']);
  assert.deepEqual(chapterChanges('unknown', source, diagnosis), []);
  assert.equal(currentChapterAdaptation(withProjectStoryDraft(project, { storyName: '门外', storyInput: '另一个开头' })), undefined);
});
