import assert from 'node:assert/strict';
import { buildDirectorInstruction, normalizeDirectorH3Mode, DIRECTOR_OFFICIAL_SOURCE } from '../src/directorInstructions';

const analysis = buildDirectorInstruction({ task: 'story-analysis' });
assert.equal(analysis.exampleId, 'source-facts');
assert.deepEqual(analysis.layers.map(x => x.id), ['core', 'task-story-analysis', 'example-source-facts']);
assert.doesNotMatch(analysis.text, /subject_definitions|integrated_multimodal_description/);
const rewrite = buildDirectorInstruction({ task: 'visual-rewrite', h3Mode: 'ref2va' });
assert.equal(rewrite.h3Mode, undefined);
assert.equal(rewrite.exampleId, 'hand-object');
assert.doesNotMatch(rewrite.text, /subject_definitions/);
const ref = buildDirectorInstruction({ task: 'h3-delivery', h3Mode: 'ref2va', finalFormat: true });
assert.equal(ref.exampleId, 'reference-format');
assert.equal(ref.layers.length, 4);
assert.match(ref.text, /画风置于detailed_description首镜之前/);
const base = buildDirectorInstruction({ task: 'h3-delivery', h3Mode: 't2va', finalFormat: true });
assert.equal(base.exampleId, 'base-format');
assert.doesNotMatch(base.text, /<Picture 1>|subject_definitions/);
for (const mode of ['i2va', 'fl2va', 'l2va'] as const) {
  const result = buildDirectorInstruction({ task: 'h3-delivery', h3Mode: mode, finalFormat: true });
  assert.equal(result.exampleId, 'shot-action');
  assert.ok(result.layers.some(layer => layer.id === 'official-h3-' + mode));
}
const unknown = buildDirectorInstruction({ task: 'h3-delivery' });
assert.equal(unknown.exampleId, 'shot-action');
assert.equal(unknown.layers.some(layer => layer.id.startsWith('official-')), false);
const without = buildDirectorInstruction({ task: 'h3-delivery', h3Mode: 'ref2va', finalFormat: true, includeExample: false });
assert.equal(without.exampleId, undefined);
assert.equal(without.layers.length, 3);
const long = buildDirectorInstruction({ task: 'long-video' });
assert.equal(long.exampleId, 'window-carry');
assert.match(long.text, /不重复铃声/);
assert.equal(normalizeDirectorH3Mode('Ref2VA'), 'ref2va');
assert.equal(normalizeDirectorH3Mode('unknown'), undefined);
assert.match(DIRECTOR_OFFICIAL_SOURCE.commit, /^[a-f0-9]{40}$/);
assert.deepEqual(buildDirectorInstruction({ task: 'story-analysis' }), analysis);
assert.ok(ref.text.length < 5000);
console.log('directorInstructions: composition, modes, examples and provenance passed');
