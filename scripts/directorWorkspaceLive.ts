// Explicit live run with synthetic input only.
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {createDirectorAgent} from '../electron/directorAgent.cjs';
import {instruction,snapshot,proposal} from '../src/directorWorkspace';
async function main(){
 const project='workspace-test';
 const root=mkdtempSync(join(tmpdir(),'lh-workspace-'));
 let reads=0;
 const agent=createDirectorAgent({root,jobs:()=>{reads++;return [];}});
 const s=snapshot({project:{id:project,storyboards:[],characters:[]} as any,story:'风吹纸船。纸船靠岸。',requirement:'',boardId:'',characterId:'',jobs:[]},'剧情',['剧情']);
 const result=await agent.turn({project,mode:'workspace',requestId:randomUUID(),prompt:instruction(s,'在两句之间补一句纸船经过莲叶的动作。保留“莲叶”二字。',true)});
 const d=proposal(s,result.text);
 assert.ok(d.after.includes('莲叶'));assert.equal(reads,0);
 assert.equal(agent.history(project).messages[0].tools,0);
 console.log('verified live workspace proposal',result.model,d.target,d.after.length);
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
