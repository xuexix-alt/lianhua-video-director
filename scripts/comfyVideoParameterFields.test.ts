import assert from 'node:assert/strict';
import { comfyVideoParameterInputs, describeComfyVideoParameters } from '../src/comfyVideoParameterFields';
import { bindComfyVideoWorkflow } from '../src/comfyuiVideo';
import { changeVideoParameterText } from '../src/videoOutputParameters';
import type { ComfyVideoWorkflowPreset } from '../src/videoGenerationTypes';

const workflow: Pick<ComfyVideoWorkflowPreset, 'workflowJson' | 'mapping'> = {
  workflowJson: JSON.stringify({
    '351': { class_type: 'FeiHouEasyH3Setup', inputs: { advanced: true, seconds: 7.2, audio_duration_auto: 'off', prompt: '' } },
    '342': { class_type: 'FeiHouEasyH3SampleEnhancer1st', inputs: { cfg: 1, sampler_name: 'euler', negative_prompt: '', first_steps: ['403', 0] } },
    '403': { class_type: 'PrimitiveInt', inputs: { value: 6 } },
    '485': { class_type: 'PrimitiveBoolean', inputs: { value: false } },
  }),
  mapping: {
    prompt: [{ nodeId: '351', inputName: 'prompt' }], images: [],
    parameters: {
      advanced: { nodeId: '351', inputName: 'advanced' },
      duration: { nodeId: '351', inputName: 'seconds' },
      sampler_name: { nodeId: '342', inputName: 'sampler_name' },
      cfg: { nodeId: '342', inputName: 'cfg' },
      negative_prompt: { nodeId: '342', inputName: 'negative_prompt' },
      first_steps: { nodeId: '403', inputName: 'value' },
      use_original_audio: { nodeId: '485', inputName: 'value' },
      linked: { nodeId: '342', inputName: 'first_steps' },
      missing: { nodeId: '123', inputName: 'foo' },
    },
  },
};
const schema = {
  FeiHouEasyH3Setup: { required: {
    advanced: ['BOOLEAN', { default: false }],
    seconds: ['FLOAT', { default: 10, min: 0.2, max: 30, step: 0.1 }],
  } },
  FeiHouEasyH3SampleEnhancer1st: { required: {
    cfg: ['FLOAT', { min: 1, max: 20, step: 0.1 }],
    sampler_name: [['euler', 'heun'], { tooltip: '一采和二采共用。' }],
    negative_prompt: ['STRING', { multiline: true }],
  } },
};
const inputs = comfyVideoParameterInputs(workflow);
const fields = describeComfyVideoParameters(inputs, schema);
assert.equal(fields.duration.originalValue, 7.2, 'Use the saved workflow value rather than the definition default.');
assert.equal(fields.duration.control?.step, 0.1);
assert.deepEqual(fields.sampler_name.control?.options, ['euler', 'heun']);
assert.equal(fields.sampler_name.control?.description, '一采和二采共用。');
assert.equal(fields.cfg.control?.step, 0.1);
assert.equal(fields.negative_prompt.multiline, true);
assert.deepEqual(fields.advanced.control?.optionLabels, { true: '开启', false: '关闭' });
assert.equal(fields.use_original_audio.originalValue, false);
assert.equal(fields.use_original_audio.valueKind, 'boolean');
assert.equal(fields.first_steps.control?.kind, 'number');
assert.equal(fields.linked, undefined);
assert.equal(fields.missing, undefined);
const choose = changeVideoParameterText('{}', 'advanced', 'false', 'boolean');
const negative = changeVideoParameterText(choose.text, 'negative_prompt', '123', 'string');
const number = changeVideoParameterText(negative.text, 'cfg', '01.5', 'number');
assert.deepEqual(number.value, { advanced: false, negative_prompt: '123', cfg: 1.5 });
const submitted = bindComfyVideoWorkflow(workflow, 'prompt', [], number.value);
assert.equal(submitted['351'].inputs.advanced, false);
assert.equal(submitted['342'].inputs.negative_prompt, '123');
assert.equal(submitted['342'].inputs.cfg, 1.5);
const cleared = changeVideoParameterText(number.text, 'advanced', '', 'boolean');
assert.equal(bindComfyVideoWorkflow(workflow, 'prompt', [], cleared.value)['351'].inputs.advanced, true);
console.log('ComfyUI parameter fields preserve schema choices, saved defaults and request types.');
