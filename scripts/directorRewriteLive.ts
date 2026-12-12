// Opt-in real model round trip with no user project data.
import {createRequire} from 'node:module';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {runDirector,timeline} from '../src/directorRuntime';
import {telaDefaults} from '../src/telaPlan';
const {createDirectorAgent}=createRequire(import.meta.url)('../electron/directorAgent.cjs');
const root=mkdtempSync(path.join(tmpdir(),'lh-codex-rewrite-'));
const agent=createDirectorAgent({root,jobs:()=>[]});
const cuts=['A paper boat drifts across a pond.','It passes a reed.','The boat reaches the bank.'].map((text,i)=>({
  text,source:String(i),label:'Shot '+i,seconds:5,carry:'The boat glides to the right.',locked:true,
}));
const form=telaDefaults();
const brief={cuts,local:'LOCAL_PRIVATE_73',reference:'warm light',direction:'Use continuous tracking.',anchors:''};
const output=await runDirector(brief,form,new AbortController().signal,e=>console.log(e.kind),async(system,input)=>{
  const prompt=[system,'Use the provided JSON and user direction for this turn. Ignore stale shots from prior turns. Return JSON only, with no code fence.',input].join('\n\n');
  assert.ok(!prompt.includes(brief.local));
  const res=await agent.turn({project:'demo',mode:'rewrite',prompt,requestId:randomUUID(),skill:true,windows:timeline(cuts,141).windows});
  return res.text;
});
assert.equal(output.plan.frames,362);
assert.equal(output.cuts.length,3);
assert.equal(output.plan.parts.length,4);
assert.ok(output.plan.parts.every(p=>p.includes(brief.local)));
assert.ok(output.cuts.every(c=>c.carry===cuts[0].carry));
console.log('Codex rewrite verified · 15 s · 3 shots · 4 windows');
