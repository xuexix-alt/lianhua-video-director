import io
import json
import tempfile
import unittest
from pathlib import Path

from lianhua_video_api import VideoApi, checkpoint


class LocalRequest:
    client_address = ("127.0.0.1", 30000)
    server = type("Server", (), {"server_address": ("127.0.0.1", 8770)})()

    def __init__(self, body=b"", content_type="application/json", **headers):
        self.headers = {"Host": "127.0.0.1:8770", "Content-Length": str(len(body)),
                        "Content-Type": content_type, **headers}
        self.rfile = io.BytesIO(body)

    def send_json(self, body, code=200):
        return code, body

    def send_file(self, file):
        return 200, file.read_bytes()


class LianhuaVideoApiTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.requests = []
        self.jobs = {}
        self.task_id = "a" * 32
        models = {
            "checkpoints": [
                {"name": "h3_fl2va_pruned_int8.safetensors", "path": "fl-model"},
                {"name": "h3_ref2va_pruned_w4a8_mixed.safetensors", "path": "ref-model"},
            ],
            "loras": [{"file": "minimax_h3_fl2v_turbo_8step_v1.2_768p.safetensors"}],
        }
        self.api = VideoApi(lambda: models, self.jobs.get, self.root, self.root)

    def accept(self, body, **kwargs):
        self.requests.append(body)
        return 202, {"id": self.task_id}

    def submit(self, payload, **headers):
        req = LocalRequest(json.dumps(payload).encode(), **headers)
        return self.api.post(req, "/v1/videos", self.accept, lambda _: None)

    def test_standard_text_request_uses_installed_studio_weights_and_frame_grid(self):
        code, models = self.api.get(LocalRequest(), "/v1/models")
        self.assertEqual(code, 200)
        self.assertIn("tela-h3-t2v", {x["id"] for x in models["data"]})
        code, item = self.submit({"prompt": "Keep this text exactly.", "model": "tela-h3", "seconds": "2", "size": "512x288"})
        self.assertEqual((code, item["id"]), (202, self.task_id))
        body, = self.requests
        self.assertEqual(body["tab"], "t2v")
        self.assertEqual(body["profile"]["checkpoint"], "fl-model")
        self.assertEqual(body["profile"]["loras"], [])
        self.assertEqual(body["request"]["prompt"], "Keep this text exactly.")
        self.assertEqual((body["request"]["frames"], body["cut"]), (56, 2.0))
        self.assertEqual(body["request"]["size"], "512x288")

    def test_multipart_reference_order_and_first_last_mapping(self):
        png = bytes.fromhex("89504e470d0a1a0a0000000d49484452")
        fields = [
            b'Content-Disposition: form-data; name="model"\r\n\r\ntela-h3-fl2v',
            'Content-Disposition: form-data; name="prompt"\r\n\r\n镜头平滑过渡'.encode(),
            b'Content-Disposition: form-data; name="input_reference"; filename="first.png"\r\nContent-Type: image/png\r\n\r\n' + png + b'first',
            b'Content-Disposition: form-data; name="input_reference"; filename="last.png"\r\nContent-Type: image/png\r\n\r\n' + png + b'last',
        ]
        body = b"--fixture\r\n" + b"\r\n--fixture\r\n".join(fields) + b"\r\n--fixture--\r\n"
        req = LocalRequest(body, "multipart/form-data; boundary=fixture")
        code, _ = self.api.post(req, "/v1/videos", self.accept, lambda _: None)
        self.assertEqual(code, 202)
        job, = self.requests
        self.assertEqual(job["tab"], "fl")
        self.assertEqual(job["request"]["prompt"], "镜头平滑过渡")
        self.assertTrue(Path(job["request"]["first_frame"]).read_bytes().endswith(b"first"))
        self.assertTrue(Path(job["request"]["last_frame"]).read_bytes().endswith(b"last"))

    def test_requests_cannot_enqueue_remote_references_or_claim_other_jobs(self):
        self.assertEqual(self.submit({"prompt": "test", "input_reference": ["https://example.com/test.png"]})[0], 400)
        self.assertEqual(self.submit({"prompt": "test"}, Origin="https://example.com")[0], 403)
        self.assertEqual(self.requests, [])
        self.jobs[self.task_id] = {"status": "done", "out": str(self.root / "some.mp4")}
        self.assertEqual(self.api.get(LocalRequest(), "/v1/videos/" + self.task_id)[0], 404)

    def test_prefer_pruned_int8_over_an_incompatible_alternative_quantization(self):
        models = {"checkpoints": [
            {"name": "minimax_h3_ref2va_pruned_w4a8_mixed.safetensors", "path": "compressed-model"},
            {"name": "h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors", "path": "compatible-model"}
        ]}
        self.assertEqual(checkpoint(models, "ref2va"), "compatible-model")

    def test_completed_studio_job_returns_scoped_download(self):
        out = self.root / "result.mp4"
        out.write_bytes(b"test-file")
        self.jobs[self.task_id] = {"status": "running", "stage": "采样", "lianhua_api": True}
        path = "/v1/videos/" + self.task_id
        self.assertEqual(self.api.get(LocalRequest(), path)[1]["status"], "running")
        self.jobs[self.task_id].update(status="done", out=str(out))
        code, body = self.api.get(LocalRequest(), path)
        self.assertEqual((code, body["status"], body["video_url"]), (200, "completed", path + "/content"))
        self.assertEqual(self.api.get(LocalRequest(), path + "/content"), (200, b"test-file"))
