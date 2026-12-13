import {readFileSync} from 'node:fs';
import {buildDirectorInstruction} from '../src/directorInstructions';
import {defaultPreset} from '../src/promptPreset/model';
import {prepare} from '../src/promptPreset/pipeline';
import {importLegacyPreset} from '../src/promptPreset/importer';

// Offline only. Never print the imported prompt bodies.
if (process.argv[2]) {
  const raw=JSON.parse(readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,''));
  const {preset,warnings}=importLegacyPreset(raw);
  const rows=raw.prompts.map(({identifier,name}:{identifier:string;name:string})=>{
    const entry=preset.prompts.find(b=>b.source==='imported'&&b.identifier===
      (defaultPreset().prompts.some(x=>x.identifier===identifier)?'legacy:'+identifier:identifier));
    return {identifier,name,target:entry?.group??'settings',orders:preset.prompt_order.map(g=>
      g.order.findIndex(i=>i.identifier===entry?.identifier)),originalBodyActive:false};
  });
  console.log(JSON.stringify({rows,warnings},null,2));
} else {
  const task='story-analysis';
  const system=[buildDirectorInstruction({task}).text,'仅返回 JSON。'];
  const user='两位成年旧友在雨夜重逢。她递出一把伞，他接住伞柄。';
  const measure=(name:string,texts:string[])=>console.log(name,texts.length,texts.join('').length);
  measure('A',[...system,user]);
  for(const name of ['B','C','D']){
    const preset=defaultPreset();
    if(name==='B')for(const b of preset.prompts)if(['task','official','example'].includes(b.identifier))b.enabled=false;
    const plan=prepare({task,system,user,preset,matureContentEnabled:name==='D'});
    measure(name,plan.messages.map(m=>m.content));
  }
}
