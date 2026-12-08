import { useState } from 'react';
import type { DirectorExecutionTrace } from '../superDirector/executionTrace';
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
export function DirectorExecutionPanel({ trace }: { trace: DirectorExecutionTrace }) {
  const latest = trace.events[trace.events.length - 1];
  return <section className="director-execution-panel" aria-label="超级导演执行过程" data-status={trace.status}>
    <div className="director-execution-header">
      <div className="director-execution-title">
        <span className="director-execution-mark" aria-hidden="true">✦</span>
        <div><strong>超级导演 · 执行过程</strong><small>真实阶段记录 · 本次会话</small></div>
      </div>
      <span className="director-execution-status" role="status">{labels[trace.status]}</span>
    </div>
    <div className="director-execution-current" aria-live="polite">
      <span>{phaseLabels[latest.phase]}</span><strong>{latest.title}</strong>
      <small>{trace.events.length} 条记录</small>
    </div>
    <details className="director-execution-details" open={undefined}>
      <summary>查看专业规则、阶段成果及原稿对照</summary>
      <div className="director-execution-body">
        <TextPreview title="原始剧情（保留原文）" content={trace.source} />
        {trace.requirement && <TextPreview title="原始导演要求" content={trace.requirement} />}
        {!!trace.techniqueIds.length && <div className="director-execution-skills" aria-label="本次匹配的专业技法">
          {trace.techniqueIds.map(id => <span key={id}>{id}</span>)}
        </div>}
        <ol className="director-execution-timeline">
          {trace.events.map((event, index) => <li key={index + '-' + event.at} data-state={event.state}>
            <span className="director-execution-dot" aria-hidden="true" />
            <div className="director-execution-event">
              <div className="director-execution-event-head"><strong>{event.title}</strong><small>+{((event.at - trace.startedAt) / 1000).toFixed(1)}s</small></div>
              {event.detail && <p>{event.detail}</p>}
              {event.content && <TextPreview title="展开阶段内容" content={event.content} />}
            </div>
          </li>)}
        </ol>
        <p className="director-execution-footnote">记录实际阶段与已获得的业务成果，不展示内部推理；目前不是逐字流式输出，也不包含跨会话历史。</p>
      </div>
    </details>
  </section>;
}
