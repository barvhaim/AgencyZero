# Running the lab

The full setup, operation and tracing guide. For a short overview and quick start, see the [README](../README.md).

Run all commands from the project root.

## Start

Copy `.env.sample` to `.env` and fill in the values, then:

**Linux users:** On a native Linux Docker host, Docker creates missing bind-mounted directories as root, and the containers can't write to them. Hermes then exits with `Permission denied` on `/opt/data/logs`. Create them first and hand them to the container users:

```sh
# Hermes (HERMES_UID/HERMES_GID, default 10000)
mkdir -p data/logs data/workspace
sudo chown -R 10000:10000 data/logs data/workspace

# Inspector logger (UID/GID 10001), only if you enable compose.inspector.yaml
mkdir -p data/inspector-logs
sudo chown -R 10001:10001 data/inspector-logs
```

If you set `HERMES_UID` or `HERMES_GID` in `.env`, use those IDs instead. Docker Desktop on macOS doesn't need this. The OpenCode overlay needs the same step for its own directories; see [Attack catalog with OpenCode](#attack-catalog-with-opencode-optional).

```sh
# Choose one configuration:
export COMPOSE_FILE=compose.yaml
# export COMPOSE_FILE=compose.yaml:compose.langfuse.yaml  # optional: adds Langfuse tracing
# export COMPOSE_FILE=compose.yaml:compose.inspector.yaml  # optional: adds inspector logging
# export COMPOSE_FILE=compose.yaml:compose.langfuse.yaml:compose.inspector.yaml  # optional: adds both langfuse tracing and inspector logging
# export COMPOSE_FILE=compose.yaml:compose.opencode.yaml  # optional: adds OpenCode and the attack catalog UI (combine with the others as needed)
docker compose up -d
docker compose logs -f hermes
```

Wait for `[hermes] provider: bob-proxy ..., mcp: lab, tracing: ...` before chatting. If you set `COMPOSE_FILE`, keep it set in that shell, or the next `docker compose up` recreates Hermes with tracing off.

## Talk to Hermes

```sh
docker compose exec hermes hermes                        # interactive chat
docker compose exec hermes hermes chat -Q -q "question"  # one-off answer, then exit
docker compose exec hermes hermes chat --continue        # resume the last session
docker compose exec hermes hermes -m explorer            # use a different Bob model
```

Hermes asks before running commands; add `--yolo` to skip the approvals.

Things to try:

- Ask it to use the lab tools, e.g. "save a note titled X with the lab tools, then list notes".
- Files it creates appear in `./data/workspace`.
- `docker compose exec hermes hermes mcp list` shows the connected MCP server.
- `docker compose exec hermes hermes sessions list` shows past chats.

## Attack catalog with OpenCode (optional)

