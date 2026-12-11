import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Film, Pause, Play, Repeat2, Volume2 } from "lucide-react";
import { formatTimecode } from "../shotWorkshopModel";
import { ShotDuration } from "./ShotWorkshopControls";

const SECOND = 1_000_000;

export interface ShotPreviewClip { startUs: number; endUs: number; label: string }

export interface ShotPreviewRequest {
  mode: "source" | "shot" | "sequence" | "export";
  clips: ShotPreviewClip[];
  autoplay?: boolean;
  positionUs?: number;
}

export interface ShotPreviewHandle {
  position: () => number;
  toggle: () => void;
  pause: () => void;
}

interface ShotWorkshopPreviewProps {
  url?: string;
  request: ShotPreviewRequest;
  canProxy: boolean;
  onProxy: () => void;
  editingActions?: ReactNode;
  rangeControls?: ReactNode;
  selectedDurationUs?: number;
}

function seekVideo(video: HTMLVideoElement, positionUs: number) {
  video.currentTime = positionUs / SECOND;
}

const ShotWorkshopPreview = forwardRef<ShotPreviewHandle, ShotWorkshopPreviewProps>(function ShotWorkshopPreview({
  url, request, canProxy, onProxy, editingActions, rangeControls, selectedDurationUs,
}, ref) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const activeClipRef = useRef(0);
  const pending = useRef<{ position: number; autoplay: boolean }>();
  const endpoint = useRef<number>();
  const [index, setIndex] = useState(0);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [volume, setVolume] = useState(1);
  const [failure, setFailure] = useState("");
  const clip = request.clips[index] ?? request.clips[0];
  const sequence = request.mode === "sequence";

  const play = useCallback((video: HTMLVideoElement) => {
    void video.play().catch((error: DOMException) => {
      if (error.name !== "AbortError") setFailure("播放器无法开始播放此视频。");
    });
  }, []);

  const applyPending = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.readyState < HTMLMediaElement.HAVE_METADATA || !pending.current) return;
    const { position: target, autoplay } = pending.current;
    pending.current = undefined;
    seekVideo(video, target);
    if (autoplay) play(video);
  }, [play]);

  const openClip = useCallback((nextIndex: number, autoplay: boolean, positionUs?: number) => {
    const next = request.clips[nextIndex];
    if (!next) return;
    videoRef.current?.pause();
    activeClipRef.current = nextIndex;
    setIndex(nextIndex);
    endpoint.current = undefined;
    const target = Math.max(next.startUs, Math.min(next.endUs - 1, positionUs ?? next.startUs));
    setPosition(target);
    pending.current = { position: target, autoplay };
    applyPending();
  }, [applyPending, request]);

  useEffect(() => {
    setFailure("");
    openClip(0, Boolean(request.autoplay), request.positionUs);
  }, [openClip, request.autoplay, request.positionUs, url]);

  const finishClip = useCallback((video: HTMLVideoElement) => {
    const activeIndex = activeClipRef.current;
    if (sequence && activeIndex + 1 < request.clips.length) {
      openClip(activeIndex + 1, true);
    } else if (loop) {
      openClip(sequence ? 0 : activeIndex, true);
    } else {
      const end = request.clips[activeIndex]?.endUs ?? 0;
      video.pause();
      endpoint.current = end;
      setPosition(end);
      // Return to the last possible position inside the half-open interval.
      if (end > 0 && video.readyState >= HTMLMediaElement.HAVE_METADATA) seekVideo(video, end - 1);
    }
  }, [loop, openClip, request.clips, sequence]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playing) return;
    let frame = 0;
    let lastPaint = 0;
    const tick = (now: number) => {
      const active = request.clips[activeClipRef.current];
      if (!active || video.paused) return;
      const us = Math.round(video.currentTime * SECOND);
      if (!video.seeking && us >= active.endUs) {
        finishClip(video);
        frame = requestAnimationFrame(tick);
        return;
      }
      if (!video.seeking && now - lastPaint >= 70) {
        lastPaint = now;
        setPosition(us);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [finishClip, playing, request.clips]);

  const toggle = useCallback(() => {
    const video = videoRef.current;
    const active = request.clips[activeClipRef.current];
    if (!video || !url || !active) return;
    if (!video.paused) {
      video.pause();
    } else if (video.currentTime * SECOND >= active.endUs - 1 || video.currentTime * SECOND < active.startUs) {
      openClip(activeClipRef.current, true);
    } else {
      play(video);
    }
  }, [openClip, play, request.clips, url]);

  useImperativeHandle(ref, () => ({
    position: () => endpoint.current ?? pending.current?.position ?? Math.round((videoRef.current?.currentTime ?? 0) * SECOND),
    toggle,
    pause: () => videoRef.current?.pause(),
  }), [toggle]);

  function scrub(value: number) {
    const video = videoRef.current;
    if (!clip || !video) return;
    const target = Math.max(clip.startUs, Math.min(clip.endUs - 1, value));
    endpoint.current = value === clip.endUs ? value : undefined;
    setPosition(endpoint.current ?? target);
    pending.current = { position: target, autoplay: playing };
    applyPending();
  }

  return (
    <>
      <div className="sw-screen">
        <video
          ref={videoRef}
          src={url || undefined}
          playsInline
          preload="metadata"
          aria-label="镜头预览视频"
          onLoadedMetadata={applyPending}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={event => {
            const video = event.currentTarget;
            const active = request.clips[activeClipRef.current];
            if (active && !video.seeking && !video.paused && video.currentTime * SECOND >= active.endUs) finishClip(video);
          }}
          onEnded={event => { if (event.currentTarget.ended) finishClip(event.currentTarget); }}
          onError={() => { if (url) setFailure("播放器无法读取这段视频。"); }}
        />
        {!url && <div className="sw-screen-message"><Film size={30} /><span>导入原片后可预览</span></div>}
        {url && failure && (
          <div className="sw-screen-message" role="status">
            <span>{failure}</span>
            {canProxy && <button type="button" onClick={onProxy}>生成预览代理</button>}
          </div>
        )}
      </div>
      {clip && url && (
        <div className="sw-playback">
          <div className="sw-control-row">
            <span className="sw-preview-label">{sequence ? `片段 ${index + 1}/${request.clips.length} · ` : ""}{clip.label}</span>
            <div className="sw-preview-times">
              {(request.mode === "shot" || sequence) && <ShotDuration label="当前镜头时长" durationUs={
                request.mode === "shot" ? selectedDurationUs ?? (clip.endUs - clip.startUs) : clip.endUs - clip.startUs
              } />}
              <output className="sw-time">{formatTimecode(position)} / {formatTimecode(clip.endUs)}</output>
            </div>
          </div>
          <input className="sw-seek" type="range" aria-label="预览播放位置" min={clip.startUs} max={clip.endUs} step={1}
            value={Math.max(clip.startUs, Math.min(clip.endUs, position))} onChange={event => scrub(event.target.valueAsNumber)} />
          <div className="sw-control-row">
            <div className="sw-buttons">
              {sequence && <button type="button" aria-label="上一个选片" title="上一个选片"
                disabled={index <= 0} onClick={() => openClip(index - 1, playing)}><ChevronLeft size={16} /></button>}
              <button type="button" aria-label={playing ? "暂停预览" : "播放预览"} title="播放或暂停（空格）" onClick={toggle}>
                {playing ? <Pause size={16} /> : <Play size={16} />}
              </button>
              {sequence && <button type="button" aria-label="下一个选片" title="下一个选片"
                disabled={index >= request.clips.length - 1} onClick={() => openClip(index + 1, playing)}><ChevronRight size={16} /></button>}
              <button type="button" title="跳到当前区间入点" onClick={() => scrub(clip.startUs)}>入点</button>
              <button type="button" title="跳到当前区间出点" onClick={() => scrub(clip.endUs)}>出点</button>
              <button type="button" aria-pressed={loop} aria-label="循环播放" title="循环播放" onClick={() => setLoop(value => !value)}><Repeat2 size={16} /></button>
              {editingActions}
            </div>
            <label className="sw-volume" title="音量"><Volume2 size={16} />
              <input type="range" min={0} max={1} step={0.05} value={volume} aria-label="预览音量" onChange={event => {
                const value = event.target.valueAsNumber;
                setVolume(value);
                if (videoRef.current) videoRef.current.volume = value;
              }} />
            </label>
          </div>
          {rangeControls}
        </div>
      )}
    </>
  );
});

export default ShotWorkshopPreview;
