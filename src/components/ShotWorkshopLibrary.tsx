import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Film, ImageOff, ListFilter, Search } from "lucide-react";
import { formatTimecode, parseTimecode, virtualShotRows } from "../shotWorkshopModel";
import type { Shot, ShotWorkshopBridge } from "../shotWorkshopTypes";

const ROW_HEIGHT = 146;
const CARD_WIDTH = 144;
const GAP = 8;

type FetchThumbnail = (shotId: string, signal: AbortSignal, retry?: boolean) => Promise<string | null>;

function thumbnailLoader(fetch: (id: string) => Promise<string | null>): FetchThumbnail {
  const cache = new Map<string, { promise: Promise<string | null>; signal: AbortSignal; started: boolean }>();
  const queue: Array<() => void> = [];
  let running = 0;
  function runNext() {
    while (running < 2 && queue.length) queue.shift()?.();
  }
  return (id, signal, retry) => {
    if (retry) cache.delete(id);
    const cached = cache.get(id);
    if (cached && (cached.started || !cached.signal.aborted)) return cached.promise;
    const request = { promise: Promise.resolve<string | null>(null), signal, started: false };
    request.promise = new Promise<string | null>(resolve => {
      queue.push(() => {
        if (signal.aborted) {
          if (cache.get(id) === request) cache.delete(id);
          resolve(null);
          return;
        }
        request.started = true;
        running += 1;
        void fetch(id).then(resolve, () => resolve(null)).finally(() => {
          running -= 1;
          runNext();
        });
      });
    });
    cache.set(id, request);
    runNext();
    return request.promise;
  };
}

function useCover(shotId: string, load: FetchThumbnail | undefined) {
  const [cover, setCover] = useState<string | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!load) return;
    const request = new AbortController();
    setCover(undefined);
    void load(shotId, request.signal, attempt > 0).then(value => {
      if (!request.signal.aborted) setCover(value);
    });
    return () => request.abort();
  }, [attempt, load, shotId]);
  return { cover, failed: () => setCover(null), retry: () => setAttempt(value => value + 1) };
}

interface ShotCardProps {
  shot: Shot;
  checked: boolean;
  active: boolean;
  disabled: boolean;
  load?: FetchThumbnail;
  onOpen: (shot: Shot, play: boolean) => void;
  onToggle: (shot: Shot, checked: boolean, shift: boolean) => void;
}

const ShotCard = memo(function ShotCard({ shot, checked, active, disabled, load, onOpen, onToggle }: ShotCardProps) {
  const { cover, failed, retry } = useCover(shot.id, load);
  const shotLabel = `#${String(shot.index).padStart(3, "0")}`;
  return (
    <article className="sw-shot" data-active={active} data-checked={checked} role="listitem">
      <button type="button" className="sw-shot-open" aria-label={`预览镜头 ${shotLabel}`}
        aria-current={active ? "true" : undefined} onClick={() => onOpen(shot, false)} onDoubleClick={() => onOpen(shot, true)}>
        <div className="sw-cover">
          {cover ? <img src={cover} alt="" onError={failed} draggable={false} /> : <Film size={22} aria-hidden="true" />}
        </div>
        <div className="sw-shot-info">
          <div><strong>{shotLabel}</strong><span className="sw-time">{((shot.endUs - shot.startUs) / 1_000_000).toFixed(2)} 秒</span></div>
          <span className="sw-shot-times" title={`${formatTimecode(shot.startUs)} – ${formatTimecode(shot.endUs)}`}>
            <span>{formatTimecode(shot.startUs)}</span><span>–</span><span>{formatTimecode(shot.endUs)}</span>
          </span>
        </div>
      </button>
      <label className="sw-shot-check">
        <input type="checkbox" aria-label={`选择镜头 ${shotLabel}`} checked={checked} disabled={disabled}
          onChange={event => onToggle(shot, event.currentTarget.checked, Boolean((event.nativeEvent as MouseEvent).shiftKey))} />
      </label>
      {cover === null && <button type="button" title="重试封面" aria-label={`重试镜头 ${shotLabel} 封面`} className="sw-cover-retry" onClick={retry}>
        <ImageOff size={13} />
      </button>}
    </article>
  );
});

interface ShotWorkshopLibraryProps {
  bridge: ShotWorkshopBridge;
  projectId: string;
  detectionRevision?: string;
  cacheEpoch: number;
  shots: Shot[];
  activeShotId?: string;
  checkedIds: Set<string>;
  disabled: boolean;
  onOpen: (shot: Shot, autoplay: boolean) => void;
  onChange: (shots: Shot[], checked: boolean | "invert") => void;
  onClear: () => void;
}

