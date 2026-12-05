import assert from 'node:assert/strict';
import { bindComfyVideoWorkflow, comfyEasyH3ReferenceNumbers, importComfyVideoWorkflow, type ComfyVideoNodeMap } from '../src/comfyuiVideo';
import { createInitialState } from '../src/storage';
import { prepareVideoAudioDraft, videoAudioBindingId } from '../src/videoAudioReferences';
import { VideoGenerationEngine } from '../src/videoGeneration';
import type { VideoGenerationDesktop, VideoGenerationDraft } from '../src/videoGenerationTypes';
import { prepareVideoH3ReferenceDraft } from '../src/videoH3ReferenceBinding';
import { prepareVideoMotionDraft, videoMotionCapability } from '../src/videoMotionReferences';
import { buildVideoPromptExecutionContext } from '../src/videoPromptExecutionContext';
import type { ReferenceAsset } from '../src/types';
import { resolveComfyVideoWorkflow } from '../src/videoWorkflowSelection';

const graph = {
  '351': { class_type: 'FeiHouEasyH3Setup', inputs: { mode: 'reference', prompt: 'original', h3_media: ['352', 0], refmods: ['538', 0] } },
  '352': { class_type: 'FeiHouEasyH3Media', inputs: { image_1: ['527', 0] } },
  '527': { class_type: 'LoadImage', inputs: { image: 'default.jpg' } },
  '538': { class_type: 'MiniMaxH3RefModsLoader', inputs: {} },
  '281': { class_type: 'VideoCombineV2', inputs: { images: ['351', 2], format: 'video/h264-mp4' } },
};
const original = { id: 'easy-h3', name: 'Easy H3', createdAt: 1, updatedAt: 1, ...importComfyVideoWorkflow(JSON.stringify(graph)) };
const config = { ...createInitialState().settings.comfyuiVideo!, enabled: true, baseUrl: 'https://easy-h3.test',
  workflows: [original], activeWorkflowId: original.id };
const current = resolveComfyVideoWorkflow(config)!;
const authoredPrompt = '<Video 1> identifies the subject; <Video 2> supplies motion. <Audio 2> supplies sound.';
const loader = (nodes: ComfyVideoNodeMap, name: string) => nodes[(nodes['352'].inputs[name] as [string, number])[0]];

// Easy H3 loads only the selected media into its actual ports, on a request copy.
{
  assert.equal(current.mapping.images.length, 9, 'the connected Easy H3 media node exposes nine image inputs');
  assert.equal(current.mapping.videos?.length, 3);
  const bound = bindComfyVideoWorkflow(current, authoredPrompt, ['a.jpg', 'b.jpg'], {}, undefined,
    ['clip.mp4'], undefined, ['voice.wav']);
  const inputs = bound['352'].inputs;
  assert.deepEqual(inputs.image_1, ['527', 0], 'reuse the linked image loader');
  assert.equal(loader(bound, 'image_1').inputs.image, 'a.jpg');
  assert.deepEqual(loader(bound, 'image_2'), { class_type: 'LoadImage', inputs: { image: 'b.jpg' } });
  assert.deepEqual(loader(bound, 'video_1'), { class_type: 'LoadVideo', inputs: { file: 'clip.mp4' } });
  assert.deepEqual(loader(bound, 'audio_1'), { class_type: 'LoadAudio', inputs: { audio: 'voice.wav' } });
  assert.equal(Object.keys(inputs).length, 4);
  assert.deepEqual(bound['351'].inputs.refmods, ['538', 0]);
  assert.equal(bound['351'].inputs.prompt, authoredPrompt);
  const empty = bindComfyVideoWorkflow(current, authoredPrompt, []);
  assert.deepEqual(empty['352'].inputs, { image_1: ['527', 0] });
  assert.equal(empty['527'].inputs.image, 'default.jpg');
  assert.equal(current.workflowJson, original.workflowJson);
  assert.equal(original.mapping.images.length, 1);
}

const state = createInitialState();
state.settings.comfyuiVideo = config;
const mediaAsset = (id: string, kind: 'audio' | 'video' | 'image', fileName: string, mimeType: string, data: Buffer): ReferenceAsset =>
  ({ id, name: fileName, fileName, mediaType: kind, type: kind === 'image' ? 'reference' : kind,
    role: 'composition', mimeType, dataUrl: 'data:' + mimeType + ';base64,' + data.toString('base64'), tags: [], createdAt: 1, updatedAt: 1 });
