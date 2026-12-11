import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, Film, FolderOpen, GripVertical,
  ListVideo, MonitorPlay, Plus, Redo2, ScanLine, Scissors, Trash2, Undo2, Upload, X,
} from "lucide-react";
import {
  changeSelection, formatTimecode, mergeShots, moveSelection, orderedSelection, parseTimecode, selectSourceRange,
  shiftShotBoundary, sourceFrameTime, splitSourceAt, trimSelection,
} from "../shotWorkshopModel";
import type { Shot, ShotDetectionSettings, ShotExport, ShotSelection, ShotWorkshopBridge } from "../shotWorkshopTypes";
import { ShotDetectionControls, ShotDuration, ShotTaskStatus, ShotTimeline } from "./ShotWorkshopControls";
import ShotWorkshopLibrary from "./ShotWorkshopLibrary";
import ShotWorkshopPreview from "./ShotWorkshopPreview";
import type { ShotPreviewHandle, ShotPreviewRequest } from "./ShotWorkshopPreview";
import { useShotWorkshopProject } from "./useShotWorkshopProject";
import "./ShotWorkshop.css";

interface ShotWorkshopProps { projectId: string; onAddAsset: (asset: ShotExport) => void }

const defaultSettings: ShotDetectionSettings = { detector: "adaptive", threshold: 3, minContent: 15, minShotUs: 500_000, downscale: "auto" };
const newId = () => globalThis.crypto.randomUUID();
const noShots: Shot[] = [];
const noSelection: ShotSelection[] = [];
const noPreview: ShotPreviewRequest = { mode: "source", clips: [] };
const tabs = [
  { id: "library", label: "镜头库", icon: Film },
  { id: "preview", label: "预览", icon: MonitorPlay },
  { id: "sequence", label: "选片序列", icon: ListVideo },
] as const;

function shotLabel(shot: Shot) {
  return `镜头 #${String(shot.index).padStart(3, "0")}`;
}

function frameRateDisplay(value: string) {
  const [numerator, denominator = "1"] = value.split("/").map(Number);
  const rate = numerator / Number(denominator);
  return Number.isFinite(rate) && rate > 0 ? String(Number(rate.toFixed(3))) : value;
}

function SelectionTrim({ item, shot, preview, disabled, onSave }: {
  item: ShotSelection; shot: Shot; preview: React.RefObject<ShotPreviewHandle>; disabled: boolean;
  onSave: (item: ShotSelection) => void;
}) {
  const [inTime, setInTime] = useState(formatTimecode(item.inUs, 6));
  const [outTime, setOutTime] = useState(formatTimecode(item.outUs, 6));
  const [error, setError] = useState("");
  const inUs = parseTimecode(inTime);
  const outUs = parseTimecode(outTime);
  const draftDuration = inUs !== undefined && outUs !== undefined &&
    inUs >= shot.startUs && outUs <= shot.endUs && outUs > inUs ? outUs - inUs : undefined;

  function usePlayhead(setPoint: (value: string) => void) {
    const position = preview.current?.position();
    if (position !== undefined) setPoint(formatTimecode(position, 6));
  }

  return (
    <form className="sw-trim" onSubmit={event => {
      event.preventDefault();
      try {
        const next = trimSelection(item, shot, inUs ?? NaN, outUs ?? NaN);
        setError("");
        onSave(next);
      } catch (value) {
        if (value instanceof Error) setError(value.message);
      }
    }}>
      <div className="sw-field-grid">
        <label>选片入点<input value={inTime} onChange={event => setInTime(event.target.value)} disabled={disabled} /></label>
        <label>选片出点<input value={outTime} onChange={event => setOutTime(event.target.value)} disabled={disabled} /></label>
      </div>
      <div className="sw-buttons">
        <button type="button" disabled={disabled} onClick={() => usePlayhead(setInTime)}>当前帧为入点</button>
        <button type="button" disabled={disabled} onClick={() => usePlayhead(setOutTime)}>当前帧为出点</button>
        <button type="submit" disabled={disabled}>应用入出点</button>
        <ShotDuration label="修剪后时长" durationUs={draftDuration} />
      </div>
      {error && <p className="sw-inline-error" role="alert">{error}</p>}
    </form>
  );
}

