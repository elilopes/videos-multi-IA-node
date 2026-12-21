"""Small standard-library client for the MultiAI Film Studio external API."""
from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Mapping

DEFAULT_BASE_URL = "http://127.0.0.1:8787/api/v1"


class MultiAIAPIError(RuntimeError):
    def __init__(self, message: str, *, status: int = 0, code: str = "api_error",
                 details: Any = None, request_id: str | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.details = details
        self.request_id = request_id


class MultiAIClient:
    def __init__(self, *, token: str, base_url: str = DEFAULT_BASE_URL, timeout: float = 30.0) -> None:
        if not isinstance(token, str) or not token.strip():
            raise ValueError("token Bearer obrigatório.")
        parsed = urllib.parse.urlparse(base_url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise ValueError("base_url deve ser uma URL HTTP(S).")
        if timeout <= 0:
            raise ValueError("timeout deve ser positivo.")
        self.token = token
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    @staticmethod
    def _segment(value: str) -> str:
        return urllib.parse.quote(str(value), safe="")

    @staticmethod
    def _query(values: Mapping[str, Any] | None) -> str:
        if not values:
            return ""
        clean = {key: value for key, value in values.items() if value is not None and value != ""}
        return "?" + urllib.parse.urlencode(clean) if clean else ""

    def request(self, path: str, *, method: str = "GET", body: Any = None,
                headers: Mapping[str, str] | None = None, raw: bool = False,
                idempotency_key: str | None = None, timeout: float | None = None) -> Any:
        request_headers = {"Authorization": f"Bearer {self.token}", "Accept": "application/json"}
        request_headers.update(headers or {})
        data = body
        if body is not None and not isinstance(body, (bytes, bytearray, memoryview)):
            data = json.dumps(body).encode("utf-8")
            request_headers.setdefault("Content-Type", "application/json")
        if idempotency_key:
            request_headers["Idempotency-Key"] = idempotency_key
        url = self.base_url + (path if path.startswith("/") else "/" + path)
        req = urllib.request.Request(url, data=data, headers=request_headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout or self.timeout) as response:
                payload = response.read()
                if raw:
                    return payload
                if not payload:
                    return None
                content_type = response.headers.get("Content-Type", "")
                if "json" in content_type:
                    return json.loads(payload.decode("utf-8"))
                return payload.decode("utf-8")
        except urllib.error.HTTPError as exc:
            payload = exc.read()
            try:
                parsed = json.loads(payload.decode("utf-8")) if payload else {}
            except (UnicodeDecodeError, json.JSONDecodeError):
                parsed = {}
            error = parsed.get("error", parsed) if isinstance(parsed, dict) else {}
            raise MultiAIAPIError(
                error.get("message") or str(exc.reason),
                status=exc.code,
                code=error.get("code", "http_error"),
                details=error.get("details"),
                request_id=exc.headers.get("X-Request-Id"),
            ) from exc

    def health(self): return self.request("/health")
    def list_projects(self): return self.request("/projects")
    def create_project(self, name: str, description: str | None = None):
        body = {"name": name}
        if description is not None: body["description"] = description
        return self.request("/projects", method="POST", body=body)
    def get_project(self, project_id: str): return self.request(f"/projects/{self._segment(project_id)}")
    def update_project(self, project_id: str, body: dict): return self.request(f"/projects/{self._segment(project_id)}", method="PATCH", body=body)
    def snapshot(self, project_id: str): return self.request(f"/projects/{self._segment(project_id)}/snapshot")
    def timeline(self, project_id: str, **options): return self.request(f"/projects/{self._segment(project_id)}/timeline{self._query(options)}")
    def search_project(self, project_id: str, **options): return self.request(f"/projects/{self._segment(project_id)}/search{self._query(options)}")
    def build_context(self, project_id: str, body: dict): return self.request(f"/projects/{self._segment(project_id)}/context", method="POST", body=body)

    def list_scenes(self, project_id: str, **options): return self.request(f"/projects/{self._segment(project_id)}/scenes{self._query(options)}")
    def create_scene(self, project_id: str, body: dict): return self.request(f"/projects/{self._segment(project_id)}/scenes", method="POST", body=body)
    def get_scene(self, project_id: str, scene_id: str): return self.request(f"/projects/{self._segment(project_id)}/scenes/{self._segment(scene_id)}")
    def update_scene(self, project_id: str, scene_id: str, body: dict): return self.request(f"/projects/{self._segment(project_id)}/scenes/{self._segment(scene_id)}", method="PATCH", body=body)
    def delete_scene(self, project_id: str, scene_id: str): return self.request(f"/projects/{self._segment(project_id)}/scenes/{self._segment(scene_id)}", method="DELETE")

    def list_characters(self, project_id: str, **options): return self.request(f"/projects/{self._segment(project_id)}/characters{self._query(options)}")
    def create_character(self, project_id: str, body: dict): return self.request(f"/projects/{self._segment(project_id)}/characters", method="POST", body=body)
    def get_character(self, project_id: str, character_id: str): return self.request(f"/projects/{self._segment(project_id)}/characters/{self._segment(character_id)}")
    def update_character(self, project_id: str, character_id: str, body: dict): return self.request(f"/projects/{self._segment(project_id)}/characters/{self._segment(character_id)}", method="PATCH", body=body)
    def delete_character(self, project_id: str, character_id: str): return self.request(f"/projects/{self._segment(project_id)}/characters/{self._segment(character_id)}", method="DELETE")

    def list_providers(self): return self.request("/providers")
    def list_provider_models(self, provider_id: str): return self.request(f"/providers/{self._segment(provider_id)}/models")
    def provider_accounts(self): return self.request("/providers/accounts")
    def list_credentials(self): return self.request("/providers/credentials")
    def save_credential(self, provider_id: str, body: dict): return self.request(f"/providers/{self._segment(provider_id)}/credentials", method="PUT", body=body)
    def delete_credential(self, provider_id: str): return self.request(f"/providers/{self._segment(provider_id)}/credentials", method="DELETE")
    def test_credential(self, provider_id: str): return self.request(f"/providers/{self._segment(provider_id)}/credentials/test", method="POST", body={})

    def estimate_generation(self, body: dict): return self.request("/generation/estimates", method="POST", body=body)
    def list_generation_jobs(self, project_id: str, **options): return self.request(f"/generation/jobs{self._query({'projectId': project_id, **options})}")
    def create_generation_job(self, body: dict, *, idempotency_key: str | None = None):
        return self.request("/generation/jobs", method="POST", body=body, idempotency_key=idempotency_key)
    def get_generation_job(self, job_id: str): return self.request(f"/generation/jobs/{self._segment(job_id)}")
    def cancel_generation_job(self, job_id: str): return self.request(f"/generation/jobs/{self._segment(job_id)}", method="DELETE")
    def retry_generation_job(self, job_id: str): return self.request(f"/generation/jobs/{self._segment(job_id)}/retry", method="POST", body={})

    def list_media(self, project_id: str, **options): return self.request(f"/projects/{self._segment(project_id)}/media{self._query(options)}")
    def get_media(self, project_id: str, asset_id: str): return self.request(f"/projects/{self._segment(project_id)}/media/{self._segment(asset_id)}")
    def delete_media(self, project_id: str, asset_id: str): return self.request(f"/projects/{self._segment(project_id)}/media/{self._segment(asset_id)}", method="DELETE")
    def upload_media(self, project_id: str, asset_id: str, data: bytes, *, filename: str | None = None, mime_type: str = "application/octet-stream"):
        headers = {"Content-Type": mime_type}
        if filename: headers["X-File-Name"] = filename
        return self.request(f"/projects/{self._segment(project_id)}/media/{self._segment(asset_id)}/content", method="PUT", body=data, headers=headers)
    def download_media(self, project_id: str, asset_id: str) -> bytes:
        return self.request(f"/projects/{self._segment(project_id)}/media/{self._segment(asset_id)}/content", raw=True)
    def render_project(self, project_id: str, body: dict, *, timeout: float = 600.0):
        return self.request(f"/projects/{self._segment(project_id)}/post-production/renders", method="POST", body=body, timeout=timeout)
    def get_export(self, project_id: str, export_id: str): return self.request(f"/projects/{self._segment(project_id)}/post-production/exports/{self._segment(export_id)}")
    def download_export(self, project_id: str, export_id: str) -> bytes:
        return self.request(f"/projects/{self._segment(project_id)}/post-production/exports/{self._segment(export_id)}/content", raw=True)
