import { useState } from "react";

export function PhoneStoryStep({
  storyInput, setStoryInput, busy, storyExpansionBusy, analysisNsfwEnabled, onAnalysisNsfwChange,
  onAnalyze, onSave, onOptimize, canRestore, onRestore, onClear, onEntities, onScenes, onDevelopment, onRewrite, rewriteLabel,
}: {
  storyInput: string;
  setStoryInput: (value: string) => void;
  busy: boolean;
  storyExpansionBusy: boolean;
  analysisNsfwEnabled: boolean;
  onAnalysisNsfwChange: (enabled: boolean) => void;
  onAnalyze: () => void;
  onSave: () => void;
  onOptimize: () => void;
  canRestore: boolean;
  onRestore: () => void;
  onClear: () => void;
  onEntities: () => void;
  onScenes: () => void;
  onDevelopment: () => void;
  onRewrite: () => void;
  rewriteLabel: string;
}) {
  const [more, setMore] = useState(false);
  const blocked = !storyInput.trim() || busy || storyExpansionBusy;
  return (
    <div className="phone-step">
      <textarea className="phone-prompt-editor" aria-label="剧情原文" value={storyInput} onChange={(event) => setStoryInput(event.target.value)} placeholder="粘贴章节或一句话剧情" />
      <button type="button" className="btn rewrite-entry" onClick={onRewrite} disabled={busy || storyExpansionBusy}>
        {rewriteLabel === "改写正文" ? rewriteLabel : "改写正文 · " + rewriteLabel}
      </button>
      <label className="check-row">
        <input type="checkbox" checked={analysisNsfwEnabled} disabled={busy}
          onChange={(event) => onAnalysisNsfwChange(event.target.checked)} />
        <span>NSFW 解析</span>
      </label>
      <button type="button" className="phone-primary" disabled={blocked} onClick={onAnalyze}>{busy ? "解析中…" : "解析并补全"}</button>
      <div className="phone-secondary-row">
        <button type="button" onClick={onSave}>保存原文</button>
        <button type="button" disabled={busy || storyExpansionBusy} onClick={onDevelopment}>故事开发</button>
        <button type="button" aria-expanded={more} onClick={() => setMore((open) => !open)}>更多</button>
      </div>
      {more && <div className="phone-more-panel">
        <button type="button" disabled={blocked} onClick={onOptimize}>{storyExpansionBusy ? "转化中…" : "AI画面描述转化"}</button>
        {canRestore && <button type="button" onClick={onRestore}>还原处理前文本</button>}
        <button type="button" onClick={onClear}>清空</button>
        <button type="button" onClick={onEntities}>实体资料</button>
        <button type="button" onClick={onScenes}>场景管理</button>
      </div>}
    </div>
  );
}
