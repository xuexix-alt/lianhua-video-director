import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { createInitialState, normalizeState, serializeStateForStorage } from '../src/storage';
import { applyAiAuthoredOfficialH3Prompt, hasCurrentOfficialH3EnglishPrompt } from '../src/officialPrompt';
import { createStoryboardRevision } from '../src/storyboardVersions';
import { generateSingleSegmentPrompt } from '../src/singleSegmentPrompt';
import { translateVideoPromptToEnglish } from '../src/promptTranslation';
import { applyH3DirectorFraming } from '../src/superDirector/cameraFraming';
import { videoPromptChoices } from '../src/videoDirectorDraft';
import type { Storyboard } from '../src/types';

const heading = 'integrated_multimodal_description:\n[Shot 1]\n';
const chinese = heading + '门边的旅人拿起钥匙。\n\noverall_soundscape:\n钥匙声。\n\nnon_diegetic_music:\nN/A';
const english = heading + 'The traveler picks up the key.\n\noverall_soundscape:\nA key jingles.\n\nnon_diegetic_music:\nN/A';
const canonical = '【0s-5s】 主体：@旅人正在 [拿起钥匙]；空间：门边；光影：窗光；镜头：中景；台词：无；音效：钥匙声。';
const ordinary = '【0s-5s】 Subject: The traveler picks up a key; Space: By the door; Lighting: Window light; Camera: Medium shot; Dialogue: None; Sound: A key jingles.';
const fixture = () => {
  const state = createInitialState();
  const draft: Storyboard = {
    id: 'v04-delivery', chapterId: state.project.activeChapterId,
    sceneId: state.project.scenes[0].id, workflow: 'drama', inputMode: 'text',
    durationSec: 5, durationPreset: '5s', pace: 'standard', aspectRatio: '16:9', resolution: '2K',
    audioMode: 'stereo', stylePresetId: 'style_cinema', ruleSetId: 'timeline_director_cn',
    converterPresetId: 'converter_unified_video', globalLock: '', finalPrompt: canonical,
    officialPromptZh: chinese, officialPromptEn: english, officialPromptSource: canonical, officialPromptEnSource: chinese,
    englishPrompt: english, englishPromptSource: canonical,
    shots: [{ id: 'shot-1', index: 1, startSec: 0, endSec: 5, purpose: '开门',
      subject: '旅人', action: '拿起钥匙', camera: '中景', transition: '硬切', lighting: '窗光',
      sound: '钥匙声', result: '钥匙在手', prompt: canonical, referenceAssetIds: [], locked: false }],
    promptTrace: { mode: 'text-api', modelRuleSetId: 'timeline_director_cn',
      converterPresetId: 'converter_unified_video', stylePresetId: 'style_cinema',
      sourceDocumentIds: [], referenceAssetIds: [], generatedAt: 1 },
    createdAt: 1, updatedAt: 1,
  };
  const board = { ...applyAiAuthoredOfficialH3Prompt(draft, chinese, { assets: [], characters: [] }, 1),
    officialPromptEn: english, officialPromptEnSource: chinese };
  const project = { ...state.project, storyboards: [board] };
  return { board, state: { ...state, project, projects: [project] } };
};

