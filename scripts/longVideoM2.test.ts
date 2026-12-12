import test from 'node:test';
import assert from 'node:assert/strict';
import {tailOption,telaDefaults,telaWindows} from '../src/telaPlan';
import {compileDirector,runDirector,timeline,type Cut} from '../src/directorRuntime';

const form=telaDefaults();
const shot:Cut={seconds:5,label:'shot',source:'manual',text:'She reaches forward. <d>Yes.</d>',carry:'Right hand moving left.'};
const brief={local:'',direction:'',reference:'',anchors:'',cuts:[shot]};

test('short tail recommendations keep the chosen frame ceiling, frame count and window count',()=>{
  assert.deepEqual(tailOption(15,141),{width:124,count:4,added:66});
  assert.deepEqual(tailOption(6,141),{width:107,count:2,added:37});
  assert.equal(tailOption(15,0),undefined);
  assert.equal(tailOption(15,124),undefined);
  for(const width of [73,107,124,141,243,362,481]){
    for(let frame=6;frame<24*35;frame+=7){
      const duration=frame/24;
      const original=telaWindows(duration,width);
      const opt=tailOption(duration,width);
      if(opt){
        assert.ok(opt.width<width && opt.count<=original.windows.length);
        assert.equal(telaWindows(duration,opt.width).frames,original.frames);
      }
      const {windows}=telaWindows(duration,opt?.width||width);
      assert.equal(windows.reduce((total,w)=>total+w.endExclusive-w.firstNew,0),frame);
    }
  }
});
test('integer window edges have no stale pose at an exact scene cut',()=>{
  const result=compileDirector({...brief,cuts:[{...shot,seconds:141/24},{...shot,reset:true,text:'At the river.',seconds:2}]},form);
  assert.deepEqual(result.ledger[1].shots,[1]);
  assert.ok(result.ledger[1].reset&&!result.ledger[1].continuing);
  assert.ok(!result.plan.parts[1].includes('Right hand'));
  assert.match(result.plan.parts[1],/Cut to a new scene/);
  // The aligned tail starts at frame 51, so the cut is at local frame 90.
  assert.equal(result.plan.windows[1].overlap,90);
  assert.match(result.plan.parts[1],/00:03.750/);
});
test('a continuous action spans four windows while speech occurs once and the user lock wins',async()=>{
  const cuts=[{...shot,seconds:15,locked:true}];
  const result=await runDirector({...brief,cuts},{...form,window:124},new AbortController().signal,()=>{},
    async()=>JSON.stringify({action:'compile_h3',shots:[{id:1,text:shot.text,carry:'wrong hand'}]}));
  assert.equal(result.plan.parts.join('').match(/Yes\./g)?.length,1);
  assert.ok(result.plan.parts.slice(1).every(p=>p.includes(shot.carry)));
  assert.equal(result.ledger[3].elapsedFrames,294);
  assert.equal(result.ledger[3].remainingFrames,66);
  assert.equal(timeline(cuts,124).ledger[3].plannedState,shot.carry);
});
