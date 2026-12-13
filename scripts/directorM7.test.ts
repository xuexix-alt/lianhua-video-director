import test from 'node:test';
import assert from 'node:assert/strict';
import {compileDirector,timeline} from '../src/directorRuntime';
import {telaDefaults,type RenderPlan} from '../src/telaPlan';
import {reviewTelaContinuity} from '../src/telaPreflight';
import {detect} from '../src/promptPreset/runtime';
import {generateModelPromptChinese} from '../src/modelPromptOutput';
import {generateOfficialSeedancePrompt} from '../src/seedancePrompt';

const form={...telaDefaults(),window:141,overlap:39};
const cuts=[
  {source:'1',label:'A',text:'Lift the book.',carry:'lifting',endState:'Book in left hand.',seconds:141/24},
  {source:'2',label:'B',text:'Turn around.',carry:'turning',seconds:4},
];
const brief={reference:'',local:'',direction:'',anchors:'',cuts};
test('exact boundary transfers the last result, with no early result inside a shot',()=>{
  assert.equal(timeline(cuts,141).ledger[1].plannedState,cuts[0].endState);
  assert.match(compileDirector(brief,form).plan.parts[1],/Book in left hand/);
  const long=[{...cuts[0],seconds:10}];
  const part=compileDirector({...brief,cuts:long},form).plan.parts[1];
  assert.match(part,/lifting/);
  assert.doesNotMatch(part,/Book in left hand/);
  const reset=[cuts[0],{...cuts[1],reset:true}];
  assert.equal(timeline(reset,141).ledger[1].plannedState,'');
  assert.doesNotMatch(compileDirector({...brief,cuts:reset},form).plan.parts[1],/Book in left hand|lifting/);
});
test('local continuity warnings leave the approved execution plan unchanged',()=>{
  const p={expected:{frames:150,image:false},args:['--window-frames','141'],windows:2,
    ranges:[{end:141}],refs:[{sha256:'abc'},{sha256:'abc'}],swap:{uses:['face']},
    prompt:'<Picture 1> <d>Hello</d> || <d>Hello</d>'} as RenderPlan;
  const before=structuredClone(p);
  const notes=reviewTelaContinuity(p).join(' ');
  for(const key of ['总时长','同一份文件','不足 1 秒','相同对白','Picture 1'])assert.ok(notes.includes(key),key);
  assert.deepEqual(p,before);
  assert.deepEqual(reviewTelaContinuity({...p,expected:{...p.expected,image:true}}),[]);
});
for(const targetId of ['wan3','happywan','seedance'] as const)test(targetId+' writer routes to its own preset',async()=>{
  const input={canonicalPrompt:'推门。',durationSec:5,aspectRatio:'16:9',resolution:'720p',audioMode:'none'};
  let calls=0;
  const request=async(system:string)=>{
    ++calls;
    assert.equal(detect([system])?.task,targetId+'-delivery');
    assert.doesNotMatch(system,/official-h3-|<Subject 1>/);
    return targetId==='seedance'?[
      '视频规格：时长 5 秒，画面比例 16:9，分辨率 720p。',
      '参考素材与职责：无。','主体连续性：林宁手握门把。','一句话概述：林宁推门。',
      '连续时间轴：0–5秒，林宁推门向前走。','全局约束：保持机位。'
    ].join('\n'):'中景，林宁推门向前走。';
  };
  if(targetId==='seedance')await generateOfficialSeedancePrompt({input:{...input,targetId:'seedance-2.5'},request});
  else await generateModelPromptChinese({input:{...input,targetId},request});
  assert.equal(calls,1);
});
