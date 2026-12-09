import { strict as assert } from 'node:assert';
import { createTextStreamDecoder, decodeTextEventStream, isTextEventStream } from '../src/superDirector/textStream';
import { startDirectorExecutionTrace, appendDirectorExecutionTrace, appendDirectorLiveText } from '../src/superDirector/executionTrace';
const packet = (x: unknown) => 'data: ' + JSON.stringify(x) + '\r\n\r\n';
const source = packet({choices:[{index:0,delta:{reasoning_content:'hidden'}}]})
 + packet({choices:[{index:0,delta:{content:'第一'}}]})
 + packet({choices:[{index:0,delta:{content:'镜'}}]})
 + packet({choices:[{index:0,delta:{},finish_reason:'stop'}]})
 + packet({choices:[],usage:{total_tokens:4}}) + 'data: [DONE]\n\n';
let seen = '';
const stream = createTextStreamDecoder(x => { seen += x; });
for (const char of source) stream.push(char);
const result = stream.finish();
assert.equal(seen, '第一镜');
assert.equal(JSON.stringify(result).includes('hidden'), false);
assert.equal(JSON.stringify(result).includes('第一镜'), true);
assert.deepEqual(decodeTextEventStream(source), result);
assert.ok('error' in decodeTextEventStream(packet({choices:[{delta:{content:'partial'}}]})));
assert.ok('error' in decodeTextEventStream('data: broken\n\ndata: [DONE]\n\n'));
assert.ok('error' in decodeTextEventStream(packet({error:{message:'secret'}})));
assert.ok(isTextEventStream('text/event-stream; charset=utf-8'));
assert.ok(!isTextEventStream('application/json'));
let trace = startDirectorExecutionTrace({id:'1',projectId:'p',chapterId:'c',now:0,update:{kind:'start',source:'原文',rules:'规则',techniqueIds:[]}});
trace = appendDirectorExecutionTrace(trace,'1',{phase:'plan',state:'running',title:'规划'},1)!;
trace = appendDirectorLiveText(trace,'1','plan','一'.repeat(7000))!;
assert.equal(trace.live?.text.length,6000);
assert.equal(trace.live?.total,7000);
assert.equal(appendDirectorLiveText(trace,'old','plan','x'),trace);
assert.equal(appendDirectorLiveText(trace,'1','review','x'),trace);
trace = appendDirectorExecutionTrace(trace,'1',{phase:'plan',state:'done',title:'返回'},2)!;
assert.equal(trace.live,undefined);
assert.equal(appendDirectorLiveText(trace,'1','plan','late'),trace);
console.log('super director stream: passed');
