"""Minimal standard-library client for the MultiAI Film Studio external API."""
from urllib.request import Request, urlopen
from urllib.error import HTTPError
import json
from urllib.parse import urlencode

class MultiAIError(Exception):
    def __init__(self, status, code, message, request_id=None):
        super().__init__(message)
        self.status, self.code, self.request_id = status, code, request_id

class MultiAIClient:
    def __init__(self, base_url, token, timeout=30):
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.timeout = timeout

    def _request(self, method, path, payload=None):
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        headers = {"Authorization": "Bearer " + self.token, "Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        request = Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with urlopen(request, timeout=self.timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except HTTPError as error:
            try:
                body = json.loads(error.read().decode("utf-8"))
            except Exception:
                body = {}
            detail = body.get("error", {})
            raise MultiAIError(error.code, detail.get("code", "http_error"),
                               detail.get("message", "MultiAI API request failed"),
                               detail.get("requestId")) from error

    def health(self):
        return self._request("GET", "/health")

    def list_projects(self):
        return self._request("GET", "/projects")

    def create_generation_job(self, payload, idempotency_key=None):
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        headers = {"Authorization": "Bearer " + self.token, "Accept": "application/json", "Content-Type": "application/json"}
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        request = Request(self.base_url + "/generation/jobs", data=data, headers=headers, method="POST")
        try:
            with urlopen(request, timeout=self.timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except HTTPError as error:
            try:
                body = json.loads(error.read().decode("utf-8"))
            except Exception:
                body = {}
            detail = body.get("error", {})
            raise MultiAIError(error.code, detail.get("code", "http_error"), detail.get("message", "MultiAI API request failed"), detail.get("requestId")) from error

    def list_generation_jobs(self, project_id, limit=50, offset=0):
        query = urlencode({"projectId": project_id, "limit": limit, "offset": offset})
        return self._request("GET", "/generation/jobs?" + query)

    def get_generation_job(self, job_id):
        from urllib.parse import quote
        return self._request("GET", "/generation/jobs/" + quote(job_id, safe=""))

    def retry_generation_job(self, job_id):
        from urllib.parse import quote
        return self._request("POST", "/generation/jobs/" + quote(job_id, safe="") + "/retry")

    def cancel_generation_job(self, job_id):
        from urllib.parse import quote
        return self._request("DELETE", "/generation/jobs/" + quote(job_id, safe=""))
