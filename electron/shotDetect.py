"""Detect virtual shot boundaries from the local source with a one-request JSONL protocol."""

from fractions import Fraction
import json
import os
import sys
from threading import Thread
from time import monotonic

try:
    import av
    from av.stream import Disposition
    from av.video.reformatter import VideoReformatter
    import cv2
    import scenedetect
    from scenedetect.common import FrameTimecode, Timecode
    from scenedetect.detectors import AdaptiveDetector, ContentDetector
except (ImportError, OSError):
    DEPENDENCIES_AVAILABLE = False
else:
    DEPENDENCIES_AVAILABLE = True


US_PER_SECOND = 1_000_000
AUTO_ANALYSIS_EDGE = 512


class MediaError(Exception):
    pass


def emit(kind, **values):
    print(json.dumps({"type": kind, **values}, separators=(",", ":")), flush=True)


def stop_when_host_closes():
    # Read the file descriptor directly so the daemon thread holds no buffered I/O lock.
    try:
        while os.read(sys.stdin.fileno(), 1):
            pass
    finally:
        os._exit(130)


def block_external_input(_url, _flags, _options):
    raise PermissionError("External media references are disabled")


def rational(value):
    return Fraction(value.numerator, value.denominator)


def analysis_size(frame, downscale):
    scale = max(1.0, max(frame.width, frame.height) / AUTO_ANALYSIS_EDGE) if downscale == "auto" else downscale
    return max(1, round(frame.width / scale)), max(1, round(frame.height / scale))


def playback_origin(container, stream, timeline_start_us):
    if timeline_start_us is not None:
        return Fraction(timeline_start_us, US_PER_SECOND)
    if container.start_time is not None:
        return Fraction(container.start_time, US_PER_SECOND)
    if stream.start_time is not None and stream.time_base:
        return stream.start_time * rational(stream.time_base)
    return None


def detect(container, request):
    stream_index = request.get("streamIndex")
    stream = next((item for item in container.streams.video
                   if not item.disposition & Disposition.attached_pic
                   and (stream_index is None or item.index == stream_index)), None)
    if stream is None:
        raise MediaError("源文件没有可分析的视频轨。")

    settings = request["settings"]
    threshold = settings["threshold"]
    minimum = settings["minShotUs"] / US_PER_SECOND
    if settings["detector"] == "adaptive":
        detector = AdaptiveDetector(adaptive_threshold=threshold, min_content_val=settings["minContent"], min_scene_len=minimum)
    else:
        detector = ContentDetector(threshold=threshold, min_scene_len=minimum)
    duration_us = request["durationUs"]
    origin = playback_origin(container, stream, request.get("timelineStartUs"))
    rate = rational(stream.average_rate or stream.guessed_rate or Fraction(1))
    stream.codec_context.thread_count = 2
    reformatter = VideoReformatter()
    last_timecode = None
    last_seconds = None
    last_report = 0
    last_update = 0.0
    cuts = set()
    emit("progress", completed=0, total=duration_us)

    def record(events):
        for event in events:
            cut_us = round((event.pts * event.time_base - origin) * US_PER_SECOND)
            if 0 < cut_us < duration_us:
                cuts.add(cut_us)

    for frame in container.decode(stream):
        if frame.is_corrupt or frame.pts is None or not frame.time_base:
            raise MediaError("源视频有损坏的视频帧或缺少有效的画面时间戳。")
        time_base = rational(frame.time_base)
        seconds = frame.pts * time_base
        if last_seconds is not None and seconds < last_seconds:
            raise MediaError("源视频的画面时间戳逆序，无法定位准确的切点。")
        last_seconds = seconds
        if origin is None:
            origin = seconds
        if seconds < origin:
            continue
        if last_timecode is None:
            width, height = analysis_size(frame, settings["downscale"])
        last_timecode = FrameTimecode(Timecode(frame.pts, time_base), rate)
        pixels = reformatter.reformat(frame, width=width, height=height, format="bgr24",
                                      interpolation="AREA", threads=1).to_ndarray()
        record(detector.process_frame(last_timecode, pixels))

        # Report decoded presentation time and reserve 100% for verified end of the stream.
        completed = min(duration_us - 1, round((seconds - origin) * US_PER_SECOND))
        now = monotonic()
        if completed > last_report and now - last_update >= 0.25:
            emit("progress", completed=completed, total=duration_us)
            last_report = completed
            last_update = now

    if last_timecode is None:
        raise MediaError("没有解码到播放范围内的视频帧。")
    record(detector.post_process(last_timecode))
    emit("progress", completed=duration_us, total=duration_us)
    return sorted(cuts)


def main():
    request = json.loads(sys.stdin.buffer.readline())
    if not DEPENDENCIES_AVAILABLE:
        emit("error", code="DEPENDENCY_MISSING", message="Python 镜头检测依赖未安装或无法加载。")
        return 1

    engine = f"PySceneDetect {scenedetect.__version__} (PyAV {av.__version__}"
    if request["action"] == "status":
        emit("result", engine=f"{engine})")
        return 0

    try:
        cv2.setNumThreads(1)
        # NumPy's Windows DLL initialization can touch the CRT stdin descriptor.
        # Start the cancellation reader after native imports complete to avoid locking it.
        Thread(target=stop_when_host_closes, daemon=True).start()
        # Python opens the selected file with Unicode support. The demuxer receives a file object,
        # and any request to open a second path or network resource is refused.
        with open(request["inputPath"], "rb") as source, av.open(
            source, mode="r", io_open=block_external_input,
            container_options={"protocol_whitelist": "data", "enable_drefs": "0"},
        ) as container:
            cuts = detect(container, request)
        emit("result", cuts=cuts, engine=f"{engine}, {request['settings']['detector']})")
        return 0
    except MediaError as error:
        emit("error", code="UNSUPPORTED_MEDIA", message=str(error))
    except (av.error.FFmpegError, OSError) as error:
        emit("error", code="UNSUPPORTED_MEDIA", message=f"无法读取或解码源视频（{type(error).__name__}）。")
    except Exception as error:
        emit("error", code="DETECTION_FAILED", message=f"镜头检测过程中发生错误（{type(error).__name__}）。")
    return 1


if __name__ == "__main__":
    sys.exit(main())