// Execute the actual renderer actions, with storage and a deliberately
// destructive stand-in for rebuild to make an accidental call observable.
function actions(initial: Storyboard) {
  const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = ['storyboardShotPlanningFingerprint', 'updateStoryboard', 'patchShot', 'toggleLock', 'applyBulk'];
  const found = new Map<string, string>();
  function walk(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && names.includes(node.name.text)) {
      assert.ok(!found.has(node.name.text), node.name.text);
      found.set(node.name.text, 'const ' + node.getText(ast) + ';');
    }
    ts.forEachChild(node, walk);
  }
  walk(ast);
  assert.equal(found.size, names.length);
  let { state } = fixture();
  state = { ...state, project: { ...state.project, storyboards: [initial] } };
  let rebuilds = 0;
  const build = () => {
    const deps = { board: state.project.storyboards[0], selectedShotIds: ['shot-1'], createStoryboardRevision,
      setState: (update: (value: typeof state) => typeof state) => { state = update(state); },
      rebuildStoryboard: (board: Storyboard) => {
        rebuilds += 1;
        return { ...board, finalPrompt: '新普通稿', officialPromptZh: '本地新稿', officialPromptEn: '' };
      },
      notify: () => {},
    };
    const js = ts.transpileModule(names.map((name) => found.get(name)).join('\n'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
    return new Function('deps', 'with (deps) {\n' + js + '\nreturn { toggleLock, applyBulk, patchShot };\n}')(deps);
  };
  return { build, read: () => state.project.storyboards[0], count: () => rebuilds,
    reload: () => { state = normalizeState(JSON.parse(serializeStateForStorage(state).serialized)); } };
}

test('single and batch shot locks persist without rebuilding either delivered language', () => {
  const { board } = fixture();
  const app = actions(board);
  app.build().toggleLock('shot-1');
  assert.equal(app.read().shots[0].locked, true);
  app.reload();
  assert.equal(app.read().shots[0].locked, true);
  assert.equal(app.read().officialPromptZh, chinese);
  assert.equal(app.read().officialPromptEn, english);
  assert.equal(hasCurrentOfficialH3EnglishPrompt(app.read(), { assets: [], characters: [] }), true);
  app.build().toggleLock('shot-1');
  assert.equal(app.read().shots[0].locked, false);
  app.build().applyBulk('lock');
  assert.equal(app.read().shots[0].locked, true);
  app.build().applyBulk('unlock');
  assert.equal(app.read().shots[0].locked, false);
  assert.equal(app.read().finalPrompt, canonical);
  assert.equal(app.count(), 0);
});

test('a content edit keeps the exact pre-edit H3 pair in revision history across reload', () => {
  const { board } = fixture();
  const app = actions(board);
  app.build().patchShot('shot-1', { camera: '特写' });
  assert.equal(app.count(), 1);
  assert.equal(app.read().shots[0].camera, '特写');
  app.reload();
  const revision = app.read().revisions?.find((version) => version.officialPromptZh === chinese);
  assert.equal(revision?.finalPrompt, canonical);
  assert.equal(revision?.officialPromptEn, english);
});

test('ordinary video choices distinguish a genuine ordinary English draft from historical H3 aliases', () => {
  const { board, state } = fixture();
  const choices = (item: Storyboard) => videoPromptChoices({ ...state.project, storyboards: [item] }, undefined, 'ordinary');
  assert.equal(choices(board).some((item) => item.language === 'en'), false);
  const delivered = { ...board, ordinaryEnglishPrompt: ordinary, ordinaryEnglishPromptSource: canonical };
  assert.equal(choices(delivered).find((item) => item.language === 'en')?.prompt, ordinary);
  assert.equal(choices({ ...delivered, finalPrompt: canonical + '新动作' }).some((item) => item.language === 'en'), false);
  assert.equal(choices({ ...board, englishPrompt: ordinary }).find((item) => item.language === 'en')?.prompt, ordinary);
});


test('explicit CU stays close-up through conversion, H3 review, translation and ordinary camera text', async () => {
  const { board } = fixture();
  const draft = { ...board, officialPromptZh: undefined, officialPromptEn: undefined,
    shots: board.shots.map(shot => ({ ...shot, directorFraming: 'CU' as const })) };
  const proposed = canonical.replace('镜头：中景', '镜头：中近景慢推');
  const wrongH3 = heading + '中近景慢推。<d>[Chinese] 他写下“近景”。</d>\n\noverall_soundscape:\n钥匙声。\n\nnon_diegetic_music:\nN/A';
  const expected = [{ shotIndex: 1, zh: '特写', en: 'close-up' }];
  const stages: string[] = [];
  const checkpoints: string[] = [];
  const result = await generateSingleSegmentPrompt({
    board: draft, context: { assets: [], characters: [] }, clean: value => value.trim(),
    converter: { id: 'converter', name: '测试转换器', workflow: 'all', inputMode: 'all', scope: 'video', enabled: true,
      version: '1', systemPrompt: '转换六字段', outputRules: '保留镜界', updatedAt: 1 },
    reviewWithAi: true,
    onQualifiedCanonical: board => { checkpoints.push(board.finalPrompt); },
    request: async (system, user, stage) => {
      stages.push(stage);
      assert.match(system, /directorFramingByShot/u);
      if (stage === 'convert') {
        assert.match(user, /<director_framing_data>/u);
        return proposed;
      }
      if (stage === 'review') {
        const object = JSON.parse(user.match(/<video_staging_review_data>\s*([\s\S]*?)\s*<\/video_staging_review_data>/u)![1]);
        assert.deepEqual(object.directorFramingByShot, expected);
        return JSON.stringify({ canonicalPrompt: proposed, h3Prompt: wrongH3 });
      }
      const doc = JSON.parse(user);
      assert.deepEqual(doc.directorFramingByShot, expected);
      assert.match(doc.sourcePrompt, /特写慢推/u);
      return JSON.stringify({ slots: doc.slots.map(({id,sourceText}: {id:string;sourceText:string}) =>
        ({ id, text: sourceText.replace(/特写慢推/g, 'Medium close-up, slow push-in').replace(/钥匙声。/g, 'Key sound.') })) });
    },
  });
  assert.deepEqual(stages, ['convert', 'review', 'translate']);
  assert.equal(checkpoints.length, 1);
  assert.match(checkpoints[0], /镜头：特写慢推/u);
  assert.match(result.finalPrompt, /镜头：特写慢推/u);
  assert.match(result.shots[0].camera, /特写/u);
  assert.match(result.officialPromptZh!, /特写慢推/u);
  assert.match(result.officialPromptZh!, /<d>\[Chinese\] 他写下“近景”。<\/d>/u);
  assert.match(result.officialPromptEn!, /Close-up, slow push-in/iu);
  assert.doesNotMatch(result.officialPromptEn!, /medium close-up/iu);
});

test('framing applies only to the scoped H3 shot and leaves cut time, quotation and soundscape unchanged', () => {
  const prompt = heading + 'Wide shot, then the actor speaks. <d>[English] Read this aloud:\n[Shot 2]\noverall_soundscape:\nSay “medium close-up”.</d>\n'
    + '[Shot 2] At 00:05.000\nMedium close-up, the camera pushes in at slow speed.\n'
    + '\noverall_soundscape:\nA voice says “medium close-up”.\n\nnon_diegetic_music:\nN/A';
  const text = applyH3DirectorFraming(prompt, [{ index: 2, directorFraming: 'CU' }], 'en');
  assert.equal(text, prompt.replace('\nMedium close-up, the camera', '\nClose-up, the camera'));
});

test('ordinary English is requested from the six-field source and can round-trip as an independent revision', async () => {
  const { board } = fixture();
  const source = canonical.replace('台词：无', '台词：@旅人：“开门。”');
  let calls = 0;
  const result = await translateVideoPromptToEnglish({
    promptFormat: 'ordinary', sourcePrompt: source, clean: value => value.trim(),
    request: async (system, user) => {
      calls++;
      assert.match(system, /Subject, Space, Lighting, Camera, Dialogue, Sound/u);
      assert.match(user, /【0s-5s】/u);
      return user.replace('主体：', 'Subject: ').replace('空间：门边', 'Space: by the door')
        .replace('光影：窗光', 'Lighting: window light').replace('镜头：中景', 'Camera: medium shot')
        .replace('台词：', 'Dialogue: ').replace('音效：钥匙声。', 'Sound: a key jingles.')
        .replace('正在 [拿起钥匙]', 'picks up the key');
    },
  });
  assert.equal(calls, 1);
  assert.match(result, /Dialogue: .*开门。/u);
  assert.notEqual(result, board.officialPromptEn);
  const delivered = { ...board, finalPrompt: source, ordinaryEnglishPrompt: result, ordinaryEnglishPromptSource: source };
  const revision = createStoryboardRevision(delivered, []);
  const saved = actions({ ...delivered, revisions: [revision] });
  saved.reload();
  assert.equal(saved.read().ordinaryEnglishPrompt, result);
  assert.equal(saved.read().ordinaryEnglishPromptSource, source);
  assert.equal(saved.read().revisions?.[0].ordinaryEnglishPrompt, result);
  assert.equal(saved.read().officialPromptEn, english);
});
