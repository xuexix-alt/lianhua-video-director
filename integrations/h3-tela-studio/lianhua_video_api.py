"""Local Studio adapter for the video API used by the Lianhua desktop app."""
import base64
import binascii
import hmac
import json
import math
import re
import socket
import uuid
from email import policy
from email.parser import BytesParser
from pathlib import Path

MIB = 1024 * 1024
IMAGE_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"}
FIELDS = {"prompt", "model", "seconds", "duration", "size", "audio"}
MODELS = {
    "tela-h3-t2v": ("fl2va", "t2v", 0, 0),
    "tela-h3-i2v": ("fl2va", "fl", 1, 1),
    "tela-h3-fl2v": ("fl2va", "fl", 2, 2),
    "tela-h3-ref2v": ("ref2va", "ref", 1, 8),
}
STATUS_PATH = re.compile(r"/v1/videos/([0-9a-f]{32})(/content)?")
CANCEL_PATH = re.compile(r"/v1/videos/([0-9a-f]{32})/cancel")


class VideoApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def image_bytes(kind, data):
    mime = {"image/jpg": "image/jpeg"}.get(kind, kind)
    if not data or len(data) > 10 * MIB:
        raise VideoApiError("每张参考图需在 10 MiB 以内。", 413)
    signatures = {
        "image/png": data.startswith(b"\x89PNG\r\n\x1a\n") and data[12:16] == b"IHDR",
        "image/jpeg": data.startswith(b"\xff\xd8\xff"),
        "image/webp": data.startswith(b"RIFF") and data[8:12] == b"WEBP",
    }
    if not signatures.get(mime):
        raise VideoApiError("参考图必须是有效的 PNG、JPEG 或 WebP。")
    return IMAGE_TYPES[mime], data


def parse_upload(req):
    try:
        length = int(req.headers.get("Content-Length", ""), 10)
    except ValueError as err:
        raise VideoApiError("需要 Content-Length 正文长度。", 411) from err
    if length <= 0:
        raise VideoApiError("请求正文为空。")
    if length > 48 * MIB:
        raise VideoApiError("请求总大小不能超过 48 MiB。", 413)
    content_type = req.headers.get("Content-Type", "")
    mime = content_type.split(";", 1)[0].strip().lower()
    if mime not in ("application/json", "multipart/form-data"):
        raise VideoApiError("使用 multipart/form-data，或提交 JSON 正文。", 415)
    if "\r" in content_type or "\n" in content_type or len(content_type) > 512:
        raise VideoApiError("无效的 Content-Type。")
    if hasattr(req, "connection"):
        req.connection.settimeout(30)
    try:
        data = req.rfile.read(length)
    except (TimeoutError, socket.timeout) as err:
        raise VideoApiError("读取提交请求超时。", 408) from err
    if len(data) != length:
        raise VideoApiError("提交正文未完整收到。")
    if mime == "application/json":
        try:
            fields = json.loads(data)
        except (ValueError, RecursionError) as err:
            raise VideoApiError("JSON 正文无效。") from err
        if not isinstance(fields, dict):
            raise VideoApiError("JSON 正文需要是对象。")
        refs = fields.get("input_reference", [])
        if not isinstance(refs, list) or len(refs) > 8:
            raise VideoApiError("参考图最多 8 张。")
        images = []
        for ref in refs:
            if not isinstance(ref, str):
                raise VideoApiError("参考图请通过 multipart 文件上传。")
            head, sep, encoded = ref.partition(",")
            match = re.fullmatch(r"data:(image/(?:png|jpg|jpeg|webp));base64", head)
            if not sep or not match or len(encoded) > (10 * MIB + 2) // 3 * 4:
                raise VideoApiError("参考图须以文件或图片 data URL 提交。")
            try:
                images.append(image_bytes(match[1], base64.b64decode(encoded, validate=True)))
            except (ValueError, binascii.Error) as err:
                raise VideoApiError("参考图的 Base64 数据无效。") from err
        return fields, images

    try:
        header = ("Content-Type: " + content_type + "\r\nMIME-Version: 1.0\r\n\r\n").encode("ascii")
        message = BytesParser(policy=policy.default).parsebytes(header + data)
    except (ValueError, RecursionError) as err:
        raise VideoApiError("文件表单无效。") from err
    if not message.is_multipart() or message.defects:
        raise VideoApiError("文件表单不完整。")
    fields, images = {}, []
    for part in message.iter_parts():
        name = part.get_param("name", header="content-disposition")
        value = part.get_payload(decode=True)
        if part.defects or value is None or part.get_content_disposition() != "form-data":
            raise VideoApiError("文件表单字段无效。")
        if name == "input_reference" and part.get_filename():
            if len(images) >= 8:
                raise VideoApiError("参考图最多 8 张。")
            images.append(image_bytes(part.get_content_type(), value))
        elif name in FIELDS and not part.get_filename() and name not in fields:
            try:
                fields[name] = value.decode("utf-8")
            except UnicodeError as err:
                raise VideoApiError("文本字段需要 UTF-8 编码。") from err
        else:
            raise VideoApiError("文件表单包含不支持或重复的字段。")
    return fields, images


