import { useState } from 'react';
import { ArrowRight, History, WandSparkles } from 'lucide-react';
import type { chapterChanges } from '../storyDirector/model';
import type { Scene } from '../types';
import type { StoryRewrite } from '../storyDirector/types';

type Changes = ReturnType<typeof chapterChanges>;
type Props = {
  title: string; original: string; brief: string; changes: Changes; historical: boolean;
  scenes: Scene[]; initialSceneId: string;
  history: StoryRewrite[]; active: boolean; instructions: string; setInstructions: (value: string) => void;
  onGenerate: (items: Changes) => Promise<StoryRewrite | undefined>;
  onRevise: (version: StoryRewrite, text: string, editingId?: string) => string;
  onAdopt: (text: string) => void; onDiagnosis: () => void;
};

const versionName = (version: StoryRewrite, index: number) => '稿 ' + (index + 1) + ' · ' +
  new Date(version.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function StoryRewritePanel(props: Props) {
  const { title, original, changes, history, historical, active } = props;
  const [selection, setSelection] = useState(() => historical ? [] : changes.map(item => item.id));
  const [sceneIds, setSceneIds] = useState<string[]>(() => props.initialSceneId ? [props.initialSceneId] : []);
  const sceneChanges = props.scenes.filter(scene => sceneIds.includes(scene.id)).map(scene => ({
    id: 'scene-' + scene.id, action: '场景修订', title: scene.title, rationale: scene.content, impact: '', anchors: [scene.title],
  }));
  const [previewId, setPreviewId] = useState(history[history.length - 1]?.id);
  const preview = history.find(row => row.id === previewId);
  const [editingId, setEditingId] = useState<string>();
  const text = preview?.text ?? '';
  const selected = changes.filter(item => selection.includes(item.id));
  const canGenerate = Boolean(original.trim() && (selected.length || sceneChanges.length || props.instructions.trim() || props.brief.trim()));
  const switchVersion = (id: string) => {
    setPreviewId(id);
    setEditingId(undefined);
  };
  const generate = async () => {
    const result = await props.onGenerate([...selected, ...sceneChanges]);
    if (result) {
      switchVersion(result.id);
      requestAnimationFrame(() => document.querySelector('.rewrite-compare')?.scrollIntoView({ block: 'nearest' }));
    }
  };
  return <div className="story-development-grid rewrite-grid">
    <aside className="card story-development-panel rewrite-plan">
      <div className="dev-row"><h3>本次改动</h3><span className="dev-count">已选 {selected.length} / {changes.length}</span></div>
      {historical && changes.length > 0 && <p className="story-development-warning">正文已变更。以下是旧版决定，请勾选仍适用的条目。</p>}
      {changes.length > 0 ? <>
        <div className="dev-row">
          <button type="button" className="dev-link" disabled={active} onClick={() => setSelection(selected.length === changes.length ? [] : changes.map(item => item.id))}>
            {selected.length === changes.length ? '取消全选' : historical ? '选用全部旧建议' : '全选'}</button>
          <button type="button" className="dev-link" disabled={active} onClick={props.onDiagnosis}>查看诊断</button>
        </div>
        {changes.map(item => <label key={item.id} className="rewrite-choice">
          <input type="checkbox" disabled={active} checked={selection.includes(item.id)}
            onChange={event => setSelection(event.target.checked ? [...selection, item.id] : selection.filter(id => id !== item.id))} />
          <span><strong>{item.action} · {item.title}</strong><span>{item.rationale}</span>
            {item.impact && <small>影响 · {item.impact}</small>}</span>
        </label>)}
      </> : <p className="faint">还没有本章的确认建议。可以直接写修改要求，或先拆解、诊断。</p>}
      {props.scenes.length > 0 && <details open={Boolean(props.initialSceneId)} className="dev-notes">
        <summary>带入本章场景 · 已选 {sceneChanges.length} / {props.scenes.length}</summary>
        {props.scenes.map(scene => <label className="rewrite-choice" key={scene.id}>
          <input type="checkbox" disabled={active} checked={sceneIds.includes(scene.id)} onChange={event =>
            setSceneIds(event.target.checked ? [...sceneIds, scene.id] : sceneIds.filter(id => id !== scene.id))} />
          <span><strong>{scene.title}{scene.sourceStale && ' · 旧版场景'}</strong><span className="rewrite-scene-content">{scene.content}</span></span>
        </label>)}
      </details>}
      {props.brief.trim() && <details className="dev-notes"><summary>创作边界 · 随稿发送</summary><p>{props.brief}</p></details>}
      <label className="story-development-edit">本次修改要求
        <textarea aria-label="本次修改要求" value={props.instructions} disabled={active} rows={5} placeholder="例如，保留开场对白，把信封的来历放到结尾揭晓。"
          onChange={event => props.setInstructions(event.target.value)} />
      </label>
      <small className="faint">{!original.trim() ? '请先返回剧情解析，填写本章正文。' : !canGenerate
        ? '请勾选改动、场景或填写修改要求。' : '基于当前正文生成新稿，采用前不会替换正文。'}</small>
      <button className="btn primary" type="button" disabled={active || !canGenerate} onClick={() => void generate()}>
        <WandSparkles size={15} />{active ? '正在改写…' : '生成改写稿'}</button>
    </aside>
    <section className="card story-development-panel rewrite-compare">
      <div className="dev-row">
        <h3>{title} · 稿件对照</h3>
        {history.length > 0 && <label className="dev-history"><History size={14} />改写记录
          <select aria-label="改写记录" disabled={active} value={previewId} onChange={event => switchVersion(event.target.value)}>
            {history.map((item, index) => <option key={item.id} value={item.id}>{versionName(item, index)}</option>)}
          </select></label>}
      </div>
      {preview && <details className="dev-notes">
        <summary>这份稿的依据 · {preview.changes.length} 项改动{preview.before !== original ? ' · 底稿与现正文不同' : ''}</summary>
        {preview.changes.map((line, index) => <p key={index}>{line}</p>)}
        {preview.brief && <p>创作边界 · {preview.brief}</p>}
        {preview.instructions && <p>修改要求 · {preview.instructions}</p>}
        {preview.before !== original && <details><summary>生成时的底稿</summary><p>{preview.before}</p></details>}
      </details>}
      <div className="rewrite-columns">
        <label>当前正文 · {original.length} 字<textarea readOnly value={original} placeholder="请先在原文页输入本章内容" /></label>
        <label>改写稿 · {text.length} 字{editingId ? ' · 修订自动保存' : preview ? ' · 已存档' : ''}
          <textarea aria-label="改写稿正文" value={text} readOnly={!preview || active}
            onChange={event => {
              if (!preview) return;
              const id = props.onRevise(preview, event.target.value, editingId);
              setPreviewId(id);
              setEditingId(id);
            }} placeholder="生成后可在这里直接修改。确认采用后，正文编辑区会使用这份稿件。" /></label>
      </div>
      <div className="dev-row">
        <small>{preview && text === original ? '当前正文已与这份稿一致。' : '采用后可还原，保存或解析时才会更新章节原文。'}</small>
        <div className="story-development-actions">
          {preview && original === text && preview.before !== text && <button className="btn" type="button" disabled={active}
            onClick={() => props.onAdopt(preview.before)}>恢复该稿底稿</button>}
          <button className="btn primary" type="button" disabled={active || !text.trim() || original === text}
            onClick={() => props.onAdopt(text)}>
            采用到正文<ArrowRight size={14} /></button>
        </div>
      </div>
    </section>
  </div>;
}
