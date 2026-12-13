import {applyEnvironment} from './comfyEnvironment';
import type { ComfyVideoConfig, ComfyVideoWorkflowPreset } from './videoGenerationTypes';
import { withComfyEasyH3Media } from './comfyuiVideo';

/** An explicit destination never silently falls through to another workflow. */
export const resolveComfyVideoWorkflow = (
  config: ComfyVideoConfig | undefined,
  workflowId?: string | null,
): ComfyVideoWorkflowPreset | undefined => {
  if (!config) return undefined;
  const selectedId = workflowId || config.activeWorkflowId;
  const workflow = selectedId === undefined ? config.workflows[0] : config.workflows.find((item) => item.id === selectedId);
  return workflow && withComfyEasyH3Media(applyEnvironment(workflow,config.baseUrl));
};

/** Restore editable forms from the explicitly selected current connection.
 * Frozen task snapshots bypass this form-only recovery. */
export const restoreComfyVideoWorkflowId = (
  config: ComfyVideoConfig | undefined,
  workflowId?: string | null,
): string | undefined => {
  const explicit = workflowId ? config?.workflows.find((workflow) => workflow.id === workflowId) : undefined;
  return explicit?.id || resolveComfyVideoWorkflow(config)?.id || workflowId || undefined;
};