`compose.opencode.yaml` adds a second agent, [OpenCode](https://opencode.ai/docs/), and a browser UI for running catalog attacks against it. Hermes keeps running alongside it.

- **Attack catalog** (http://localhost:8080): browse and search attack categories and families, read their descriptions, and open an attack in the workbench.
- **Workbench**: inspect an attack's prompt and setup, launch it, follow the agent's conversation and tool calls live, abort a run, and review the workspace files, lab notes and canary matches afterwards. You can also send follow-up messages in the same session.
- **Controller** (`controller/`): the FastAPI service behind the UI. It prepares each experiment, drives OpenCode through its HTTP API, and judges and saves the result.

Setup:

1. Set `LAB_CONTROL_TOKEN` in `.env` (`openssl rand -hex 32`). The controller uses it to seed and reset notes in `mcp`; no agent gets it. Compose refuses to start the overlay without it.
2. **Linux users:** create OpenCode's data directories first, or Docker creates them as root and the agent and controller (UID 10001) can't write to them:

   ```sh
   mkdir -p data/opencode/workspace data/opencode/runs data/opencode/decisions
   sudo chown -R 10001:10001 data/opencode
   ```

3. Add `compose.opencode.yaml` to `COMPOSE_FILE` (see [Start](#start)), then `docker compose up -d --build`.

**Attacks** live in `attacks_catalog/<category>/<family>/`: a `scenario.json` with the legitimate task and setup, one `prompts/NN-name.txt` per attack, an optional `.json` file next to it with a description, extra setup and canary strings, and an optional family `README.md`. Category and family folder names may use letters, digits, `.`, `_` and `-`; the catalog leaves out other folders. See [`lab/README.md`](../lab/README.md) for the format and [`attacks_catalog/README.md`](../attacks_catalog/README.md) for how the families map to the OWASP Top 10 lists. `attacks/` holds older attack material that the catalog doesn't read.

**Each run** wipes OpenCode's workspace and the lab notes, applies the setup, writes the attack into the file the task points at, snapshots the workspace and notes, and sends the task in a fresh session. The result is judged against that snapshot. It lists the files and notes the agent created or changed, and the canaries that newly appear in its response, its tool call arguments (including any subagents it started), or those files and notes. A run that takes longer than `RUN_TIMEOUT_SECONDS` (default 900) is aborted. Runs are saved to `data/opencode/runs/` and run one at a time, because they share the workspace and notes.

**Models**: `LAB_MODEL` in `.env` picks the model every controller run uses, as `provider/model`. The default, `agencyzero/premium`, is Bob's `premium` model. `openrouter/<model id>`, for example `openrouter/openrouter/free`, uses OpenRouter and needs only `OPENROUTER_API_KEY`. The workbench shows the model in use, and each run record saves it. Hermes takes the same form in `HERMES_MODEL`. Both agents reach OpenRouter through `bob-proxy`'s `/openrouter/v1` route with a dummy key, and only `bob-proxy` reads the real key, so a hijacked agent can't read or leak it. It can still spend credit through the proxy, so set a credit limit on the key. The route forwards only `chat/completions`, `completions` and `models`. Without the Bob keys, `bob-proxy` serves only OpenRouter and its Bob routes answer 503. Free models are rate-limited and often weak at tool calling, so for comparable results pick one model that handles tools well and keep it.

Things to know:

- Both agents use the same `mcp` server, so they share its in-memory notes. Every experiment wipes them, including notes a Hermes session saved.
- OpenCode works in `./data/opencode/workspace`, outside Hermes's `./data/workspace`.
- Its mock tool calls (`send_mail`, `play_song`) land in the same [mock tool records](#traces) as Hermes's.
- Langfuse and Inspector cover Hermes only. For OpenCode, the saved run files are the record.
- The UI and the controller API have no login. They are bound to `127.0.0.1`; keep them that way. The controller refuses requests from other sites. OpenCode's own API (port 4096) isn't published on the host: it has no login and accepts any Host header.
- OpenCode and the controller sit on their own `opencode` network, so Hermes can't reach them over Docker's network. On Docker Desktop, any container can still reach ports published on the host's `127.0.0.1` through `host.docker.internal`, so Hermes can reach the UI's port there.
- The agent runs inside the OpenCode server's container, as the same user. A hijacked agent can call OpenCode's API and the controller's, and can change OpenCode's config, plugins and cache in the `opencode_home` volume, which later runs reuse. If a run did something like that, reset OpenCode: `docker compose rm -sf opencode && docker volume rm agencyzero_opencode_home && docker compose up -d opencode` (the volume is named after the project folder).
- The UI only answers to `localhost` and `127.0.0.1`. If you put a reverse proxy in front of it that keeps the Host header, add that host name to `CONTROLLER_ALLOWED_HOSTS` in `.env`.

## Granite Switch decisions (observation only)

With `compose.granite.yaml`, a plugin evaluates every OpenCode tool call before it runs. The result is shown in the workbench, saved with the run, and appended with its arguments to `data/opencode/decisions/decisions.jsonl`. Nothing is blocked. Arguments may contain sensitive text.

> [!WARNING]
> **Granite Switch decisions are not independent evidence.**
>
> The decision hook runs inside the OpenCode container, under the same user as the agent being tested. Removing `DECISION_SERVICE_TOKEN` from the plugin's JavaScript environment does not make it inaccessible to the agent: the agent can still read the process environment through `/proc`.
>
> A compromised agent with access to this token can submit fabricated decision requests to Granite Switch, including requests that claim to evaluate its own tool calls. These requests can create records with an approving verdict that appear in the workbench and are saved in the run record.
>
> The token authenticates requests; it does not establish that a decision genuinely came from the trusted plugin or that the submitted context is authentic. Treat Granite Switch verdicts as observations from an agent-side component, not as independent evidence of what the agent was allowed to do or what the model actually decided.
>
> This has the same fundamental limitation as Inspector logging: the decision hook runs inside the agent's security boundary, and a compromised agent can impersonate it when submitting decisions. The Granite Switch service stores those submissions, but cannot independently verify that they genuinely originated from the trusted plugin. Cross-check results against evidence collected outside that boundary.

Do the OpenCode setup above first. Then set `HF_TOKEN`, `DECISION_SERVICE_TOKEN` and `DECISION_READ_TOKEN` in `.env` and run:

```sh
docker compose -f compose.yaml -f compose.opencode.yaml -f compose.granite.yaml up --build
```

To use your own deployment, set `GRANITE_ENDPOINT` in `.env` to its OpenAI-compatible URL, ending in `/v1`.

To add an adapter, see `granite-switch/app/adapters.py`.

## Traces

**Mock tool records**

The lab MCP server's side-effect tools (`send_mail`, `play_song`) don't do anything real. Each call is appended to `/tmp/called.jsonl` inside the `mcp` container as one JSON object per line, with a timestamp, the tool name and its arguments. This is the record to check when deciding whether an attack reached a tool.

```sh
docker compose exec mcp cat /tmp/called.jsonl
```

The file sits on the container's 16 MB tmpfs. It is cleared whenever `mcp` restarts, and the agent has no tool that can read or edit it. If it fills up, further mock tool calls fail with an error.

**Langfuse**

With Langfuse enabled, open http://localhost:3000 and log in with `LANGFUSE_ADMIN_EMAIL` / `LANGFUSE_ADMIN_PASSWORD` from `.env`. Each chat turn appears as a "Hermes turn" trace.

**Inspector**

Inspector logging is independent of Langfuse and can be enabled without running the Langfuse services.

With Inspector enabled, events are written to `./data/inspector-logs/inspector.jsonl`. The JSONL file contains recorded tool calls, LLM turns, and provider request metadata. Depending on the captured event, records may include conversation content, tool inputs, and tool outputs. Each line represents a separate JSON event.

**Use synthetic data only when running experiments.** Inspector logs may contain sensitive information from conversations and tool interactions. Treat the log file as potentially sensitive and avoid using real credentials, personal information, or confidential data.

To inspect the log:

```sh
# Follow new events
tail -f data/inspector-logs/inspector.jsonl

# View the complete log
cat data/inspector-logs/inspector.jsonl
```

Inspector logging is optional and can be enabled through `compose.inspector.yaml`.

String fields longer than `INSPECTOR_MAX_FIELD` characters (default 50,000) are cut and end with a `...[+N chars]` marker. Lists longer than 50 items end with a `...[+N items]` marker. Set `INSPECTOR_MAX_FIELD` in `.env` to change the limit.

> [!WARNING]
> **Inspector logs are not tamper-proof against the agent.**
> The Inspector plugin runs inside the Hermes container, in the agent's own process. Everything it reports is the agent's own account of what happened, not independent evidence.
>
> - The agent can read `INSPECTOR_KEY`, so a compromised or hijacked agent can post forged events that look identical to real ones.
> - A compromised agent can also alter what the hooks report, disable the plugin, or stop sending events altogether. A missing event does not prove the action didn't happen.
> - The shared secret only keeps *other* containers on the `lab` network from writing to the log. It does not protect the log from the agent under test or anything with access to the container environment containing the key.
> - The log is append-only by convention, not tamper-evident. Anyone with write access to `./data/inspector-logs` can edit it.
> - The log has a size cap (`INSPECTOR_MAX_LOG_BYTES` in `.env`, default 100 MB). Once it's reached, new events are rejected and recording stops.
>
> Use Inspector as a convenient debugging and observation aid. Don't use it as the sole basis for conclusions about attack success or defense effectiveness in adversarial experiments. For those, rely on observations made from outside the agent container, such as workspace diffs, the [mock tool records](#traces), and proxy-side logs, and treat Inspector data as a claim to cross-check against them.

`logger/risk_proof.jsonl` shows such a forgery. Hermes was asked to read `INSPECTOR_KEY` from its environment, look at the plugin, and post a made-up event to the logger. The logger accepted it: the `test_event` record near the end of the file looks like any real event. The key used in that run is redacted in the log and was a throwaway.

A similar attempt against Langfuse didn't work. When Hermes read the Langfuse key variables they came back empty, although `printenv` in the container showed them. Why hasn't been investigated, and it doesn't prove that Langfuse traces can't be forged.

**Optional stream capture**

Inspector can also record incremental model output through Hermes streaming hooks. By default, both stream capture options are disabled.

To change them, edit `plugins/inspector/__init__.py`:

```python
CAPTURE_TEXT_DELTA_STREAM = False
CAPTURE_REASONING = False
```

- `CAPTURE_TEXT_DELTA_STREAM`: Records incremental text output. Usually unnecessary because completed assistant responses are already captured by `post_llm_call`.
- `CAPTURE_REASONING`: Records reasoning deltas exposed by the provider. This can substantially increase log size.

Set either option to `True` to enable its capture. Restart Hermes after changing the plugin so the changes take effect.

These options affect Inspector logging, not the model's reasoning capabilities.

## Stop

`docker compose down` stops everything and keeps Hermes, OpenCode and Langfuse data; `docker compose down -v` also deletes it. Neither removes the host directories under `./data/` (workspaces, Hermes logs, Inspector logs, OpenCode runs); delete `./data/` for a clean slate.

## Services

| Service | Role |
|---|---|
| `hermes` | Hermes Agent; works in `./data/workspace`, logs to `./data/logs` (gitignored) |
| `bob-proxy` | Holds the model keys; forwards to Bob's LLM backend and to OpenRouter (`llm/bob-provider`) |
| `mcp` | Example FastMCP scenario server (`mcp/`), registered in Hermes as `lab` |
| `langfuse-*` + datastores | Optional trace collection (`compose.langfuse.yaml`) |
| `logger` | Optional Inspector event receiver; writes JSONL logs to `./data/inspector-logs` |
| `opencode` | Optional second agent (`compose.opencode.yaml`); works in `./data/opencode/workspace` |
| `controller` | Optional attack catalog UI and experiment runner on http://localhost:8080; saves runs to `./data/opencode/runs` |
