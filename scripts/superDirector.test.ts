import assert from 'node:assert/strict';
import { buildDirectorContext } from '../src/superDirector';
import { CORE_RULES, TECHNIQUES } from '../src/superDirector/knowledge';
import type { DirectorTask } from '../src/superDirector/types';

const intent = Object.freeze({task:'longtake' as const, singleTake:true, hasReferences:true, hasPeople:false});
assert.deepEqual(buildDirectorContext({enabled:false},intent),{version:1,ruleText:'',techniqueIds:[]});
const a=buildDirectorContext({enabled:true},intent);
assert.deepEqual(a,buildDirectorContext({enabled:true},intent));
assert.ok(a.techniqueIds.includes('world-axis'));
assert.ok(a.techniqueIds.includes('asset-lock'));
assert.ok(a.techniqueIds.includes('motion-geometry'));
assert.ok(!a.techniqueIds.includes('performance-causality'));
assert.ok(a.ruleText.includes('不虚构精确几何'));
const tasks: DirectorTask[]=['shot','storyboard','longtake','transition','mv','repair'];
assert.equal(new Set(TECHNIQUES.map(t=>t.id)).size,TECHNIQUES.length);
assert.equal(new Set(TECHNIQUES.map(t=>t.module)).size,8);
for (const task of tasks) {
  const c=buildDirectorContext({enabled:true,depth:'fast'}, {task});
  assert.ok(c.techniqueIds.length>0 && c.techniqueIds.length<=4);
  assert.equal(new Set(c.techniqueIds).size,c.techniqueIds.length);
  assert.ok(c.ruleText.startsWith(CORE_RULES.join('\n')));
  const empty=buildDirectorContext({enabled:true,optionalCharacterBudget:0},{task});
  assert.deepEqual(empty.techniqueIds,[]);
  assert.equal(empty.ruleText,CORE_RULES.join('\n'));
}
assert.ok(buildDirectorContext({enabled:true},{task:'mv',hasMusic:true}).techniqueIds.includes('music-anchor'));
assert.ok(!buildDirectorContext({enabled:true},{task:'mv',hasMusic:false}).techniqueIds.includes('music-anchor'));
assert.ok(buildDirectorContext({enabled:true},{task:'repair'}).techniqueIds.includes('single-variable'));
console.log('super director context checks passed');
