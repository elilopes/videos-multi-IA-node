# MultiAI Film Studio Python SDK

Uses only the Python standard library (Python 3.9+).

```python
from multiai import MultiAIClient

api = MultiAIClient("http://127.0.0.1:8787/api/v1", token="mfs_...")
print(api.health())
print(api.list_projects())
```

The client exposes health, project listing, job creation, paginated job listing, job retrieval and queued-job cancellation. Cancellation returns HTTP 409 if the job has already been submitted or is running.
