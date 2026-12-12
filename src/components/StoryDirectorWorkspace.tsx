import { useEffect, useMemo, useRef, useState } from 'react';
import StoryRewritePanel from './StoryRewritePanel';
import { activeChapter, orderedChapters } from '../chapters';
import { hasTextApiConnection } from '../localCodex';
import { createId } from '../storage';
import {
  chapterChanges, chapterExtraction, developmentDocuments, emptyStoryDevelopment, planStoryExtraction, readStoryEvidence, storySourcesCurrent, updateStoryDecision,
} from '../storyDirector/model';
import { requestChapterRewrite, requestStoryDiagnosis, requestStoryDiscussion, requestStoryExtraction } from '../storyDirector/requests';
import {
  storyDecisionLabels, storyFindingLabels, type StoryDecision, type StoryDevelopmentWorkspace, type StoryDiagnosis,
  type StoryDiscussionMessage, type StoryEvent, type StoryRewrite, type StoryExtraction, type StorySourceRef,
} from '../storyDirector/types';
import type { Project, Scene, TextApiConfig } from '../types';
import { formatUserFacingError } from '../userFacingError';
import './StoryDirectorWorkspace.css';

type Page = 'source' | 'diagnosis' | 'rewrite';
type Stage = Page | 'discussion';
type Run = { id: number; projectId: string; chapterId: string; epoch: number; controller: AbortController };
type Edit = { id: string; title: string; body: string; impact?: string };
type Discussion = { itemId: string; title: string; messages: StoryDiscussionMessage[] };

interface Props {
  project: Project;
  initialPage: Page;
  scenes: Scene[];
  initialSceneId: string;
  onAdopt: (text: string) => void;
  compact: boolean;
  textApi: TextApiConfig;
  readWorkspace: () => { project: Project; chapterId: string; epoch: number };
  updateDevelopment: (update: (project: Project) => StoryDevelopmentWorkspace | undefined) => void;
  onClose: () => void;
  onError: (stage: string, error: unknown) => void;
}

const stamp = (value: number) => new Date(value).toLocaleString('zh-CN', { hour12: false });
const stageLabels: Record<Stage, string> = { source: '原著拆解', diagnosis: '故事诊断', discussion: '剧情追问', rewrite: '改写本章' };