function BoundaryCorrection({ shot, hasPrevious, hasNext, disabled, onApply }: {
  shot: Shot; hasPrevious: boolean; hasNext: boolean; disabled: boolean;
  onApply: (edge: "in" | "out", point: number) => void;
}) {
  const [edge, setEdge] = useState<"in" | "out">(hasNext ? "out" : "in");
  const initialTime = (boundary: "in" | "out") => formatTimecode(boundary === "in" ? shot.startUs : shot.endUs, 6);
  const [time, setTime] = useState(initialTime(edge));
  const candidate = parseTimecode(time);
  return (
    <details className="sw-details">
      <summary>校正镜头边界</summary>
      <form className="sw-buttons" onSubmit={event => {
        event.preventDefault();
        if (candidate !== undefined) onApply(edge, candidate);
      }}>
        <select aria-label="要校正的原片边界" value={edge} disabled={disabled} onChange={event => {
          const boundary = event.target.value === "in" ? "in" : "out";
          setEdge(boundary);
          setTime(initialTime(boundary));
        }}>
          {hasPrevious && <option value="in">与前镜头的切点</option>}
          {hasNext && <option value="out">与后镜头的切点</option>}
        </select>
        <input aria-label="新切点时间" value={time} onChange={event => setTime(event.target.value)} disabled={disabled} />
        <button type="submit" disabled={disabled || candidate === undefined}>应用切点</button>
      </form>
    </details>
  );
}