const wav = Buffer.alloc(44);
wav.write('RIFF', 0);
wav.writeUInt32LE(36, 4);
wav.write('WAVE', 8);
state.project.assets = [
  mediaAsset('image', 'image', 'frame.png', 'image/png', Buffer.from('fixture image')),
  mediaAsset('video', 'video', 'motion.mp4', 'video/mp4', Buffer.from('fixture video')),
  mediaAsset('audio', 'audio', 'voice.wav', 'audio/wav', wav),
];
state.projects = [state.project];
const motion = videoMotionCapability({ backend: 'comfyui', workflow: current });
const draft: VideoGenerationDraft = {
  name: 'Easy H3 transport test', backend: 'comfyui', workflowId: original.id, prompt: authoredPrompt, parameters: {},
  references: [{ assetId: 'image', role: 'general', slotIndex: 4 }],
  videoReferences: [{ assetId: 'video', bindingId: motion.slots[2].bindingId, slotIndex: 2 }],
  audioReferences: [{ assetId: 'audio', bindingId: videoAudioBindingId(undefined, 1, current), slotIndex: 1,
    target: { kind: 'ambience' }, retainMode: 'reference' }],
};
const context = { backend: 'comfyui' as const, workflow: current };
assert.equal(prepareVideoH3ReferenceDraft(state.project, draft, context).draft.prompt, authoredPrompt);
assert.equal(prepareVideoAudioDraft(state.project, draft, undefined, current).prompt, authoredPrompt);
assert.equal(prepareVideoMotionDraft(state.project, draft, context).prompt, authoredPrompt);
const execution = buildVideoPromptExecutionContext(context);
assert.equal(execution.refModConnected, true);
assert.equal(execution.generationMode, 'reference');
assert.equal(execution.referenceInputs.audios.maxCount, 3);
const withoutRefMod = { ...current.mapping.easyH3Media!, hasRefMods: false };
assert.deepEqual(comfyEasyH3ReferenceNumbers(withoutRefMod, 'image', [4, 0]), [2, 1]);
assert.deepEqual(comfyEasyH3ReferenceNumbers(withoutRefMod, 'video', [2]), [1]);
const ordinaryWorkflow = { ...current, mapping: { ...current.mapping, easyH3Media: withoutRefMod } };
const ordinaryDraft = { ...draft, prompt: 'Move forward.' };
assert.match(prepareVideoMotionDraft(state.project, ordinaryDraft, { backend: 'comfyui', workflow: ordinaryWorkflow }).prompt, /<Video 1>/u);
assert.match(prepareVideoAudioDraft(state.project, ordinaryDraft, undefined, ordinaryWorkflow).prompt, /<Audio 1>/u);

const response = (body: unknown) => ({ status: 200, body: JSON.stringify(body) });
let activeState = state;
let submitted: ComfyVideoNodeMap | undefined;
const uploads: string[] = [];
const desktop: VideoGenerationDesktop = {
  videoRequest: async ({ url, method, multipart, body }) => {
    assert.ok(url.startsWith(config.baseUrl));
    if (url.endsWith('/upload/image')) {
      const file = multipart?.files[0];
      assert.equal(file?.fieldName, 'image');
      const match = /^data:(image|video|audio)\//u.exec(file!.dataUrl);
      assert.ok(match);
      uploads.push(match[1]);
      return response({ subfolder: 'inputs', name: file!.fileName });
    }
    if (url.endsWith('/prompt') && method === 'POST') {
      submitted = JSON.parse(body!).prompt as ComfyVideoNodeMap;
      return response({ prompt_id: 'easy-h3-fixture' });
    }
    if (url.includes('/history/')) return response({});
    if (url.endsWith('/queue')) return response({ queue_pending: [], queue_running: [] });
    throw new Error('Unexpected fixture endpoint ' + url);
  },
  cancelVideoRequest: async () => true,
  watchVideoProgress: async () => {},
  unwatchVideoProgress: async () => true,
  onVideoProgress: () => () => {},
  setVideoTaskCredential: async () => ({ persisted: true }),
  getVideoTaskCredential: async () => null,
  downloadGeneratedMedia: async () => { throw new Error('Fixture has no result files.'); },
  readManagedImageDataUrl: async () => { throw new Error('Fixture supplies inline data.'); },
};
const engine = new VideoGenerationEngine({
  getState: () => activeState,
  setState: (update) => { activeState = update(activeState); },
  desktop,
  onRuntime: () => {},
  pollIntervalMs: 60_000,
});
try {
  const taskId = await engine.start(draft);
  const task = activeState.project.generationTasks.find((entry) => entry.id === taskId);
  assert.ok(submitted, task?.error || 'Easy H3 did not submit to /prompt.');
  assert.deepEqual(uploads, ['image', 'audio', 'video']);
  assert.match(String(loader(submitted, 'image_5').inputs.image), /^inputs\/.*frame\.png$/u);
  assert.match(String(loader(submitted, 'video_3').inputs.file), /^inputs\/.*motion\.mp4$/u);
  assert.match(String(loader(submitted, 'audio_2').inputs.audio), /^inputs\/.*voice\.wav$/u);
  assert.equal(loader(submitted, 'image_1').inputs.image, 'default.jpg');
  assert.deepEqual(submitted['351'].inputs.refmods, ['538', 0]);
  assert.equal(submitted['351'].inputs.prompt, authoredPrompt);
  assert.ok(task && 'videoJob' in task);
  assert.equal(task.videoJob?.preparation?.uploadedAudios?.length, 1);
  assert.equal(activeState.settings.comfyuiVideo?.workflows[0].workflowJson, original.workflowJson);
} finally {
  engine.dispose();
}

console.log('Easy H3 slot, prompt and HTTP submission checks passed.');
