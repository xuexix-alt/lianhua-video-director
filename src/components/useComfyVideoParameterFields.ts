import { useEffect, useMemo, useState } from 'react';
import { comfyVideoParameterInputs, describeComfyVideoParameters, type ComfyVideoParameterSchema } from '../comfyVideoParameterFields';
import type { ComfyVideoConfig, ComfyVideoWorkflowPreset } from '../videoGenerationTypes';

type NodeConnection = Pick<ComfyVideoConfig, 'baseUrl' | 'apiKey'>;

export function useComfyVideoParameterFields(workflow?: ComfyVideoWorkflowPreset, connection?: NodeConnection) {
  const inputs = useMemo(() => comfyVideoParameterInputs(workflow), [workflow]);
  const classes = JSON.stringify([...new Set(Object.values(inputs).flatMap((input) =>
    input.consumer ? [input.classType, input.consumer.classType] : [input.classType]))].sort());
  const baseUrl = connection?.baseUrl.trim().replace(/\/+$/u, '');
  const apiKey = connection?.apiKey?.trim();
  const scope = useMemo(() => ({ baseUrl, classes }), [baseUrl, classes, apiKey]);
  const [reading, setReading] = useState<{ scope: typeof scope; schema: ComfyVideoParameterSchema }>();
  useEffect(() => {
    if (!baseUrl || classes === '[]') return;
    const controller = new AbortController();
    const bridge = window.lianhuaDesktop;
    const pending = new Set<string>();
    const cancel = () => {
      controller.abort();
      if (bridge?.cancelVideoRequest) for (const id of pending) void bridge.cancelVideoRequest(id).catch(() => {});
    };
    const timeout = window.setTimeout(cancel, 6500);
    let current = true;
    const headers: Record<string, string> = apiKey ? { Authorization: 'Bearer ' + apiKey } : {};
    void Promise.all((JSON.parse(classes) as string[]).map(async (classType) => {
      const url = baseUrl + '/object_info/' + encodeURIComponent(classType);
      const requestId = 'comfy-parameter-' + classType.slice(0, 65) + '-' + Math.random().toString(36).slice(2);
      try {
        let definition: unknown;
        if (bridge?.videoRequest) {
          pending.add(requestId);
          const result = await bridge.videoRequest({ requestId, url, method: 'GET', headers });
          if (result.status >= 200 && result.status < 300) definition = JSON.parse(result.body);
        } else {
          const result = await fetch(url, { headers, signal: controller.signal });
          if (result.ok) definition = await result.json();
        }
        if (definition && typeof definition === 'object' && Object.prototype.hasOwnProperty.call(definition, classType)) {
          return [classType, (definition as Record<string, { input?: unknown }>)[classType]?.input] as const;
        }
      } catch { /* The saved graph still supplies original values and their types. */ }
      finally { pending.delete(requestId); }
      return undefined;
    })).then((entries) => {
      window.clearTimeout(timeout);
      if (current) setReading({ scope, schema: Object.fromEntries(entries.filter((entry) => entry !== undefined)) });
    });
    return () => {
      current = false;
      window.clearTimeout(timeout);
      cancel();
    };
  }, [baseUrl, apiKey, classes, scope]);
  const schema = reading?.scope === scope ? reading.schema : undefined;
  return useMemo(() => describeComfyVideoParameters(inputs, schema), [inputs, schema]);
}