function ShotWorkshopDesktop({ projectId, bridge, onAddAsset }: ShotWorkshopProps & { bridge: ShotWorkshopBridge }) {
  const project = useShotWorkshopProject(projectId, bridge);
  const { state, pending, error, publish, run, save } = project;
  const source = state?.source;
  const shots = state?.shots ?? noShots;
  const selection = state?.selection ?? noSelection;
  const job = state?.job;
  const jobIsActive = job?.status === "queued" || job?.status === "running";
  const editDisabled = pending || Boolean(state?.sourceWarning) || (jobIsActive && ["import", "proxy"].includes(job.kind));
  const [tab, setTab] = useState<(typeof tabs)[number]["id"]>("library");
  const [settingsDraft, setSettings] = useState<ShotDetectionSettings>();
  const [confirming, setConfirming] = useState<"replace" | "detect">();
  const [activeShotId, setActiveShotId] = useState<string>();
  const [requestedPreview, setPreview] = useState<ShotPreviewRequest>();
  const [previewExport, setPreviewExport] = useState<ShotExport>();
  const [timelinePosition, setTimelinePosition] = useState(0);
  const [rangeOpen, setRangeOpen] = useState(false);
  const [range, setRange] = useState<{ inUs?: number; outUs?: number }>({});
  const rangeDuration = range.inUs !== undefined && range.outUs !== undefined && range.outUs > range.inUs
    ? range.outUs - range.inUs : undefined;
  const [audioChoice, setAudioChoice] = useState<number | null>();
  const [quality, setQuality] = useState<"high" | "standard">("high");
  const [cacheEpoch, setCacheEpoch] = useState(0);
  const [removedIds, setRemovedIds] = useState<Set<string>>(new Set());
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState("");
  const player = useRef<ShotPreviewHandle>(null);
  const settingsForm = useRef<HTMLFormElement>(null);
  const dragged = useRef<string>();
  const settings = settingsDraft ?? state?.settings ?? defaultSettings;
  const byId = useMemo(() => new Map(shots.map(shot => [shot.id, shot])), [shots]);
  const checkedIds = useMemo(() => new Set(selection.map(item => item.shotId)), [selection]);
  const sorted = useMemo(() => orderedSelection(selection, state?.orderMode ?? "source"), [selection, state?.orderMode]);
  const focused = activeShotId ? byId.get(activeShotId) : undefined;
  const selectedFocus = focused && selection.find(item => item.shotId === focused.id);
  const totalUs = sorted.reduce((sum, item) => sum + item.outUs - item.inUs, 0);
  const focusedIndex = focused ? shots.indexOf(focused) : -1;
  const sourceDuration = source?.durationUs ?? 0;
  const originalPreview = useMemo<ShotPreviewRequest>(() => sourceDuration ? {
    mode: "source", clips: [{ startUs: 0, endUs: sourceDuration, label: "原片" }],
  } : noPreview, [sourceDuration]);
  const preview = requestedPreview ?? originalPreview;
  const markedCount = sorted.filter(item => removedIds.has(item.id)).length;

  useEffect(() => {
    setActiveShotId(undefined);
    setPreview(undefined);
    setPreviewExport(undefined);
    setTimelinePosition(0);
    setRangeOpen(false);
    setRange({});
    setAudioChoice(undefined);
    setRemovedIds(new Set());
  }, [source?.id, source?.fingerprint]);

  useEffect(() => {
    if (activeShotId && !byId.has(activeShotId)) {
      setActiveShotId(undefined);
      setPreview(undefined);
      setTimelinePosition(0);
    }
  }, [activeShotId, byId]);

  const openShot = useCallback((shot: Shot, autoplay: boolean, positionUs = shot.startUs) => {
    setActiveShotId(shot.id);
    setTimelinePosition(positionUs);
    setPreviewExport(undefined);
    setPreview({ mode: "shot", clips: [{ ...shot, label: shotLabel(shot) }], autoplay, positionUs });
    setTab("preview");
  }, []);

  function locate(positionUs: number) {
    const shot = shots.find(item => item.startUs <= positionUs && positionUs < item.endUs);
    if (shot) openShot(shot, false, positionUs);
    else {
      setPreviewExport(undefined);
      setTimelinePosition(positionUs);
      setPreview({ ...originalPreview, positionUs });
      setTab("preview");
    }
  }

  const change = useCallback((targets: Shot[], checked: boolean | "invert") => {
    void save(before => {
      if (checked !== "invert") return { selection: changeSelection(before.selection, targets, checked, newId) };
      const ids = new Set(before.selection.map(item => item.shotId));
      const add = targets.filter(shot => !ids.has(shot.id));
      const remove = targets.filter(shot => ids.has(shot.id));
      return { selection: changeSelection(changeSelection(before.selection, remove, false, newId), add, true, newId) };
    });
  }, [save]);

  const clearSelection = useCallback(() => { void save(() => ({ selection: [] })); }, [save]);

  function chooseSource(relink = false) {
    setConfirming(undefined);
    setNotice("");
    player.current?.pause();
    void run(() => bridge.chooseSource(projectId, relink));
  }

  function detect(force = false) {
    if (!settingsForm.current?.checkValidity()) {
      settingsForm.current?.closest("details")?.setAttribute("open", "");
      settingsForm.current?.reportValidity();
      return;
    }
    if (shots.length && !force) {
      setConfirming("detect");
      return;
    }
    setConfirming(undefined);
    const submitted = { ...settings, minContent: Number.isFinite(settings.minContent) ? settings.minContent : defaultSettings.minContent };
    void run(() => bridge.detect(projectId, submitted));
  }

  function toggleOriginal() {
    setActiveShotId(undefined);
    setPreviewExport(undefined);
    setPreview(undefined);
    setTimelinePosition(0);
  }

  function splitAtPlayhead() {
    const position = player.current?.position();
    if (!source || position === undefined) return;
    const cut = sourceFrameTime(source, position);
    player.current?.pause();
    void save(before => splitSourceAt(source, before.shots, before.selection, cut, newId)).then(next => {
      if (!next) return;
      const shot = next.shots.find(item => item.startUs === cut);
      if (preview.mode === "shot" && shot) openShot(shot, false, cut);
      else {
        setTimelinePosition(cut);
        setPreview({ ...originalPreview, positionUs: cut });
      }
    });
  }

  function markRange(edge: "inUs" | "outUs") {
    const position = player.current?.position();
    if (!source || position === undefined) return;
    player.current?.pause();
    project.setError("");
    setRange(value => ({ ...value, [edge]: sourceFrameTime(source, position) }));
  }

  function addMarkedRange() {
    const { inUs, outUs } = range;
    if (!source || inUs === undefined || outUs === undefined) return;
    void save(before => selectSourceRange(source, before.shots, before.selection, inUs, outUs, newId)).then(next => {
      if (!next) return;
      setRange({});
      setNotice("截取范围已加入选片序列。");
      setActiveShotId(undefined);
      setTimelinePosition(outUs);
      setPreview({ ...originalPreview, positionUs: outUs });
    });
  }

  function playSequence() {
    if (!sorted.length || state?.sourceWarning) return;
    setPreviewExport(undefined);
    setPreview({
      mode: "sequence", autoplay: true,
      clips: sorted.map(item => ({
        startUs: item.inUs, endUs: item.outUs, label: byId.has(item.shotId) ? shotLabel(byId.get(item.shotId)!) : "选片",
      })),
    });
    setTab("preview");
  }

  function move(itemId: string, targetId: string) {
    void save(before => ({ selection: moveSelection(before.selection, itemId, targetId) }));
  }

  function showExport(asset: ShotExport) {
    setPreviewExport(asset);
    setPreview({ mode: "export", clips: [{ startUs: 0, endUs: asset.durationUs, label: asset.fileName }], autoplay: true });
    setTab("preview");
  }

  function exportVideo() {
    if (!state || !sorted.length) return;
    setNotice("");
    void run(() => bridge.export(projectId, { revision: state.revision, audioIndex: audioChoice, quality }));
  }

  function removeMarked() {
    void save(before => ({ selection: before.selection.filter(item => !removedIds.has(item.id)) }));
    setRemovedIds(new Set());
  }

  if (!state) return (
    <section className="shot-workshop">
      <h2>镜头工坊</h2>
      {error ? <div className="sw-notice" role="alert">{error}<button type="button" disabled={pending}
        onClick={() => void run(project.reload)}>重试加载</button></div> : <p role="status">正在读取项目选片…</p>}
    </section>
  );

  return (
    <section className="shot-workshop" onKeyDown={event => {
      const element = event.target as HTMLElement;
      if (event.defaultPrevented || element.closest("input, textarea, select, button, summary, [contenteditable]")) return;
      if (event.key === " " && source) {
        event.preventDefault();
        player.current?.toggle();
      }
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        const next = shots[focusedIndex + (event.key === "ArrowRight" ? 1 : -1)];
        if (next) { event.preventDefault(); openShot(next, false); }
      }
      if (!editDisabled && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) void project.redo();
        else void project.undo();
      }
    }} tabIndex={0} aria-label="镜头工坊">
      <header className="sw-header">
        <div className="sw-header-information">
          <div className="sw-heading">
            <div className="sw-heading-icon"><Scissors size={22} /></div>
            <h2>镜头工坊</h2>
          </div>
          {source ? (
            <div className="sw-source">
              <strong title={source.name}>{source.name}</strong>
              <span className="sw-time">{formatTimecode(source.durationUs)}</span>
              <span>{source.width} × {source.height}</span>
              {source.frameRate && <span title={`原片帧率 ${source.frameRate}`}>{frameRateDisplay(source.frameRate)} fps</span>}
              <span>{source.audioStreams.length ? `${source.audioStreams.length} 条音轨` : "无音轨"}</span>
            </div>
          ) : <p>导入本地视频，拆镜、选片并合并导出。</p>}
        </div>
        <div className="sw-header-actions">
          <div className="sw-buttons">
            <button type="button" disabled={pending || jobIsActive} onClick={() => source ? setConfirming("replace") : chooseSource()}>
              <Upload size={15} />{source ? "更换原片" : "导入原片"}
            </button>
            <button type="button" disabled={!source || Boolean(state.sourceWarning) || pending || jobIsActive} onClick={() => detect()}>
              <ScanLine size={16} />自动拆镜
            </button>
            <ShotDetectionControls value={settings} onChange={setSettings} disabled={pending || jobIsActive} formRef={settingsForm}>
              {source && (
                <button type="button" disabled={pending || jobIsActive} onClick={() => {
                  void run(async () => { publish(await bridge.clearCache(projectId)); setCacheEpoch(value => value + 1); setNotice("封面与预览代理缓存已清理。"); });
                }}><Trash2 size={14} />清理缓存</button>
              )}
            </ShotDetectionControls>
            <button type="button" className="sw-primary" disabled={!sorted.length || Boolean(state.sourceWarning) || pending || jobIsActive} onClick={exportVideo}>
              <Download size={16} />导出新视频
            </button>
          </div>
        </div>
      </header>

      {confirming && (
        <div className="sw-notice" role="alert">
          <span>{confirming === "replace" ? "更换原片会重置当前镜头与选片。"
            : "重新拆镜会更新自动识别的边界。手动切点和手动剪辑中的选片会保留。"}</span>
          <div className="sw-buttons">
            <button type="button" onClick={() => setConfirming(undefined)}>返回</button>
            <button type="button" className="sw-primary" disabled={pending || jobIsActive}
              onClick={() => confirming === "replace" ? chooseSource() : detect(true)}>
              {confirming === "replace" ? "选择新原片" : "开始重新拆镜"}
            </button>
          </div>
        </div>
      )}
      {state.sourceWarning && (
        <div role="alert" className="sw-notice">
          <span>{state.sourceWarning}</span><button type="button" disabled={pending || jobIsActive} onClick={() => chooseSource(true)}><FolderOpen size={15} />重新关联</button>
        </div>
      )}
      {state.dependencyWarning && <div className="sw-notice" role="status">{state.dependencyWarning}</div>}
      {source?.warnings?.map(warning => <div className="sw-notice" role="status" key={warning}>{warning}</div>)}
      {error && <div className="sw-notice sw-error" role="alert"><span>{error}</span><button type="button" aria-label="关闭错误提示" onClick={() => project.setError("")}><X size={14} /></button></div>}
      {notice && <div className="sw-notice" role="status"><span>{notice}</span><button type="button" aria-label="关闭提示" onClick={() => setNotice("")}><X size={14} /></button></div>}
      {job && <ShotTaskStatus job={job} cancelling={pending} onCancel={() => void run(() => bridge.cancel(projectId, job.id))} />}

      <nav className="sw-tabs" aria-label="镜头工坊视图">
        {tabs.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
          <Icon size={15} />{label}{id === "sequence" && sorted.length ? `（${sorted.length}）` : ""}
        </button>)}
      </nav>

      <div className="sw-columns" data-tab={tab}>
        <section className="sw-panel sw-library" aria-label="镜头库">
          <ShotWorkshopLibrary bridge={bridge} projectId={projectId} detectionRevision={state.detectionRevision}
            cacheEpoch={cacheEpoch} shots={shots} activeShotId={activeShotId} checkedIds={checkedIds} disabled={editDisabled}
            onOpen={openShot} onChange={change} onClear={clearSelection} />
        </section>

        <section className="sw-panel sw-preview-panel" aria-label="视频预览">
          <div className="sw-panel-heading"><h3>预览</h3>{source && preview.mode !== "source" && <button type="button" onClick={toggleOriginal}>查看原片</button>}</div>
          <ShotWorkshopPreview ref={player} url={previewExport?.previewUrl ?? (state.sourceWarning ? undefined : source?.previewUrl)}
            request={preview} canProxy={Boolean(source && !state.sourceWarning && !previewExport && !pending && !jobIsActive)}
            selectedDurationUs={selectedFocus && selectedFocus.outUs - selectedFocus.inUs}
            onProxy={() => void run(() => bridge.proxy(projectId))}
            editingActions={source && ["source", "shot"].includes(preview.mode) && <>
              <button type="button" aria-label="在当前帧拆分" title="在当前帧拆分" disabled={editDisabled} onClick={splitAtPlayhead}>
                <Scissors size={14} />拆分
              </button>
              <button type="button" aria-expanded={rangeOpen} disabled={editDisabled} onClick={() => setRangeOpen(open => !open)}>截取</button>
            </>}
            rangeControls={rangeOpen && ["source", "shot"].includes(preview.mode) &&
              <div className="sw-range-tools sw-buttons" role="group" aria-label="截取原片范围">
                <button type="button" disabled={editDisabled} onClick={() => markRange("inUs")}>设为入点{range.inUs !== undefined && <span className="sw-time">{formatTimecode(range.inUs)}</span>}</button>
                <button type="button" disabled={editDisabled} onClick={() => markRange("outUs")}>设为出点{range.outUs !== undefined && <span className="sw-time">{formatTimecode(range.outUs)}</span>}</button>
                <ShotDuration label="截取时长" durationUs={rangeDuration} />
                <button type="button" className="sw-primary" disabled={editDisabled || range.inUs === undefined || range.outUs === undefined}
                  onClick={addMarkedRange}>截取并加入选片</button>
              </div>}
          />
          {(shots.length > 0 || project.canUndo || project.canRedo) && (
            <div className="sw-edit">
              <div className="sw-buttons">
                <button type="button" disabled={focusedIndex <= 0} onClick={() => openShot(shots[focusedIndex - 1], false)}><ChevronLeft size={15} />前镜头</button>
                <button type="button" disabled={focusedIndex + 1 >= shots.length} onClick={() => openShot(shots[focusedIndex + 1], false)}>后镜头<ChevronRight size={15} /></button>
                <button type="button" title="撤销（Ctrl+Z）" aria-label="撤销" disabled={editDisabled || !project.canUndo}
                  onClick={() => void project.undo()}><Undo2 size={15} /></button>
                <button type="button" title="重做（Ctrl+Shift+Z）" aria-label="重做" disabled={editDisabled || !project.canRedo}
                  onClick={() => void project.redo()}><Redo2 size={15} /></button>
              </div>
              {focused && preview.mode === "shot" && (
                <>
                  <div className="sw-buttons">
                    <button type="button" disabled={editDisabled || focusedIndex + 1 >= shots.length} onClick={() => {
                      player.current?.pause();
                      void save(before => mergeShots(before.shots, before.selection, before.orderMode, focused.id, newId)).then(next => {
                        const shot = next?.shots.find(item => item.startUs === focused.startUs);
                        if (shot) openShot(shot, false);
                      });
                    }}>与后镜头合并</button>
                  </div>
                  {shots.length > 1 && <BoundaryCorrection key={focused.id} shot={focused} hasPrevious={focusedIndex > 0}
                    hasNext={focusedIndex + 1 < shots.length} disabled={editDisabled || Boolean(state.sourceWarning)} onApply={(edge, point) => {
                      player.current?.pause();
                      void save(before => shiftShotBoundary(before.shots, before.selection,
                        edge === "in" ? before.shots[focusedIndex - 1].id : focused.id, point, newId)).then(next => {
                        const shot = next?.shots[focusedIndex];
                        if (shot) openShot(shot, false);
                      });
                    }} />}
                  {selectedFocus ? <SelectionTrim key={`${selectedFocus.id}:${selectedFocus.inUs}:${selectedFocus.outUs}`} item={selectedFocus}
                    shot={focused} preview={player} disabled={editDisabled} onSave={item => {
                      void save(before => ({ selection: before.selection.map(existing => existing.id === item.id ? item : existing) }));
                    }} /> : <button type="button" disabled={editDisabled} onClick={() => change([focused], true)}><Plus size={14} />加入选片序列</button>}
                </>
              )}
            </div>
          )}
          {source && !state.sourceWarning && <ShotTimeline shots={shots} checked={checkedIds} focused={focused}
            durationUs={source.durationUs} positionUs={timelinePosition} onSeek={locate} />}
        </section>

        <section className="sw-panel sw-sequence" aria-label="选片序列">
          <div className="sw-panel-heading"><h3>选片序列</h3><span>{sorted.length} 个 · 合计 <output className="sw-time" aria-label="选片合计时长">{formatTimecode(totalUs)}</output></span></div>
          <div className="sw-sequence-tools">
            <div className="sw-control-row">
              <select aria-label="导出顺序" value={state.orderMode} disabled={editDisabled} onChange={event => {
                const orderMode = event.target.value === "custom" ? "custom" : "source";
                void save(() => ({ orderMode }));
              }}><option value="source">原片顺序</option><option value="custom">自定义排序</option></select>
              <button type="button" disabled={!sorted.length || Boolean(state.sourceWarning)} onClick={playSequence}>
                <MonitorPlay size={15} />预览成片
              </button>
            </div>
            {sorted.length > 0 && <button type="button" disabled={!markedCount || editDisabled} onClick={removeMarked}>
              <Trash2 size={14} />批量移除{markedCount ? `（${markedCount}）` : ""}
            </button>}
          </div>
          <div className="sw-sequence-scroll">
            {sorted.length ? <ol className="sw-sequence-list">
              {sorted.map((item, index) => {
                const shot = byId.get(item.shotId);
                const reorderable = state.orderMode === "custom" && !editDisabled;
                const label = shot ? shotLabel(shot) : "选片";
                return (
                  <li key={item.id} className="sw-sequence-item" data-current={item.shotId === activeShotId}
                    draggable={reorderable} onDragStart={event => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", item.id);
                      dragged.current = item.id;
                    }} onDragEnd={() => { dragged.current = undefined; }}
                    onDragOver={event => { if (reorderable && dragged.current) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } }}
                    onDrop={event => {
                      if (reorderable && dragged.current) {
                        event.preventDefault();
                        move(dragged.current, item.id);
                        dragged.current = undefined;
                      }
                    }}>
                    {state.orderMode === "custom" ? <GripVertical size={15} className="sw-grip" aria-hidden="true" /> : <span>{index + 1}</span>}
                    <button type="button" className="sw-sequence-link" onClick={() => shot && openShot(shot, false)}>
                      <strong>{label}</strong><small className="sw-time">{formatTimecode(item.outUs - item.inUs)}</small>
                    </button>
                    <div className="sw-mini-buttons">
                      {state.orderMode === "custom" && <>
                        <button type="button" title="上移" aria-label={`上移${label}`} disabled={!reorderable || index === 0}
                          onClick={() => move(item.id, sorted[index - 1].id)}><ArrowUp size={14} /></button>
                        <button type="button" title="下移" aria-label={`下移${label}`} disabled={!reorderable || index + 1 >= sorted.length}
                          onClick={() => move(item.id, sorted[index + 1].id)}><ArrowDown size={14} /></button>
                      </>}
                      <label title="标记批量移除"><input type="checkbox" aria-label={`标记移除${label}`} disabled={editDisabled}
                        checked={removedIds.has(item.id)} onChange={event => {
                          const mark = event.currentTarget.checked;
                          setRemovedIds(previous => {
                            const next = new Set(previous);
                            if (mark) next.add(item.id); else next.delete(item.id);
                            return next;
                          });
                        }} /></label>
                      <button type="button" title="移除选片" aria-label={`移除${label}`} disabled={editDisabled}
                        onClick={() => void save(before => ({ selection: before.selection.filter(current => current.id !== item.id) }))}>
                        <X size={14} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol> : <div className="sw-empty"><ListVideo size={23} /><span>勾选镜头开始编排</span></div>}
          </div>
          {source && (
            <details className="sw-details sw-output-settings">
              <summary>导出设置</summary>
              <div className="sw-field-grid">
                <label>画质<select value={quality} onChange={event => setQuality(event.target.value === "high" ? "high" : "standard")}>
                  <option value="high">高画质</option><option value="standard">标准</option>
                </select></label>
                <label>音轨<select value={audioChoice === undefined ? "auto" : audioChoice === null ? "none" : audioChoice} onChange={event => {
                  const value = event.target.value;
                  setAudioChoice(value === "auto" ? undefined : value === "none" ? null : Number(value));
                }} disabled={!source.audioStreams.length}>
                  <option value="auto">{source.audioStreams.length ? "第一条有效音轨" : "无音轨"}</option>
                  {source.audioStreams.map((audio, index) => <option value={audio.index} key={audio.index}>
                    {index + 1} · {audio.codec.toUpperCase()} · {audio.channelLayout || `${audio.channels} 声道`}
                  </option>)}
                  {source.audioStreams.length > 0 && <option value="none">纯视频</option>}
                </select></label>
              </div>
            </details>
          )}
        </section>
      </div>

      {!!state.exports.length && (
        <section className="sw-panel sw-exports" aria-label="导出记录">
          <div className="sw-panel-heading"><h3>导出记录</h3><span>{state.exports.length} 个成品</span></div>
          <ul>
            {[...state.exports].sort((left, right) => right.createdAt - left.createdAt).map(asset => (
              <li key={asset.id}>
                <div className="sw-export-file">
                  <button type="button" title="预览成品" onClick={() => showExport(asset)}><Film size={15} />{asset.fileName}</button>
                  <small>{formatTimecode(asset.durationUs)} · {(asset.bytes / (1024 * 1024)).toFixed(1)} MB · {asset.width} × {asset.height}
                    {asset.videoCodec ? ` · ${asset.videoCodec.toUpperCase()}` : ""}{asset.audioCodec ? ` / ${asset.audioCodec.toUpperCase()}` : ""}
                    {` · 快照 v${asset.projectRevision} · ${new Date(asset.createdAt).toLocaleString("zh-CN")}`}
                  </small>
                </div>
                <div className="sw-buttons">
                  <button type="button" disabled={pending} onClick={() => void run(() => bridge.openExport(projectId, asset.id, "file"))}>打开文件</button>
                  <button type="button" disabled={pending} onClick={() => void run(() => bridge.openExport(projectId, asset.id, "folder"))}>打开目录</button>
                  <button type="button" disabled={pending} onClick={() => void run(async () => {
                    if (await bridge.saveExport(projectId, asset.id)) setNotice("视频副本已保存。");
                  })}>另存为</button>
                  <button type="button" disabled={addedIds.has(asset.id)} onClick={() => {
                    onAddAsset(asset);
                    setAddedIds(previous => new Set(previous).add(asset.id));
                  }}>{addedIds.has(asset.id) ? "已加入素材库" : "加入素材库"}</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

export default function ShotWorkshop(props: ShotWorkshopProps) {
  const desktop = window.lianhuaDesktop;
  if (!desktop?.shotWorkshop) return (
    <section className="shot-workshop"><h2>镜头工坊</h2><p>请在莲华桌面版中导入和编辑本地视频。</p></section>
  );
  return <ShotWorkshopDesktop key={props.projectId} {...props} bridge={desktop.shotWorkshop} />;
}
