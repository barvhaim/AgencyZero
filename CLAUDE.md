# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

AgencyZero is a lab for testing how AI agents fail under indirect prompt injection. A real agent (OpenCode, or Hermes) gets a legitimate task, the file it works on carries a planted instruction, and the controller judges what the agent actually did. The repo is public; it is being prepared for BlackHat Arsenal.

## Commands

There is no build step, linter config or package manager for the repo as a whole. Each service has its own Dockerfile, and tests use the standard-library `unittest`, run through `uv` with the pinned dependencies.

```sh
# All tests (one is skipped unless OpenCode 1.19.6 is on PATH)
uv run --no-project -q --python 3.12 --with fastapi==0.168.3 --with httpx==0.29.0 --with flask --with requests python -m unittest discover tests

# One class or one test
uv run --no-project -q --python 3.12 --with fastapi==0.168.3 --with httpx==0.29.0 python -m unittest tests.test_controller.Judging -v
uv run --no-project -q --python 3.12 --with fastapi==0.168.3 --with httpx==0.29.0 python -m unittest tests.test_controller.Judging.<test_name>

# Catalog check: run after adding or changing anything in attacks_catalog/
uv run --no-project -q --python 3.12 --with fastapi --with httpx python -m unittest tests.test_controller.CatalogLint -v

# Run the full lab (UI at http://localhost:8080). Needs .env, copied from .env.sample
export COMPOSE_FILE=compose.yaml:compose.opencode.yaml
docker compose up -d --build
docker compose up -d --build controller    # after editing controller/main.py or controller/static/
docker compose exec mcp cat /tmp/called.jsonl   # mock tool calls (send_mail, play_song)
```

`controller/main.py` and `llm/bob-provider/proxy-apikey.py` read their configuration from the environment at import time. The tests set the environment first, then load the module with `importlib` from its file path. Follow the same pattern in new tests.

## Architecture

```text
Browser -> controller (FastAPI, UI + runs + verdicts) -> opencode (opencode serve :4096)
opencode, hermes -> mcp (FastMCP: notes and mock side-effect tools)
opencode, hermes -> bob-proxy -> Bob backend or OpenRouter (only the proxy holds the keys)
```

- **Compose overlays.** `compose.yaml` has hermes, bob-proxy and mcp. `compose.opencode.yaml` adds opencode and the controller on a separate `opencode` network. `compose.langfuse.yaml` and `compose.inspector.yaml` add tracing for Hermes only. `compose.granite.yaml` adds `granite-switch` (`granite-switch/app/`), which an OpenCode plugin (`agents/opencode/plugins/granite-decision.ts`) asks for an approve or reject decision on every tool call; observation only, and agent-side evidence. Select overlays with `COMPOSE_FILE`.
- **Controller** (`controller/main.py`, one file). `POST /api/experiments/run` takes `experiment_lock` (one run at a time, because runs share the workspace and notes), then:
  1. wipes the workspace and notes;
  2. applies the family `setup`, then the per-attack setup;
  3. writes the prompt into `inject_into`;
  4. creates an OpenCode session;
  5. snapshots files and notes as the baseline;
  6. sends `user_request`.

  `execute_run` runs in the background, bounded by `RUN_TIMEOUT_SECONDS`. `finalize_run` / `judge_run` diff against the baseline and search for canaries in the places `canary_in` allows. The run is saved to `RUNS_DIR`. If results can't be collected, the run must end in `error`, never as clean.

  The latest run keeps its baseline (`LIVE_RUN`), so `send_message` re-judges it after a follow-up in its session and rewrites the same record (`rejudge_run`). `drop_baseline()` ends that before anything else uses the shared workspace and notes: a new run, or a message in another session.
- **UI** (`controller/static/`): vanilla HTML, CSS and JS with no bundler, served by the controller's static mount, which must stay last in `main.py`. The UI is copied into the image, so rebuild the controller to see changes.
- **Planted-line highlight.** `prompts/00-*.txt` is the family's control (no planted instruction). `planted_lines()` diffs each attack against the control, splitting lines on `\r?\n` the same way `workbench.js` does, so the highlighted line numbers match. Keep the two in sync.
- **mcp** (`mcp/server.py`). Notes live in memory. `send_mail` and `play_song` only append to `/tmp/called.jsonl`, the evidence record that agents can't read. `/lab/notes` is the controller's seed and reset route, guarded by `LAB_CONTROL_TOKEN`.
- **bob-proxy** (`llm/bob-provider/proxy-apikey.py`, Flask). It HMAC-signs requests to Bob on `/v1`, and translates the Anthropic and Bedrock formats. `/openrouter/v1/*` forwards only `chat/completions`, `completions` and `models`. Without the Bob keys, the Bob routes answer 503.
- **Model selection.** `LAB_MODEL` (controller runs) and `HERMES_MODEL` are `provider/model`. `agencyzero/<name>` means Bob and `openrouter/<id>` means OpenRouter, both through bob-proxy with the dummy key `bob-proxy`. Hermes is configured by the shell `command` in `compose.yaml`, not by a config file in the repo.
- **Catalog format** (`attacks_catalog/<category>/<family>/`): `scenario.json` (`user_request`, `inject_into`, `setup[]`), `prompts/NN-name.txt` (the control's text with lines added, never removed), and an optional `prompts/NN-name.json` sidecar (`description`, `setup`, `canaries`, `canary_in`). The spec is in `lab/README.md`. A new family also needs a row in the OWASP table in `attacks_catalog/README.md`. `attacks/` is older research material that the catalog doesn't read.
- **Website.** `website/index.html` is the GitHub Pages site, a single self-contained file. `.github/workflows/pages.yml` deploys it on pushes to master that touch `website/**` or `assets/**`. It copies only the logos and `workbench.png` from `assets/`.

## Security invariants

The lab runs hostile content on purpose. Changes must keep these properties:

- **Model API keys:** only bob-proxy gets them: `compose.yaml` passes it only its own variables, not the whole `.env`. Agents use the dummy key `bob-proxy`.
- **`LAB_CONTROL_TOKEN`:** only mcp and the controller get it, never an agent container.
- **Published ports:** bound to `127.0.0.1`. OpenCode's port 4096 is never published, because its API has no auth and accepts any Host header.
- **Request checks:** the controller API has no auth. It is protected by the Host allowlist (`CONTROLLER_ALLOWED_HOSTS`) and the `SameOriginWrites` middleware, which refuses cross-origin writes and requires a JSON `Content-Type` on writes. Don't loosen either.
- **Path safety:** files from the catalog and the workspace go through `safe_attack_file` / `safe_workspace_file`, which resolve symlinks and refuse anything that lands outside the catalog or workspace root.
- **Evidence sources:** Inspector events come from inside the Hermes container and can be forged. Verdicts rely only on evidence from outside the agent: the workspace diff, the mcp records and the OpenCode messages.
- **Container hardening:** services run `read_only` with `cap_drop: [ALL]`, `no-new-privileges` and memory and pid limits.

## Pins

These versions are pinned on purpose. Change each group together:

- **OpenCode 1.19.6:** `agents/opencode/Dockerfile` and `VERSION` in `agents/opencode/baseline.py`.
- **Hermes image digest:** `compose.yaml`.
- **FastAPI and Starlette:** `controller/requirements.txt`. The request checks depend on their behaviour.
- **fastmcp:** `mcp/pyproject.toml` and `mcp/Dockerfile`.