export default function StoryDirectorWorkspace({ project, initialPage, scenes, initialSceneId, onAdopt, compact, textApi, readWorkspace, updateDevelopment, onClose, onError }: Props) {
  const workspace = project.storyDevelopment;
  const documents = useMemo(() => developmentDocuments(project), [project.sourceDocuments, project.chapterWorkspaces, project.storyDraft, project.activeChapterId]);
  const chapter = activeChapter({ ...project, sourceDocuments: documents });
  const chapterId = chapter?.id ?? '';
  const chapters = useMemo(() => orderedChapters({ sourceDocuments: documents }), [documents]);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    if (workspace?.chapterIds.includes(chapterId)) return workspace.chapterIds;
    return chapter?.content.trim() ? [chapterId] : workspace?.chapterIds ?? [];
  });
  const plan = useMemo(() => planStoryExtraction(documents, selectedIds), [documents, selectedIds]);
  const [page, setPage] = useState<Page>(initialPage);
  const [instructions, setInstructions] = useState('');
  const [filter, setFilter] = useState<'all' | 'pending' | 'accepted' | 'rejected'>('all');
  const [sourceId, setSourceId] = useState(() => chapterExtraction(workspace, chapterId)?.id ?? '');
  const [diagnosisId, setDiagnosisId] = useState('');
  const [eventId, setEventId] = useState('');
  const [edit, setEdit] = useState<Edit>();
  const [discussion, setDiscussion] = useState<Discussion>();
  const [question, setQuestion] = useState('');
  const [liveAnswer, setLiveAnswer] = useState('');
  const [activity, setActivity] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const running = useRef<Run>();
  const operation = useRef(0);
  const evidencePanel = useRef<HTMLElement>(null);
  const extraction = workspace?.extractions.find(item => item.id === sourceId)
    ?? chapterExtraction(workspace, chapterId);
  const diagnoses = workspace?.diagnoses.filter(item => item.sourceRevisionId === extraction?.id) ?? [];
  const diagnosis = diagnoses.find(item => item.id === diagnosisId) ?? diagnoses[diagnoses.length - 1];
  const current = useMemo(() => Boolean(extraction && storySourcesCurrent(extraction.sources, documents)),
    [extraction, documents]);
  const pickedEvent = extraction?.events.find(event => event.id === eventId);
  const anchored = extraction && pickedEvent ? readStoryEvidence(extraction, pickedEvent, documents) : undefined;
  const brief = workspace?.brief ?? '';
  const active = Boolean(activity);
  const changes = chapterChanges(chapterId, extraction, diagnosis);
  const history = workspace?.rewrites?.filter(item => item.chapterId === chapterId) ?? [];
  const pending = diagnosis?.decisions.filter(item => item.status === 'pending').length ?? 0;
  const hasDraft = chapter?.content !== activeChapter(project)?.content;
  const displayPage = (value: Page) => {
    setPage(value); setNotice(''); setError(''); setFilter('all');
  };

  useEffect(() => () => {
    operation.current += 1;
    running.current?.controller.abort();
    running.current = undefined;
  }, []);

  const patch = (change: (current: StoryDevelopmentWorkspace) => StoryDevelopmentWorkspace) => {
    updateDevelopment(owner => owner.id === project.id && activeChapter(owner)?.id === chapterId
      ? change(owner.storyDevelopment ?? { ...emptyStoryDevelopment(), chapterIds: selectedIds }) : undefined);
  };
  const resetSelection = () => {
    setEdit(undefined);
    setEventId('');
    setDiscussion(undefined);
    setQuestion('');
    setLiveAnswer('');
  };
  const changePage = (value: Page) => { displayPage(value); resetSelection(); };
  const showEvidence = (id: string) => {
    setEventId(id);
    requestAnimationFrame(() => evidencePanel.current?.scrollIntoView({ block: 'nearest' }));
  };

  const ownsRun = (run: Run, target = readWorkspace()) => operation.current === run.id
    && run.projectId === target.project.id && run.epoch === target.epoch && run.chapterId === target.chapterId;
  const canWrite = (run: Run, sources: readonly StorySourceRef[], target = readWorkspace().project) =>
    ownsRun(run) && !run.controller.signal.aborted && run.projectId === target.id
      && storySourcesCurrent(sources, developmentDocuments(target));

  const run = async (stage: Stage, action: (owner: Run) => Promise<void>) => {
    if (running.current) return;
    setError('');
    setNotice('');
    if (!textApi.enabled || !hasTextApiConnection(textApi)) {
      setError('请先在 API 设置中启用并配置文本 API。');
      return;
    }
    const { epoch, chapterId, project: ownerProject } = readWorkspace();
    if (ownerProject.id !== project.id) return;
    const owner = { id: ++operation.current, projectId: project.id, chapterId, epoch, controller: new AbortController() };
    running.current = owner;
    setActivity('正在' + stageLabels[stage] + '…');
    try {
      await action(owner);
    } catch (failure) {
      if (!ownsRun(owner) || owner.controller.signal.aborted) return;
      onError('story-development-' + stage, failure);
      setError(formatUserFacingError(failure, stageLabels[stage] + '失败，请检查文本 API 后重试。'));
    } finally {
      if (running.current === owner) {
        running.current = undefined;
        setActivity('');
      }
    }
  };

  const cancel = () => {
    running.current?.controller.abort();
    setLiveAnswer('');
    setNotice('已取消本次请求。');
  };

  const extract = () => run('source', async owner => {
    setActivity('正在拆解第 1 / ' + plan.batches.length + ' 部分');
    const result = await requestStoryExtraction(textApi, plan, owner.controller.signal, (completed, events) => {
      if (!canWrite(owner, plan.sources)) { owner.controller.abort(); setNotice('章节或项目已变化，本次结果已取消。'); return; }
      const latest = events[events.length - 1]?.title;
      setActivity('已拆解 ' + completed + ' / ' + plan.batches.length + ' 部分' + (latest ? ' · ' + latest : ''));
    });
    if (!canWrite(owner, result.sources)) { setNotice('章节或项目已变化，本次结果未保存。'); return; }
    updateDevelopment(target => {
      if (!canWrite(owner, result.sources, target)) return undefined;
      const current = target.storyDevelopment ?? emptyStoryDevelopment();
      return { ...current, chapterIds: [...selectedIds], extractions: [...current.extractions, result] };
    });
    setSourceId(result.id);
    setDiagnosisId('');
    resetSelection();
    setNotice('拆解完成，已保存 ' + result.events.length + ' 条原著事件。');
  });

  const diagnose = (source: StoryExtraction) => run('diagnosis', async owner => {
    const result = await requestStoryDiagnosis(textApi, source, brief, owner.controller.signal);
    if (!canWrite(owner, source.sources)) { setNotice('章节或项目已变化，本次诊断未保存。'); return; }
    updateDevelopment(target => {
      if (!canWrite(owner, source.sources, target)) return undefined;
      const current = target.storyDevelopment ?? emptyStoryDevelopment();
      if (!current.extractions.some(item => item.id === source.id)) return undefined;
      return { ...current, diagnoses: [...current.diagnoses, result] };
    });
    setFilter('all');
    setDiagnosisId(result.id);
    resetSelection();
    setNotice('诊断草稿已保存，改编建议等待确认。');
  });

  const saveEvent = (source: StoryExtraction, event: StoryEvent, draft: Edit) => {
    const revision = {
      ...source, id: createId('story-extraction'), createdAt: Date.now(),
      events: source.events.map(item => item.id === event.id
        ? { ...item, title: draft.title.trim(), detail: draft.body.trim(), edited: true } : item),
    };
    const carried = diagnosis && { ...diagnosis, id: createId('story-diagnosis'), createdAt: Date.now(),
      sourceRevisionId: revision.id, findings: [] };
    patch(current => ({ ...current, extractions: [...current.extractions, revision],
      diagnoses: carried ? [...current.diagnoses, carried] : current.diagnoses }));
    setSourceId(revision.id);
    setDiagnosisId('');
    setEdit(undefined);
    setNotice('事件修订已加入清单，原建议已保留。可重新诊断。');
  };

  const reviseDecision = (source: StoryDiagnosis, decision: StoryDecision) => {
    const revision = {
      ...source, id: createId('story-diagnosis'), createdAt: Date.now(),
      decisions: source.decisions.map(item => item.id === decision.id ? decision : item),
    };
    patch(current => ({ ...current, diagnoses: [...current.diagnoses, revision] }));
    setDiagnosisId(revision.id);
    resetSelection();
    if (filter !== 'all' && filter !== decision.status && !revision.decisions.some(item => item.status === filter)) setFilter('all');
    setNotice(decision.status === 'accepted' ? '已确认改编决定。'
      : decision.status === 'rejected' ? '已拒绝改编建议。' : '已保存修订，等待确认。');
  };

  const openDiscussion = (item: { id: string; title: string }) => {
    setQuestion('');
    setLiveAnswer('');
    setDiscussion(current => current?.itemId === item.id ? current : { itemId: item.id, title: item.title, messages: [] });
    requestAnimationFrame(() => evidencePanel.current?.scrollIntoView({ block: 'nearest' }));
  };
  const discuss = (source: StoryExtraction, result: StoryDiagnosis, thread: Discussion) => run('discussion', async owner => {
    const ask = question.trim();
    setLiveAnswer('');
    const answer = await requestStoryDiscussion(textApi, source, result, thread.itemId, thread.messages, ask,
      owner.controller.signal, delta => {
        if (canWrite(owner, source.sources)) setLiveAnswer(value => value + delta);
      });
    if (!canWrite(owner, source.sources)) { setLiveAnswer(''); return; }
    setDiscussion({ ...thread, messages: [...thread.messages, { question: ask, answer }] });
    setQuestion('');
    setLiveAnswer('');
  });

  const storeRewrite = (version: StoryRewrite) => {
    patch(current => ({ ...current, rewrites: [...(current.rewrites ?? []), version] }));
    return version;
  };
  const generate = async (selected: typeof changes) => {
    if (!chapter) return;
    let saved: StoryRewrite | undefined;
    await run('rewrite', async owner => {
      const text = await requestChapterRewrite(textApi, {
        chapter: chapter.name, original: chapter.content, brief, instructions,
        changes: selected, historical: Boolean(extraction && !current),
      }, owner.controller.signal);
      const latest = readWorkspace();
      if (!ownsRun(owner, latest) || owner.controller.signal.aborted) return;
      if (developmentDocuments(latest.project).find(doc => doc.id === chapter.id)?.content !== chapter.content) {
        setNotice('正文已变化，本次改写没有写入。'); return;
      }
      saved = storeRewrite({
        id: createId('story-rewrite'), chapterId, before: chapter.content, text, createdAt: Date.now(),
        changes: selected.map(item => [item.action + ' · ' + item.title, item.rationale, item.impact].filter(Boolean).join(' — ')),
        instructions, brief, sourceId: extraction?.id, diagnosisId: diagnosis?.id,
      });
      setNotice('改写稿已存档。对照后可继续编辑，或采用到正文。');
    });
    return saved;
  };

  const evidenceButtons = (eventIds: string[]) => extraction?.events.filter(event => eventIds.includes(event.id))
    .map(event => <button key={event.id} className="btn small" type="button" onClick={() => showEvidence(event.id)}>证据 · {event.title}</button>);
  const editForm = (onSave: (draft: Edit, accept?: boolean) => void, allowAccept = false) => edit && (
    <div className="story-development-edit">
      <label>标题<input value={edit.title} onChange={event => setEdit({ ...edit, title: event.target.value })} /></label>
      <label>{edit.impact === undefined ? '事件经过' : '理由'}
        <textarea aria-label={edit.impact === undefined ? '事件经过' : '理由'} rows={3} value={edit.body} onChange={event => setEdit({ ...edit, body: event.target.value })} />
      </label>
      {edit.impact !== undefined && <label>后续影响
        <textarea rows={2} value={edit.impact} onChange={event => setEdit({ ...edit, impact: event.target.value })} />
      </label>}
      <div className="story-development-actions">
        <button className="btn primary small" type="button" disabled={active || !edit.title.trim() || !edit.body.trim()}
          onClick={() => onSave(edit)}>{edit.impact === undefined ? '保存事件修订' : '仅保存'}</button>
        {allowAccept && <button className="btn small primary" type="button" disabled={active || !edit.title.trim() || !edit.body.trim()}
          onClick={() => onSave(edit, true)}>保存并确认</button>}
        <button className="btn small" type="button" onClick={() => setEdit(undefined)}>取消编辑</button>
      </div>
    </div>
  );

  return (
    <section className="story-development" aria-label="故事开发">
      <header className="story-development-header">
        <div><h2>故事开发</h2><small>{chapter?.name} · {hasDraft ? '编辑中正文' : '已保存原文'} · {chapter?.content.length ?? 0} 字</small></div>
        <nav aria-label="故事开发阶段" className="dev-steps">
          {(['source', 'diagnosis', 'rewrite'] as const).map((key, index) =>
            <button key={key} type="button" aria-pressed={page === key} disabled={active}
              onClick={() => changePage(key)}><b>{index + 1}</b>
              {key === 'source' ? '原著拆解' : key === 'diagnosis' ? '诊断与改编' : '改写正文'}
              <small>{key === 'source' ? extraction?.events.length : key === 'diagnosis' ? diagnosis?.decisions.length : changes.length || ''}</small>
            </button>)}
        </nav>
        <button type="button" className="btn ghost" onClick={onClose}>{active ? '取消并返回' : '返回剧情解析'}</button>
      </header>
      {activity && <div className="story-development-status" role="status">
        <span>{activity}</span><button className="btn small" type="button" onClick={cancel}>取消请求</button>
      </div>}
      {notice && <div className="story-development-status" role="status">{notice}</div>}
      {error && <div className="story-development-status" role="alert">{error}</div>}
      {page === 'rewrite' ? <StoryRewritePanel
        key={[chapterId, extraction?.id, diagnosis?.id].join('/')} title={chapter?.name ?? '本章'}
        original={chapter?.content ?? ''} brief={brief} changes={changes} historical={Boolean(extraction && !current)}
        scenes={scenes} initialSceneId={initialSceneId} history={history} active={active} instructions={instructions} setInstructions={setInstructions}
        onDiagnosis={() => changePage('diagnosis')} onGenerate={generate}
        onRevise={(version, text, editingId) => {
          const revised = { ...version, id: editingId || createId('story-rewrite'), text, createdAt: Date.now() };
          if (!editingId) storeRewrite(revised);
          else patch(current => ({ ...current, rewrites: current.rewrites?.map(row => row.id === editingId ? revised : row) }));
          return revised.id;
        }}
        onAdopt={onAdopt}
      /> : <div className="story-development-grid">
        <aside className="card story-development-panel" aria-label="来源与创作边界">
          <details className="story-development-source" open={!compact || !extraction}>
            <summary>来源与创作边界</summary>
            <div className="story-development-source-body">
              <h3>来源章节</h3>
              <small>本章读取编辑区最新内容，其他章节读取已保存原文。</small>
              {chapters.length === 0 && <p className="faint">请先保存原文或导入章节。</p>}
              {chapters.map(chapter => <label className="check-row" key={chapter.id}>
                <input type="checkbox" checked={selectedIds.includes(chapter.id)} disabled={active || !chapter.content.trim()}
                  onChange={event => {
                    const chapterIds = event.target.checked ? [...selectedIds, chapter.id] : selectedIds.filter(id => id !== chapter.id);
                    setSelectedIds(chapterIds);
                    patch(current => ({ ...current, chapterIds }));
                  }} />
                <span>{chapter.name}{chapter.id === chapterId ? " · 本章" : ""}</span>
              </label>)}
              <button type="button" className="btn primary" disabled={active || !plan.batches.length}
                onClick={() => void extract()}>分析所选章节</button>
              <small className="faint">{plan.sources.length} 章 · {plan.batches.length} 次文本请求</small>
              <label className="story-development-edit">创作边界
                <textarea value={brief} disabled={active} rows={4} placeholder="例如，保留结局和人物立场，允许压缩重复过场。"
                  onChange={event => { const brief = event.target.value; patch(current => ({ ...current, brief, chapterIds: selectedIds })); }} />
              </label>
              {extraction && <label className="story-development-edit">拆解版本
                <select value={extraction.id} disabled={active} onChange={event => {
                  setSourceId(event.target.value); setDiagnosisId(''); resetSelection();
                }}>
                  {workspace?.extractions.map(item => <option key={item.id} value={item.id}>{stamp(item.createdAt)} · {item.events.length} 条 · {item.sources.map(ref => chapters.find(doc => doc.id === ref.sourceDocumentId)?.name).join("、")}</option>)}
                </select>
              </label>}
            </div>
          </details>
        </aside>
        <section className="card story-development-panel" aria-label={page === 'source' ? '拆解成果' : '故事诊断与改编建议'}>
          {extraction && !current && <p className="story-development-warning" role="status">来源已变化。可重新拆解，或去改写正文逐条选用旧建议。</p>}
          {page === 'source' ? <>
            <div className="dev-row"><h3>原著事件</h3>
              <button type="button" className="btn small primary" disabled={active || !extraction} onClick={() => changePage('diagnosis')}>下一步 · 诊断与改编</button>
            </div>
            {!extraction && <p className="faint">选择章节后开始拆解。</p>}
            {extraction?.events.map(event => <article className="story-development-item" key={event.id}>
              <small>{chapters.find(doc => doc.id === event.sourceDocumentId)?.name}{event.edited && ' · 已修订'}</small>
              <strong>{event.title}</strong>
              <p>{event.detail}</p>
              <div className="story-development-actions">
                <button className="btn small" type="button" onClick={() => showEvidence(event.id)}>
                  {event.evidence.sourceStart === undefined ? '查看待核对引文' : '回查原文'}
                </button>
                <button className="btn small" type="button" disabled={active || !current}
                  onClick={() => setEdit({ id: event.id, title: event.title, body: event.detail })}>编辑事件</button>
              </div>
              {edit?.id === event.id && editForm(draft => saveEvent(extraction, event, draft))}
            </article>)}
          </> : <>
            <div className="dev-row"><h3>故事诊断与改编</h3>
              {extraction && <button type="button" className="btn small" disabled={active} onClick={() => changePage('rewrite')}>查看改写清单 · {changes.length}</button>}
            </div>
            {!extraction && <button className="dev-link" type="button" onClick={() => changePage('source')}>先拆解本章，提取原著事件 →</button>}
            {extraction && current && <button className={diagnosis ? "btn small" : "btn primary"} type="button" disabled={active}
              onClick={() => void diagnose(extraction)}>{diagnosis ? "重新诊断并另存版本" : "诊断并提出改编建议"}</button>}
            {diagnosis && brief.trim() !== diagnosis.brief && <p className="story-development-warning">创作边界已修改，这份诊断使用的是旧设置。</p>}
            {diagnosis && <label className="story-development-edit">诊断版本
              <select value={diagnosis.id} disabled={active} onChange={event => { setDiagnosisId(event.target.value); resetSelection(); }}>
                {diagnoses.map((item, index) => <option key={item.id} value={item.id}>版本 {index + 1} · 已确认 {item.decisions.filter(row => row.status === 'accepted').length}/{item.decisions.length} · {stamp(item.createdAt)}</option>)}
              </select>
            </label>}
            {diagnosis && diagnosis.findings.length > 0 && <details className="dev-notes" open={!diagnosis.decisions.length}>
            <summary>诊断依据 · {diagnosis.findings.length} 条</summary>
            {diagnosis.findings.map(item => <article className="story-development-item" key={item.id}>
              <small>{storyFindingLabels[item.category]} · {item.origin === 'source_fact' ? '原文事实' : '基于资料的推断'}</small>
              <strong>{item.title}</strong><p>{item.detail}</p>
              <div className="story-development-actions">{evidenceButtons(item.eventIds)}
                <button className="btn small" type="button" disabled={active || !current} onClick={() => openDiscussion(item)}>追问诊断</button>
              </div>
            </article>)}
            </details>}
            {diagnosis && <div className="dev-filter">{(['all', 'pending', 'accepted', 'rejected'] as const).map(key =>
              <button type="button" key={key} aria-pressed={filter === key} disabled={active} onClick={() => setFilter(key)}>
                {{ all: '全部', pending: '待确认', accepted: '已确认', rejected: '已拒绝' }[key]} {diagnosis.decisions.filter(item => key === 'all' || item.status === key).length}
              </button>)}</div>}
            {diagnosis && filter !== 'all' && !diagnosis.decisions.some(item => item.status === filter) &&
              <p className="faint">此分类暂无建议。<button type="button" className="dev-link" onClick={() => setFilter('all')}>显示全部</button></p>}
            {diagnosis?.decisions.filter(item => filter === 'all' || item.status === filter).map(item => <article className="story-development-item" data-status={item.status} key={item.id}>
              <small>{storyDecisionLabels[item.action]} · {item.status === 'accepted' ? '已确认' : item.status === 'rejected' ? '已拒绝' : '待确认'}</small>
              <strong>{item.title}</strong><p>{item.rationale}</p>
              {item.impact && <p className="faint">后续影响 · {item.impact}</p>}
              {edit?.id !== item.id && <div className="story-development-actions">{evidenceButtons(item.eventIds)}
                <button className="btn small" type="button" disabled={active || !current}
                  onClick={() => setEdit({ id: item.id, title: item.title, body: item.rationale, impact: item.impact })}>编辑建议</button>
                <button className="btn small" type="button" disabled={active || !current} onClick={() => openDiscussion(item)}>追问建议</button>
                <button className="btn small primary" type="button" disabled={active || !current || item.status === 'accepted' || item.action === 'unresolved'}
                  onClick={() => reviseDecision(diagnosis, updateStoryDecision(item, { status: 'accepted' }))}>确认建议</button>
                <button className="btn small" type="button" disabled={active || !current || item.status === 'rejected'}
                  onClick={() => reviseDecision(diagnosis, updateStoryDecision(item, { status: 'rejected' }))}>拒绝建议</button>
              </div>}
              {edit?.id === item.id && editForm((draft, accept) => {
                const revised = updateStoryDecision(item, { title: draft.title.trim(), rationale: draft.body.trim(), impact: draft.impact?.trim() ?? '' });
                reviseDecision(diagnosis, accept ? { ...revised, status: 'accepted' } : revised);
              }, item.action !== 'unresolved')}
            </article>)}
          </>}
        </section>
        <aside className="card story-development-panel" aria-label="原文证据与追问" ref={evidencePanel}>
          <div className="dev-summary">
            <div className="dev-row"><h3>本章改写清单</h3><span className="dev-count">{changes.length} 项</span></div>
            {changes.map(item => <p key={item.id}>{item.action} · {item.title}</p>)}
            <small>{pending ? pending + ' 条待确认。' : ''}只有已确认的建议和手动修订的事件可选。确认后还需生成并采用改写稿。</small>
            <button type="button" className="btn primary" disabled={active || !chapter?.content.trim()} onClick={() => changePage('rewrite')}>去改写正文 →</button>
          </div>
          <h3>原文证据</h3>
          {pickedEvent ? anchored ? <>
            <strong>{anchored.chapter.name}</strong>
            <blockquote>{anchored.before}<mark>{anchored.quote}</mark>{anchored.after}</blockquote>
          </> : <>
            <span className="story-development-warning">该引文未能在当前原文中确定位置。</span>
            {pickedEvent.evidence.quote && <blockquote>{pickedEvent.evidence.quote}</blockquote>}
          </> : <p className="faint">点击事件或诊断里的证据查看原文。</p>}
          {discussion && extraction && diagnosis && <>
            <div className="story-development-actions">
              <h3>追问 · {discussion.title}</h3>
              <button type="button" className="btn small" disabled={active} onClick={() => setDiscussion(undefined)}>关闭追问</button>
            </div>
            {discussion.messages.map((message, index) => <article className="story-development-item" key={index}>
              <strong>{message.question}</strong><p>{message.answer}</p>
              <button type="button" className="dev-link" disabled={active} onClick={() => {
                setInstructions(previous => [previous, message.answer].filter(Boolean).join('\n')); changePage('rewrite');
              }}>带入修改要求 →</button>
            </article>)}
            {liveAnswer && <p className="story-development-live">{liveAnswer}</p>}
            <label className="story-development-edit">你的问题
              <textarea rows={3} value={question} disabled={active || !current} onChange={event => setQuestion(event.target.value)} />
            </label>
            <button className="btn primary" type="button" disabled={active || !current || !question.trim()}
              onClick={() => void discuss(extraction, diagnosis, discussion)}>发送追问</button>
          </>}
        </aside>
      </div>}
    </section>
  );
}
