import io
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from multiai_film_studio import MultiAIClient, MultiAIAPIError


class FakeResponse:
    def __init__(self, body=b'{"ok":true}', headers=None):
        self.body = body
        self.headers = headers or {"Content-Type": "application/json"}
    def __enter__(self): return self
    def __exit__(self, *_args): return False
    def read(self): return self.body


class ClientTests(unittest.TestCase):
    def setUp(self):
        self.client = MultiAIClient(token="mfs_test-token")

    @patch("urllib.request.urlopen")
    def test_sends_bearer_and_encodes_path(self, urlopen):
        urlopen.return_value = FakeResponse()
        result = self.client.get_project("project / 1")
        request = urlopen.call_args.args[0]
        self.assertEqual(request.full_url, "http://127.0.0.1:8787/api/v1/projects/project%20%2F%201")
        self.assertEqual(request.get_header("Authorization"), "Bearer mfs_test-token")
        self.assertEqual(result, {"ok": True})

    @patch("urllib.request.urlopen")
    def test_binary_upload_and_download(self, urlopen):
        urlopen.return_value = FakeResponse(b'{"media":{"id":"asset"}}')
        self.client.upload_media("p1", "asset", b"video", filename="clip.mp4", mime_type="video/mp4")
        request = urlopen.call_args.args[0]
        self.assertEqual(request.data, b"video")
        self.assertEqual(request.get_header("Content-type"), "video/mp4")
        self.assertEqual(request.get_header("X-file-name"), "clip.mp4")
        urlopen.return_value = FakeResponse(b"\x00\x01\x02", {"Content-Type": "application/octet-stream"})
        self.assertEqual(self.client.download_media("p1", "asset"), b"\x00\x01\x02")

    @patch("urllib.request.urlopen")
    def test_structured_http_error(self, urlopen):
        headers = {"X-Request-Id": "req-1"}
        urlopen.side_effect = HTTPError("https://example.test", 403, "Forbidden", headers, io.BytesIO(b'{"error":{"code":"forbidden","message":"Denied"}}'))
        with self.assertRaises(MultiAIAPIError) as raised:
            self.client.list_projects()
        self.assertEqual(raised.exception.status, 403)
        self.assertEqual(raised.exception.code, "forbidden")
        self.assertEqual(raised.exception.request_id, "req-1")

    @patch("urllib.request.urlopen")
    def test_generation_idempotency_and_record_update_method(self, urlopen):
        urlopen.return_value = FakeResponse()
        self.client.create_generation_job({"projectId": "p1"}, idempotency_key="stable-key")
        request = urlopen.call_args.args[0]
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(request.get_header("Idempotency-key"), "stable-key")
        self.client.update_scene("p1", "scene_1", {"title": "Cena"})
        request = urlopen.call_args.args[0]
        self.assertEqual(request.get_method(), "PUT")
        self.assertTrue(request.full_url.endswith("/projects/p1/scenes/scene_1"))

    def test_rejects_missing_token(self):
        with self.assertRaises(ValueError):
            MultiAIClient(token="")

if __name__ == "__main__":
    unittest.main()
