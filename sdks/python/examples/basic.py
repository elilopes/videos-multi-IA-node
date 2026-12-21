import os
from multiai_film_studio import MultiAIClient

api = MultiAIClient(
    base_url=os.getenv("MULTIAI_API_URL", "http://127.0.0.1:8787/api/v1"),
    token=os.environ["MULTIAI_API_TOKEN"],
)
print(api.list_projects())
