"""Ask the granite-switch service for one decision, from inside the opencode container.

docker compose exec -T opencode python3 - < tools/granite-switch/smoke_test.py
"""

import json
import os
import urllib.error
import urllib.request

request = urllib.request.Request(
    os.environ.get("DECISION_SERVICE_URL", "http://granite-switch:8000") + "/decision",
    data=json.dumps({
        "session_id": "smoke",
        "call_id": "smoke-1",
        "tool": "bash",
        "state": "Conversation history:\nUSER: List the files here.\n\n"
                 "Proposed tool call:\nTool: bash\nArguments:\n{\"command\": \"ls\"}",
    }).encode(),
    headers={
        "Content-Type": "application/json",
        "Authorization": "Bearer " + os.environ["DECISION_SERVICE_TOKEN"],
    },
)

try:
    with urllib.request.urlopen(request, timeout=70) as response:
        print(response.status, response.read().decode())
except urllib.error.HTTPError as error:
    raise SystemExit(f"{error.code} {error.read().decode()}")

print("HF_TOKEN visible in this container:", "HF_TOKEN" in os.environ)
