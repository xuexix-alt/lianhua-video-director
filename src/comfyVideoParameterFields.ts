import { effectiveComfyVideoParameterBindings, parseComfyVideoWorkflow } from './comfyuiVideo';
import type { VideoOutputParameterControl, VideoParameterValueKind } from './videoOutputParameters';
import type { ComfyVideoWorkflowPreset } from './videoGenerationTypes';

type ParameterWorkflow = Pick<ComfyVideoWorkflowPreset, 'mapping' | 'workflowJson'>;
type InputSource = { classType: string; inputName: string };
type ParameterInput = InputSource & {
  originalValue: string | number | boolean;
  consumer?: InputSource;
};

export interface ComfyVideoParameterField {
  originalValue: ParameterInput['originalValue'];
  valueKind: VideoParameterValueKind;
  control: VideoOutputParameterControl;
  multiline: boolean;
}

export type ComfyVideoParameterSchema = Record<string, unknown>;

export const comfyVideoParameterInputs = (workflow?: ParameterWorkflow): Record<string, ParameterInput> => {
  if (!workflow) return {};
  try {
    const nodes = parseComfyVideoWorkflow(workflow.workflowJson);
    const downstream = new Map<string, InputSource | null>();
    for (const node of Object.values(nodes)) {
      for (const [inputName, edge] of Object.entries(node.inputs)) {
        if (!Array.isArray(edge) || edge.length !== 2 || typeof edge[0] !== 'string' || edge[1] !== 0) continue;
        downstream.set(edge[0], downstream.has(edge[0]) ? null : { classType: node.class_type, inputName });
      }
    }
    return Object.fromEntries(Object.entries(effectiveComfyVideoParameterBindings(workflow)).flatMap(([key, binding]) => {
      const node = nodes[binding.nodeId];
      const originalValue = node?.inputs[binding.inputName];
      if (!node || (typeof originalValue !== 'boolean' && typeof originalValue !== 'number' && typeof originalValue !== 'string')) return [];
      const consumer = node.class_type.startsWith('Primitive') && binding.inputName === 'value' ? downstream.get(binding.nodeId) : undefined;
      return [[key, { classType: node.class_type, inputName: binding.inputName, originalValue, ...(consumer ? { consumer } : {}) }]];
    }));
  } catch { return {}; }
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

const fieldDefinition = (schema: ComfyVideoParameterSchema, source: InputSource | undefined): unknown[] => {
  if (!source || !Object.prototype.hasOwnProperty.call(schema, source.classType)) return [];
  const sections = asRecord(schema[source.classType]);
  const field = asRecord(sections.required)[source.inputName] ?? asRecord(sections.optional)[source.inputName];
  return Array.isArray(field) ? field : [];
};

const safeNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER ? value : undefined;

const audioAlignmentLabels: Record<string, string> = {
  off: '关闭', video1: '参考视频 1', video2: '参考视频 2', video3: '参考视频 3',
  audio1: '参考音频 1', audio2: '参考音频 2', audio3: '参考音频 3',
};

export const describeComfyVideoParameters = (
  inputs: Record<string, ParameterInput>,
  schema: ComfyVideoParameterSchema = {},
): Record<string, ComfyVideoParameterField> => Object.fromEntries(Object.entries(inputs).map(([key, input]) => {
  const downstream = fieldDefinition(schema, input.consumer);
  const [type, rawMeta] = downstream.length ? downstream : fieldDefinition(schema, input);
  const meta = asRecord(rawMeta);
  const valueKind = typeof input.originalValue as VideoParameterValueKind;
  const rawOptions = Array.isArray(type) ? type : type === 'COMBO' ? meta.options : undefined;
  const options = Array.isArray(rawOptions) ? [...new Set(rawOptions.filter((option): option is string => typeof option === 'string' && option !== ''))] : [];
  const isFeiHouSeed = input.classType === 'RandomSeedNoise' && input.inputName === 'seed';
  const description = isFeiHouSeed
    ? '-1 随机；-2 递增上次种子；-3 递减；也可填写固定整数。'
    : typeof meta.tooltip === 'string' ? meta.tooltip.trim() : undefined;
  let control: VideoOutputParameterControl;
  if (valueKind === 'boolean') {
    control = { kind: 'select', options: ['true', 'false'], optionLabels: { true: '开启', false: '关闭' }, restricted: true, description };
  } else if (valueKind === 'number') {
    control = { kind: 'number', min: safeNumber(meta.min), max: safeNumber(meta.max),
      step: safeNumber(meta.step) ?? (type === 'INT' || input.classType === 'PrimitiveInt' ? 1 : undefined), description };
  } else if (options.length) {
    const optionLabels = input.classType === 'FeiHouEasyH3Setup' && input.inputName === 'audio_duration_auto' ? audioAlignmentLabels
      : input.classType === 'FeiHouEasyH3Setup' && input.inputName === 'resolution' ? { custom: '自定义宽高' } : undefined;
    control = { kind: 'select', options, optionLabels, restricted: true, description };
  } else {
    control = { kind: 'text', description };
  }
  return [key, { originalValue: input.originalValue, valueKind, control, multiline: meta.multiline === true || key === 'negative_prompt' }];
}));