def checkpoint(catalog, mode):
    available = [item for item in catalog.get("checkpoints", [])
                 if mode in item["name"].lower() and not item.get("bad")]
    for item in available:
        name = item["name"].lower()
        if "pruned" in name and "int8" in name and not re.search(r"w4a\d|int4|nvfp4", name):
            return item["path"]
    return available[0]["path"] if available else None


def build_job(fields, images, catalog):
    prompt = fields.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 16000:
        raise VideoApiError("请填写提示词，长度不超过 16000 字符。")
    model = fields.get("model") or "tela-h3"
    if model == "tela-h3":
        model = "tela-h3-ref2v" if images else "tela-h3-t2v"
    if not isinstance(model, str) or model not in MODELS:
        raise VideoApiError("请选择 /v1/models 中的小肥猴 H3 模型。")
    family, tab, minimum, maximum = MODELS[model]
    if not minimum <= len(images) <= maximum:
        raise VideoApiError(f"{model} 需要 {minimum}–{maximum} 张参考图。")
    weights = checkpoint(catalog, family)
    if not weights:
        raise VideoApiError(f"Studio 找不到可用的 {family.upper()} 模型。请检查 Studio 的模型目录。", 503)
    try:
        raw_seconds = fields.get("seconds", fields.get("duration", 5))
        if isinstance(raw_seconds, bool):
            raise ValueError
        seconds = float(raw_seconds)
    except (TypeError, ValueError) as err:
        raise VideoApiError("视频时长需要是数字。") from err
    if not math.isfinite(seconds) or not 1 <= seconds <= 15:
        raise VideoApiError("此接口支持 1–15 秒的视频。")
    size = fields.get("size")
    if size is None or size == "":
        size = None if tab == "fl" else "768x432"
    elif not isinstance(size, str):
        raise VideoApiError("尺寸请填写为宽x高，例如 768x432。")
    if size:
        match = re.fullmatch(r"([0-9]{3,4})[xX]([0-9]{3,4})", size)
        if not match or any(not 256 <= int(x) <= 1920 for x in match.groups()):
            raise VideoApiError("宽和高需在 256–1920 之间，例如 768x432。")
        size = size.lower()
    audio = fields.get("audio", "generate")
    if audio not in ("generate", "none"):
        raise VideoApiError("audio 支持 generate（生成）和 none（静音）。")
    frames = max(22, 17 * math.ceil((seconds * 24 - 0.5 - 5) / 17) + 5)
    request = {"prompt": prompt, "frames": frames, "audio": audio, "seed": -1}
    if size:
        request["size"] = size
    return {"tab": tab, "request": request, "profile": {"checkpoint": weights, "loras": []},
            "cut": seconds if frames / 24 - seconds > 0.02 else None}