const ShotWorkshopLibrary = memo(function ShotWorkshopLibrary({
  bridge, projectId, detectionRevision, cacheEpoch, shots, activeShotId, checkedIds, disabled,
  onOpen, onChange, onClear,
}: ShotWorkshopLibraryProps) {
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState<"source" | "long" | "short">("source");
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [minDuration, setMinDuration] = useState("");
  const [maxDuration, setMaxDuration] = useState("");
  const target = useRef<HTMLDivElement>(null);
  const anchor = useRef<string>();
  const [viewport, setViewport] = useState({ width: 320, height: 450, top: 0 });
  const columns = Math.max(1, Math.min(4, Math.floor((viewport.width + GAP) / (CARD_WIDTH + GAP))));
  const load = useMemo(() => {
    if (detectionRevision) return thumbnailLoader(id => bridge.thumbnail(projectId, detectionRevision, id));
    return undefined;
  }, [bridge, cacheEpoch, detectionRevision, projectId]);
  const lower = parseTimecode(from);
  const upper = parseTimecode(until);
  const badFilter = Boolean((from && lower === undefined) || (until && upper === undefined) ||
    (lower !== undefined && upper !== undefined && lower >= upper) ||
    (minDuration && maxDuration && Number(minDuration) > Number(maxDuration)));
  const filtered = useMemo(() => {
    if (badFilter) return [];
    const text = search.trim().replace(/^#/, "").replace(/^0+(?=\d)/, "");
    const items = shots.filter(shot => {
      const duration = (shot.endUs - shot.startUs) / 1_000_000;
      return (!text || String(shot.index).includes(text)) &&
        (lower === undefined || shot.endUs > lower) &&
        (upper === undefined || shot.startUs < upper) &&
        (!minDuration || duration >= Number(minDuration)) && (!maxDuration || duration <= Number(maxDuration));
    });
    if (order !== "source") {
      items.sort((left, right) => (
        (left.endUs - left.startUs) - (right.endUs - right.startUs)
      ) * (order === "short" ? 1 : -1) || left.index - right.index);
    }
    return items;
  }, [badFilter, search, shots, lower, upper, minDuration, maxDuration, order]);
  const { start, end, totalRows } = virtualShotRows(filtered.length, columns, viewport.top, viewport.height, ROW_HEIGHT);

  useLayoutEffect(() => {
    const node = target.current;
    if (!node) return;
    const refresh = () => {
      if (node.clientWidth && node.clientHeight) {
        setViewport({ width: node.clientWidth, height: node.clientHeight, top: node.scrollTop });
      }
    };
    const observer = new ResizeObserver(refresh);
    observer.observe(node);
    refresh();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (target.current) target.current.scrollTop = 0;
    anchor.current = undefined;
  }, [search, order, from, until, minDuration, maxDuration, detectionRevision]);

  function toggle(shot: Shot, checked: boolean, shift: boolean) {
    const last = shift ? filtered.findIndex(item => item.id === anchor.current) : -1;
    const index = filtered.findIndex(item => item.id === shot.id);
    anchor.current = shot.id;
    const items = last >= 0 ? filtered.slice(Math.min(last, index), Math.max(last, index) + 1) : [shot];
    onChange(items, checked);
  }

  const filtering = Boolean(search || from || until || minDuration || maxDuration);
  return (
    <>
      <div className="sw-panel-heading">
        <h3>镜头库</h3><span>{filtered.length}{filtering ? ` / ${shots.length}` : ""} 个镜头</span>
      </div>
      <div className="sw-library-tools">
        <div className="sw-control-row">
          <label className="sw-search"><Search size={14} /><input value={search} onChange={event => setSearch(event.target.value)}
            placeholder="搜索镜头编号" aria-label="搜索镜头编号" /></label>
          <select aria-label="镜头库排序" value={order} onChange={event => setOrder(event.target.value as typeof order)}>
            <option value="source">原片时间</option><option value="short">时长升序</option><option value="long">时长降序</option>
          </select>
        </div>
        <details className="sw-details">
          <summary><ListFilter size={14} />筛选时间与时长</summary>
          <div className="sw-field-grid">
            <label>原片从<input aria-label="筛选起始时间" placeholder="00:00:00" value={from} onChange={event => setFrom(event.target.value)} /></label>
            <label>原片到<input aria-label="筛选结束时间" placeholder="00:00:00" value={until} onChange={event => setUntil(event.target.value)} /></label>
            <label>最短（秒）<input type="number" min="0" step="0.1" value={minDuration} onChange={event => setMinDuration(event.target.value)} /></label>
            <label>最长（秒）<input type="number" min="0" step="0.1" value={maxDuration} onChange={event => setMaxDuration(event.target.value)} /></label>
          </div>
          {badFilter && <p className="sw-inline-error" role="alert">请填写有效的时间范围和时长。</p>}
        </details>
        <div className="sw-buttons">
          <button type="button" disabled={disabled || !filtered.length} onClick={() => onChange(filtered, true)}>{filtering ? "全选结果" : "全选"}</button>
          <button type="button" disabled={disabled || !filtered.length} onClick={() => onChange(filtered, "invert")}>{filtering ? "反选结果" : "反选"}</button>
          <button type="button" disabled={disabled || !checkedIds.size} onClick={onClear}>清空选片</button>
        </div>
      </div>
      <div className="sw-library-scroll" ref={target} onScroll={event => {
        const top = event.currentTarget.scrollTop;
        setViewport(value => value.top === top ? value : { ...value, top });
      }}>
        {filtered.length ? (
          <div className="sw-grid-space" style={{ height: totalRows * ROW_HEIGHT }} role="list" aria-label="原片镜头">
            <div className="sw-card-grid" style={{
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, top: Math.floor(start / columns) * ROW_HEIGHT,
            }}>
              {filtered.slice(start, end).map(shot => (
                <ShotCard key={shot.id} shot={shot} checked={checkedIds.has(shot.id)} active={shot.id === activeShotId}
                  disabled={disabled} load={load} onOpen={onOpen} onToggle={toggle} />
              ))}
            </div>
          </div>
        ) : (
          <div className="sw-empty"><Film size={23} /><span>{filtering ? "没有符合条件的镜头" : "拆镜结果将在这里显示"}</span></div>
        )}
      </div>
    </>
  );
});

export default ShotWorkshopLibrary;
