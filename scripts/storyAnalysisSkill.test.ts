import assert from 'node:assert/strict';
import test from 'node:test';
import { LIANHUA_NSFW_CREATIVE_GUIDANCE, LIANHUA_NSFW_FIXED_PREFIX } from '../src/nsfwPromptRules';
import { requestStoryAnalysis } from '../src/services/llm';
import { createInitialState, normalizeState, serializeStateForStorage } from '../src/storage';
import type { TextApiConfig } from '../src/types';

test('story analysis defaults to ordinary mode and persists opt-in per project', () => {
  const initial = createInitialState();
  assert.notEqual(normalizeState(initial).project.storyAnalysisNsfwEnabled, true);
  const enabled = { ...initial.project, storyAnalysisNsfwEnabled: true };
  const legacy = { ...initial.project, id: 'legacy-ordinary-project' };
  const reloaded = normalizeState(serializeStateForStorage({
    ...initial, project: enabled, projects: [enabled, legacy],
  }).serializedState);
  assert.equal(reloaded.project.storyAnalysisNsfwEnabled, true);
  const ordinary = reloaded.projects.find((project) => project.id === legacy.id);
  assert.ok(ordinary);
  assert.notEqual(ordinary.storyAnalysisNsfwEnabled, true);
});

test('the same scene analysis workflow gates NSFW rules and dossiers behind explicit opt-in', async (t) => {
  const savedWindow = globalThis.window;
  t.after(() => Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: savedWindow }));
  const config: TextApiConfig = { enabled: true, provider: 'local_antigravity',
    baseUrl: '', apiKey: '', model: '', temperature: 0, maxTokens: 4096, vision: false };
  const source = '阿莲在卧室脱去全部衣物，左肩有一枚银色胎记，剧情明确进入亲密行为。';

  for (const nsfwEnabled of [undefined, false, true]) {
    let calls = 0;
    Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: {
      lianhuaDesktop: {
        requestLocalAntigravity: async (request: { kind: string; system: string; prompt: string }) => {
          const { system, prompt } = request;
          calls += 1;
          assert.equal(request.kind, 'text');
          assert.ok(prompt.includes(source), 'the switch leaves story source data intact');
          assert.equal(system.includes(LIANHUA_NSFW_FIXED_PREFIX), nsfwEnabled === true);
          assert.equal(system.includes(LIANHUA_NSFW_CREATIVE_GUIDANCE), nsfwEnabled === true);
          assert.equal(system.includes('"nsfwProfile"'), nsfwEnabled === true);
          assert.match(system, /原文证据.*铺垫/u);
          assert.match(system, /每场戏.*局面变化/u);
          assert.match(system, /上一场的结尾状态.*下一场/u);
          return { kind: 'text', text: JSON.stringify({
            characters: [{ name: '阿莲', nsfwProfile: { fullBody: '左肩有一枚银色胎记' } }],
            locations: [], props: [], scenes: [{ title: '原文场景', content: source, characters: ['阿莲'] }],
          }) };
        },
      },
    } });
    const result = await requestStoryAnalysis(config, source, undefined, { nsfwEnabled });
    const person = result.characters?.[0];
    assert.ok(person && typeof person === 'object');
    assert.equal(Boolean(person.nsfwProfile), nsfwEnabled === true);
    assert.equal(result.scenes[0].content, source);
    assert.equal(calls, 1);
  }
});
