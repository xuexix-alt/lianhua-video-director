import { useEffect, useRef, useState } from 'react';
import type { DirectorExecutionTrace } from '../superDirector/executionTrace';
import { TECHNIQUES } from '../superDirector/knowledge';
import { compareTraceArtifacts, traceFieldLabels, type TraceArtifactStage, type TraceShotArtifact } from '../superDirector/traceComparison';
import type { TechniqueOutputEvidence } from '../superDirector/techniqueEvidence';
import './DirectorExecutionPanel.css';

const labels = { running: '进行中', complete: '已完成', partial: '部分完成', error: '未完成', interrupted: '已中止' } as const;
const phaseLabels = { knowledge: '专业规则', plan: '分镜规划', review: '专业审阅', repair: '结构修复', convert: '稿件转换', translate: '英文适配', delivery: '交付' } as const;
function TextPreview({ title, content }: { title: string; content: string }) {
  const [full, setFull] = useState(false);
  const long = content.length > 12000;
  return <details className="director-execution-text">
    <summary>{title}</summary>
    <pre tabIndex={0}>{long && !full ? content.slice(0, 12000) + '\n…（预览截断）' : content}</pre>
    {long && <button type="button" onClick={() => setFull(!full)}>{full ? '收起全文' : '查看全文'}</button>}
  </details>;
}
function LivePreview({ live }: { live: NonNullable<DirectorExecutionTrace['live']> }) {
  const ref = useRef<HTMLPreElement>(null);
  const [follow, setFollow] = useState(true);
  const [open, setOpen] = useState(true);
  useEffect(() => { if (follow && ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [live.text, follow, open]);
  return <div className="director-live-preview">
    <div className="director-live-header"><strong>实时正文 · {phaseLabels[live.phase]}</strong><small>{live.total} 字符</small><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起' : '展开'}</button></div>
    {open && <><p>模型正在返回内容，可能是未闭合的 JSON；尚未校验，不会覆盖已保存的稿件。</p><pre ref={ref} tabIndex={0} onScroll={event => { const node=event.currentTarget; setFollow(node.scrollHeight-node.scrollTop-node.clientHeight < 32); }}>{live.total > live.text.length ? '…（仅保留最近 6000 字符）\n' : ''}{live.text}</pre></>}
  </div>;
}
const artifactLabels = {candidate:'模型初稿',reviewed:'模型审阅稿',qualified:'校验通过稿'} as const;
function ShotComparison({ artifacts }: { artifacts: Partial<Record<TraceArtifactStage, TraceShotArtifact>> }) {
  const [selection, setSelection] = useState('');
  const stages = (['candidate','reviewed','qualified'] as const).filter(stage=>artifacts[stage]);
  const options = stages.flatMap((before,i)=>stages.slice(i+1).map(after=>({id:before+'-'+after,before,after})));
  if (!options.length) return null;
  const selected = options.find(option=>option.id===selection) || options[options.length-1];
  const comparison = compareTraceArtifacts(artifacts[selected.before]!,artifacts[selected.after]!);
  const changed = comparison.pairs.filter(pair=>pair.changes.length);
  const count = changed.reduce((sum,pair)=>sum+pair.changes.length,0);
  const unmatched = comparison.unmatchedBefore.length+comparison.unmatchedAfter.length;
  return <details className="director-execution-comparison">
    <summary>逐镜修改对照 <small>{count} 处字段变化{unmatched ? ' · 有未配对镜头' : ''}</small></summary>
    <div className="director-comparison-body">
      <label>对照阶段<select value={selected.id} onChange={event=>setSelection(event.target.value)}>{options.map(option=><option key={option.id} value={option.id}>{artifactLabels[option.before]} → {artifactLabels[option.after]}</option>)}</select></label>
      <p>只对照起止时间完全相同且唯一的镜头；文字差异不等于质量提升，也不能证明某个技能造成了修改。</p>
      <div className="director-comparison-count">{comparison.pairs.length} 镜可配对 · {changed.length} 镜有修改 · {count} 处字段变化</div>
      {changed.map(pair=><details className="director-comparison-shot" key={pair.before.index+'-'+pair.after.index}>
        <summary>第 {pair.before.index} 镜 → 第 {pair.after.index} 镜 · {pair.before.startSec}–{pair.before.endSec}s <small>{pair.changes.length} 处</small></summary>
        {pair.changes.map(change=><div className="director-comparison-field" key={change.field}>
          <strong>{traceFieldLabels[change.field]}</strong>
          <div className="director-comparison-grid"><div><small>修改前</small><p>{change.before ?? '未提供该字段'}</p></div><div><small>修改后</small><p>{change.after ?? '未提供该字段'}</p></div></div>
        </div>)}
      </details>)}
      {!changed.length && <p>可配对镜头未发现所记录字段的文字变化。</p>}
      {!!unmatched && <details className="director-comparison-shot"><summary>未配对镜头（时间边界变化或不明确）</summary><div className="director-comparison-grid">{([['前稿',comparison.unmatchedBefore],['后稿',comparison.unmatchedAfter]] as const).map(([label,shots])=><div key={label}><small>{label}</small>{shots.map(shot=><p key={shot.index}>第 {shot.index} 镜 · {shot.startSec ?? '?'}–{shot.endSec ?? '?'}s<br/>{shot.fields.camera || '未提供摄影字段'}</p>)}</div>)}</div></details>}
      {!!(comparison.omittedBefore+comparison.omittedAfter) && <p>本次对照仅收录每阶段前 24 镜的有效对象；前稿未收录 {comparison.omittedBefore} 镜，后稿未收录 {comparison.omittedAfter} 镜。</p>}
    </div>
  </details>;
}
function TechniqueEvidencePanel({ artifacts }: { artifacts: Partial<Record<TraceArtifactStage, TraceShotArtifact>> }) {
  const stages = (['candidate','reviewed','qualified'] as const).filter(stage=>artifacts[stage]?.techniqueEvidence?.length);
  const [stage,setStage] = useState<TraceArtifactStage>('qualified');
  const selected = stages.includes(stage) ? stage : stages[stages.length-1];
  const evidence: TechniqueOutputEvidence[] = artifacts[selected]?.techniqueEvidence || [];
  if (!evidence.length) return null;
  const moduleLabels:Record<string,string> = {narrative:'叙事',aesthetics:'美学',blocking:'场面调度',camera:'摄影',performance:'表演',editing:'剪辑',sound:'声音',continuity:'连续性'};
  return <details className="director-technique-evidence">
    <summary>Skills 参与证据 <small>{evidence.length} 条规则已注入</small></summary>
    <div className="director-technique-evidence-body">
      <label>观察阶段<select value={selected} onChange={event=>setStage(event.target.value as TraceArtifactStage)}>{stages.map(item=><option key={item} value={item}>{({candidate:'模型初稿',reviewed:'模型审阅稿',qualified:'校验通过稿'} as const)[item]}</option>)}</select></label>
      <p>“已注入”表示该规则确实进入本次模型规划请求；“文本线索”来自输出字段中的固定词面匹配，仅供人工核查，不代表模型明确采纳，也不构成因果证明。</p>
      {evidence.map(item=>{
        const technique=TECHNIQUES.find(entry=>entry.id===item.techniqueId);
        return <div className="director-technique-evidence-item" key={item.techniqueId}>
          <div><strong>{technique?.rule.split('：')[0] || item.techniqueId}</strong><small>{moduleLabels[technique?.module || ''] || '导演规则'} · 已注入</small></div>
          {item.observed ? <span className="director-evidence-observed">发现词面线索：{item.matches.map(match=>`${match.field}·${match.term}`).join('、')}</span>
            : <span className="director-evidence-none">{item.assessable ? '未检索到固定词面线索（不代表未发挥作用）' : '该规则不适合通过镜头文本作词面判断'}</span>}
        </div>;
      })}
    </div>
  </details>;
}
export function DirectorExecutionPanel({ trace }: { trace: DirectorExecutionTrace }) {
  const latest = trace.events[trace.events.length - 1];
  const phases = ['knowledge', 'plan', 'review', 'convert', 'translate', 'delivery'] as const;
  const phaseEvents = phases.map(phase => ({ phase, last: [...trace.events].reverse().find(event => event.phase === phase) }));
  return <section className="director-execution-panel" aria-label="超级导演执行过程" data-status={trace.status}>
    <div className="director-execution-header">
      <div className="director-execution-title">
        <span className="director-execution-mark" aria-hidden="true">✦</span>
        <div><strong>超级导演 · 执行过程</strong><small>最近一次超级导演 · 本次会话</small></div>
      </div>
      <span className="director-execution-status" role="status">{labels[trace.status]}</span>
    </div>
    <div className="director-execution-current" aria-live="polite">
      <span>{phaseLabels[latest.phase]}</span><strong>{latest.title}</strong>
      <small>{trace.events.length} 条记录</small>
    </div>
    <div className="director-execution-phases" aria-label="已记录的工作阶段">
      {phaseEvents.filter(({ last }) => last).map(({phase, last}) => <span key={phase} data-state={last!.state}><i aria-hidden="true" />{phaseLabels[phase]}<small>{last!.state === 'running' ? ' · 进行中' : last!.state === 'error' ? ' · 未完成' : ' · 有结果'}</small></span>)}
    </div>
    {trace.live && <LivePreview key={trace.live.phase} live={trace.live} />}
    {trace.artifacts && <TechniqueEvidencePanel artifacts={trace.artifacts} />}
    {trace.artifacts && <ShotComparison artifacts={trace.artifacts} />}
    <details className="director-execution-details">
      <summary>查看专业规则、阶段成果及原稿对照</summary>
      <div className="director-execution-body">
        <TextPreview title="本次规划输入（原样记录）" content={trace.source} />
        {trace.requirement && <TextPreview title="原始导演要求" content={trace.requirement} />}
        {!!trace.techniqueIds.length && <div className="director-execution-skills" aria-label="本次匹配的专业技法">
          {trace.techniqueIds.map(id => <span key={id} title={id}>{TECHNIQUES.find(technique => technique.id === id)?.rule.split('：')[0] || id}</span>)}
        </div>}
        <ol className="director-execution-timeline">
          {trace.events.map((event, index) => <li key={index + '-' + event.at} data-state={event.state}>
            <span className="director-execution-dot" aria-hidden="true" />
            <div className="director-execution-event">
              <div className="director-execution-event-head"><strong>{event.title}</strong><small>+{(Math.max(0, event.at - trace.startedAt) / 1000).toFixed(1)}s</small></div>
              {event.detail && <p>{event.detail}</p>}
              {event.content && <TextPreview title="展开阶段内容" content={event.content} />}
            </div>
          </li>)}
        </ol>
        <p className="director-execution-footnote">记录真实执行阶段；实时正文仅在兼容接口返回 SSE 时展示，不展示内部推理。本会话记录尚不含跨会话历史。</p>
      </div>
    </details>
  </section>;
}
