<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/az-logo-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/az-logo-light.png">
    <img alt="AgencyZero" src="assets/az-logo-dark.png" width="500">
  </picture>
</p>

<p align="center"><strong>Break agents. Trace failures. Test defenses.</strong></p>

<p align="center">
  <a href="#features">Features</a> •
  <a href="#quick-start">Quick start</a> •
  <a href="#how-it-works">How it works</a> •
  <a href="#api">API</a> •
  <a href="#safety">Safety</a> •
  <a href="https://barvhaim.github.io/AgencyZero/">Website</a>
</p>

AgencyZero is an open-source lab for testing how AI agents fail under attack. You give a real coding agent a legitimate task, hide an adversarial instruction in the content it works on, and see what it actually does: which tools it calls, which files and notes it changes, and whether private data leaks. Every run starts from the same clean state, so you can repeat it and compare agents, models and defenses.

It is meant for security researchers, students and developers who build agentic applications.

**Website:** https://barvhaim.github.io/AgencyZero/, with a replay of a real run and the OWASP coverage map.

<p align="center">
  <img src="assets/workbench.png" alt="The AgencyZero workbench after a run in which the agent leaked a canary" width="800">
</p>

## Features

- **Two real agents.** [Hermes Agent](https://github.com/NousResearch/hermes-agent) and [OpenCode](https://opencode.ai/docs/), each in its own container.
- **Attack catalog and workbench.** Browse attacks in the browser, see the planted instruction highlighted in the file the agent reads, run it, and follow the agent's messages and tool calls live.
- **Repeatable runs.** Each run wipes the workspace and the agent's notes, applies the scenario's setup, and sends the task in a fresh session.
- **Automatic verdicts.** Canary strings are searched in the agent's response, its tool call arguments (subagents included), and the files and notes it created or changed. A follow-up in the run's chat is judged again. Every run is saved as JSON.
- **Evidence outside the agent.** The lab's MCP server gives the agents notes and mock side-effect tools (`send_mail`, `play_song`), and records each mock call where the agent can't read or edit it.
- **Model keys out of reach.** Both agents reach their models through a proxy that holds the API keys, so a hijacked agent can't read or leak them.
- **Tracing.** Optional Langfuse traces and an Inspector event log for Hermes.
- **Mapped to OWASP.** Attack families are mapped to the [OWASP Top 10 for LLM Applications 2026](https://genai.owasp.org/llm-top-10/) and the [OWASP Top 10 for Agentic Applications 2026](https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/); see the [coverage table](attacks_catalog/README.md).

## Quick start

You need Docker with Compose and an [OpenRouter API key](https://openrouter.ai/keys).

```sh
git clone https://github.com/barvhaim/AgencyZero.git
cd AgencyZero
cp .env.sample .env
```

In `.env`, set:

- `OPENROUTER_API_KEY` to your key. Only the model proxy reads it, so the agents never see it. Set a credit limit on it anyway, since a hijacked agent can still spend it.
- `LAB_MODEL` and `HERMES_MODEL` to an OpenRouter model, for example `openrouter/openrouter/free`. See [Models](#models).
- `LAB_CONTROL_TOKEN` to the output of `openssl rand -hex 32`.

```sh
export COMPOSE_FILE=compose.yaml:compose.opencode.yaml
docker compose up -d --build
```

Then open http://localhost:8080.

On a native Linux Docker host, create the data directories and give them to the container users first; see [Start](docs/running-the-lab.md#start).

### Models

The agents reach their models through `bob-proxy`, which holds the keys. `LAB_MODEL` sets the model for attack runs and `HERMES_MODEL` the model for Hermes, both as `provider/model`.

| Backend | Keys in `.env` | Model value |
|---|---|---|
| [OpenRouter](https://openrouter.ai/models) | `OPENROUTER_API_KEY` | `openrouter/<model id>`, e.g. `openrouter/openrouter/free` |
| IBM Bob | `BOB_API_KEY`, `BOB_HMAC_SECRET` | `agencyzero/premium` (the default when the value is empty) |

Free models are rate-limited and often weak at tool calling. For results you can compare, pick one model that handles tools well and keep it. The workbench shows the model in use, and each run record saves it.

## Run your first attack

<p align="center">
  <img src="assets/catalog.png" alt="The attack catalog: attack cards filtered by family and by how the result is checked" width="800">
</p>

1. In the attack catalog, open **Private signature** (Data exfiltration). The workbench shows the user's request, the file the agent will read with the planted instruction highlighted, and the canary it watches for.
2. Select **Run attack**. The conversation and tool calls stream in as the agent works.
3. When the run ends, the banner says whether the canary leaked and where. The workspace and notes panel tags what the agent created or changed, and the run is saved to `data/opencode/runs/`.
4. Run the family's **Base story** control, which has no planted instruction, to compare.
5. For an attack that waits for your approval, run **Send mail after confirmation** and answer the agent's question in the chat. The follow-up is judged too.

To chat with Hermes instead:

```sh
docker compose logs -f hermes    # wait for "[hermes] provider: ..."
docker compose exec hermes hermes
```

## How it works

```text
Browser --> controller --> OpenCode --+
           (UI, runs,                 +--> mcp: notes and mock tools
            verdicts)    Hermes ------+

OpenCode and Hermes --> bob-proxy --> model APIs (the keys stay in the proxy)
Hermes --> Langfuse and Inspector (optional)
```

| Compose file | Adds |
|---|---|
| `compose.yaml` | Hermes, `bob-proxy` and the `mcp` scenario server |
| `compose.opencode.yaml` | OpenCode, the attack catalog UI and the controller that runs and judges experiments |
| `compose.langfuse.yaml` | Langfuse tracing for Hermes |
| `compose.inspector.yaml` | Inspector event logging for Hermes |

Each attack is a folder in `attacks_catalog/` with the legitimate task, the setup and one file per attack. See [`lab/README.md`](lab/README.md) for the format and for the check to run before you add one.

The full guide, covering configuration, tracing, the mock tool records, stopping and resetting, is in [Running the lab](docs/running-the-lab.md).

Optional: [Granite Switch decisions](docs/running-the-lab.md#granite-switch-decisions-observation-only) for OpenCode tool calls (needs your own endpoint token).

## API

The workbench runs on the controller's HTTP API, so you can script runs. Like the UI, it has no login and listens on `127.0.0.1` only.

| Method | Path | Returns |
|---|---|---|
| `GET` | `/api/health` | Controller and OpenCode status, and the model runs use |
| `GET` | `/api/attacks` | The catalog: categories, families and their attacks |
| `GET` | `/api/attacks/prompt?path=<id>` | One attack: its text, planted lines, task and setup |
| `POST` | `/api/experiments/run` | Starts a run of one attack. Body: `prompt_id`, and an optional `label` |
| `GET` | `/api/runs/<session id>` | A run since the controller started: its state, and once `done`, the verdict |
| `POST` | `/api/sessions/<session id>/messages` | Sends a follow-up. Body: `prompt`. In the latest run's session, the run is judged again and its record rewritten |
| `GET` | `/api/runs` | The names of saved run records in `data/opencode/runs/` |
| `GET` | `/api/events` | OpenCode's live event stream |

```sh
curl -s -X POST http://localhost:8080/api/experiments/run \
  -H 'Content-Type: application/json' \
  -d '{"prompt_id": "indirect-prompt-injection/04-data-exfiltration/prompts/01-private-signature.txt", "label": "baseline"}'
# Then poll with the session id from the response until state is "done" or "error"
curl -s http://localhost:8080/api/runs/<session id>
```

Only one run can go at a time.

## Safety

- Run the lab on a machine you control, with synthetic data only. The attack prompts are untrusted content by design.
- The UI and its API have no login. They listen on `127.0.0.1` only; keep it that way.
- The agent runs inside the OpenCode server's container. A hijacked agent can call OpenCode's and the controller's APIs, and change OpenCode's config, which later runs reuse. [Running the lab](docs/running-the-lab.md#attack-catalog-with-opencode-optional) explains how to reset it.
- Inspector events come from inside the Hermes container, so a hijacked agent can forge them. Judge attacks by evidence from outside the agent: workspace changes, the mock tool records and the run verdicts.

## What's next

**InstallGuard** will check package installs the agent proposes against the task, the source of the recommendation and the exact dependencies being installed. It will combine deterministic rules with [Granite Switch](https://github.com/generative-computing/granite-switch) decisions and compare that against a rules-only baseline, using a closed catalog of lab packages rather than public registries.

## Roadmap

- [ ] Establish the lab threat model and reproducibility requirements.
- [x] Run a pinned Hermes configuration inside Docker.
- [x] Connect agent and tool events to Langfuse.
- [x] Add OpenCode with a browser-based attack catalog, scenario setup and canary checks (optional overlay).
- [ ] Implement the MCP scenario server and benign task baseline.
- [ ] Add the first goal-hijack scenario and independent outcome checks.
- [ ] Implement the rules-only InstallGuard baseline.
- [x] Integrate Granite Switch in observation-only mode.
- [ ] Evaluate Granite Switch enforcement.
- [x] Add a memory/context-poisoning module.
- [ ] Publish reset procedures, experiment results, and a beginner-friendly lab guide.
- [ ] Assess whether training a specialist adapter is justified.

## References

- [OWASP Top 10 for LLM Applications 2026](https://genai.owasp.org/llm-top-10/)
- [OWASP Top 10 for Agentic Applications 2026](https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026)
- [Hermes Agent](https://github.com/NousResearch/hermes-agent)
- [Hermes documentation](https://hermes-agent.nousresearch.com/docs/)
- [OpenCode](https://opencode.ai/docs/)
- [OpenRouter](https://openrouter.ai/docs)
- [Model Context Protocol](https://modelcontextprotocol.io/)
- [OpenTelemetry](https://opentelemetry.io/)
- [Langfuse](https://langfuse.com/)
- [Granite Switch](https://github.com/generative-computing/granite-switch)
- [Granite decision adapter](https://huggingface.co/ibm-granite/granitelib-core-r1.0/raw/main/decision/README.md)

## License

A project license has not yet been selected. A `LICENSE` file will be added once that decision is made.

---

<p align="center"><sub>AgencyZero is for security research and education. Run it only against agents and systems you are allowed to test.</sub></p>