class VideoApi:
    def __init__(self, model_catalog, find_job, input_dir, output_dir, key=""):
        self.model_catalog = model_catalog
        self.find_job = find_job
        self.input_dir = input_dir
        self.output_dir = output_dir
        self.key = key.strip().encode("utf-8")

    def authorize(self, req):
        port = req.server.server_address[1]
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = req.headers.get("Origin")
        if req.client_address[0] != "127.0.0.1" or req.headers.get("Host", "").lower() not in hosts:
            raise VideoApiError("此接口仅供本机访问。", 403)
        if origin and origin not in {"http://" + host for host in hosts}:
            raise VideoApiError("此接口仅接受本机同源请求。", 403)
        if self.key and not hmac.compare_digest(
            req.headers.get("Authorization", "").encode("utf-8"), b"Bearer " + self.key
        ):
            raise VideoApiError("API Key 无效。", 401)

    @staticmethod
    def error(req, error):
        return req.send_json({"error": {"message": str(error)}}, error.status)

    def owned_job(self, job_id):
        job = self.find_job(job_id)
        if not job or not job.get("lianhua_api"):
            raise VideoApiError("找不到这个 API 任务。", 404)
        return job

    def output_file(self, job):
        if job["status"] == "done" and job.get("out"):
            try:
                path = Path(job["out"]).resolve()
                if self.output_dir.resolve() in path.parents and path.suffix.lower() == ".mp4" and path.stat().st_size > 0:
                    return path
            except (OSError, ValueError):
                pass
        return None

    def get(self, req, path):
        try:
            self.authorize(req)
            if path == "/v1/models":
                catalog = self.model_catalog()
                ids = [name for name, spec in MODELS.items() if checkpoint(catalog, spec[0])]
                return req.send_json({"object": "list", "data": [
                    {"id": model, "object": "model", "owned_by": "h3-tela-studio"}
                    for model in (["tela-h3", *ids] if ids else [])
                ]})
            match = STATUS_PATH.fullmatch(path)
            if not match:
                raise VideoApiError("端点不存在。", 404)
            job_id, content = match.groups()
            job = self.owned_job(job_id)
            file = self.output_file(job)
            if content:
                if not file:
                    raise VideoApiError("成片还不可下载。", 404)
                return req.send_file(file)
            raw = job["status"]
            if file:
                return req.send_json({"id": job_id, "status": "completed", "progress": 100,
                                      "video_url": path + "/content"})
            if raw in ("done", "failed", "cancelled"):
                message = job.get("error") or ("任务已取消。" if raw == "cancelled" else "Studio 没有生成可读取的成片文件。")
                return req.send_json({"id": job_id, "status": "failed", "error": {"message": str(message)[:700]}})
            return req.send_json({"id": job_id, "status": "running" if raw == "running" else "queued",
                                  "stage": job.get("stage", "")})
        except VideoApiError as err:
            return self.error(req, err)

    def post(self, req, path, enqueue, cancel):
        staged = []
        try:
            self.authorize(req)
            match = CANCEL_PATH.fullmatch(path)
            if match:
                job_id = match[1]
                self.owned_job(job_id)
                return cancel(job_id)
            if path != "/v1/videos":
                raise VideoApiError("端点不存在。", 404)
            fields, images = parse_upload(req)
            body = build_job(fields, images, self.model_catalog())
            self.input_dir.mkdir(parents=True, exist_ok=True)
            for extension, data in images:
                file = self.input_dir / ("lianhua_" + uuid.uuid4().hex + extension)
                staged.append(file)
                with file.open("xb") as output:
                    output.write(data)
            if body["tab"] == "ref":
                body["request"]["refs"] = [str(file) for file in staged]
            elif staged:
                body["request"]["first_frame"] = str(staged[0])
                if len(staged) == 2:
                    body["request"]["last_frame"] = str(staged[1])
            result = enqueue(body, lianhua_api=True)
            staged.clear()
            return result
        except VideoApiError as err:
            return self.error(req, err)
        except OSError:
            return self.error(req, VideoApiError("无法保存参考图，请检查 Studio 的素材目录和可用磁盘空间。", 500))
        finally:
            for file in staged:
                file.unlink(missing_ok=True)
