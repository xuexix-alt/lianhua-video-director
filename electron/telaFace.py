# Local single-subject processing. Never overwrite the input.
import sys
import cv2
import numpy as np


def process(model, source, dest, level):
    cv2.setNumThreads(2)
    video = cv2.VideoCapture(source)
    if not video.isOpened():
        raise ValueError("无法解码参考片")
    expected = video.get(cv2.CAP_PROP_FRAME_COUNT)
    fps = video.get(cv2.CAP_PROP_FPS)
    detector = cv2.FaceDetectorYN.create(model, "", (320, 320), 0.72)
    out = None
    hits = count = ambiguous = 0
    try:
        while True:
            ok, frame = video.read()
            if not ok:
                break
            h, w = frame.shape[:2]
            if out is None:
                if w % 2 or h % 2 or not 0 < fps <= 240:
                    raise ValueError("请先将原片转换成偶数宽高的固定帧率视频")
                out = cv2.VideoWriter(dest, cv2.VideoWriter_fourcc(*"FFV1"), fps, (w, h))
                if not out.isOpened():
                    raise ValueError("无法创建中间视频")
                scale = min(1, 640 / max(w, h))
                sw, sh = round(w * scale), round(h * scale)
                shape = ((sw+31)//32*32, (sh+31)//32*32)
                detector.setInputSize(shape)
            sample = cv2.resize(frame, (sw, sh), interpolation=cv2.INTER_AREA)
            padded = cv2.copyMakeBorder(sample, 0, shape[1]-sh, 0, shape[0]-sw, cv2.BORDER_CONSTANT)
            faces = detector.detect(padded)[1]
            count += 1
            result = frame if level else np.zeros_like(frame)
            if faces is not None and len(faces):
                if len(faces) > 1:
                    if sys.argv[5:] == ['skip']:
                        ambiguous += 1
                        out.write(result)
                        continue
                    raise ValueError(f"第 {count} 帧检测到多人，请分割为单人镜头或关闭自动处理")
                hits += 1
                x, y, a, b = faces[0, :4] / scale
                cx, cy = int(x + a*.5), int(y + b*.5)
                rx, ry = max(2, int(a*.56)), max(2, int(b*.56))
                if not level:
                    cv2.ellipse(result, (cx, cy), (rx, ry), 0, 0, 360, (255,255,255), -1)
                else:
                    l, t = max(0, cx-2*rx), max(0, cy-2*ry)
                    region = frame[t:cy+2*ry, l:cx+2*rx]
                    matte = np.zeros(region.shape[:2], np.uint8)
                    cv2.ellipse(matte, (cx-l, cy-t), (rx,ry), 0, 0, 360, 255, -1)
                    alpha = cv2.GaussianBlur(matte,(0,0),max(1,rx*.12))[:,:,None]/255.
                    factor = (0, 18, 10, 6)[level]
                    small = cv2.resize(region,(factor,factor),interpolation=cv2.INTER_AREA)
                    soft = cv2.resize(small,(region.shape[1], region.shape[0]),interpolation=cv2.INTER_CUBIC)
                    region[:] = region*(1-alpha)+soft*alpha
            out.write(result)
    finally:
        if out is not None:
            out.release()
        video.release()
    if not hits:
        raise ValueError("没有检测到人脸，请核对单人素材或关闭人脸处理")
    if expected and count < expected - 1:
        raise ValueError("视频解码提前结束")
    print(f"人脸检测命中 {hits}/{count} 帧，跳过多人帧 {ambiguous}，漏检帧保持原样",flush=True)


if __name__ == "__main__":
    try:
        process(*sys.argv[1:4],int(sys.argv[4]))
    except Exception as error:
        print(str(error),file=sys.stderr,flush=True)
        sys.exit(1)
