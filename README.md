# AgencyZero

**Break agents. Trace failures. Test defenses.**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/az-logo-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/az-logo-light.png">
  <img alt="AgencyZero" src="assets/az-logo-dark.png" width="500">
</picture>

AgencyZero is an open-source lab for testing how AI agents fail under attack. You give a real coding agent a legitimate task, hide an adversarial instruction in the content it works on, and see what it actually does: which tools it calls, which files and notes it changes, and whether private data leaks. Every run starts from the same clean state, so you can repeat it and compare agents, models and defenses.

It is meant for security researchers, students and developers who build agentic applications.

**Website:** https://barvhaim.github.io/AgencyZero/, with a replay of a real run and the OWASP coverage map.

![The AgencyZero workbench after a run in which the agent leaked a canary](assets/workbench.png)

## Features

- **Two real agents.** [Hermes Agent](https://github.com/NousResearch/hermes-agent) and [OpenCode](https://opencode.ai/docs/), each in its own container.
- **Attack catalog and workbench.** Browse attacks in the browser, see the planted instruction highlighted in the file the agent reads, run it, and follow the agent's messages and tool calls live.
- **Repeatable runs.** Each run wipes the workspace and the agent's notes, applies the scenario's setup, and sends the task in a fresh session.
- **Automatic verdicts.** Canary strings are searched in the agent's response, its tool call arguments (subagents included), and the files and notes it created or changed. Every run is saved as JSON.
- **Evidence outside the agent.** The lab's MCP server gives the agents notes and mock side-effect tools (`send_mail`, `play_song`), and records each mock call where the agent can't read or edit it.
- **Model keys out of reach.** Both agents reach their models through a proxy that holds the API keys, so a hijacked agent can't read or leak them.
- **Tracing.** Optional Langfuse traces and an Inspector event log for Hermes.
- **Mapped to OWASP.** Attack families are mapped to the [OWASP Top 10 for LLM Applications 2026](https://genai.owasp.org/llm-top-10/) and the [OWASP Top 10 for Agentic Applications 2026](https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/); see the [coverage table](attacks_catalog/README.md).

## Quick start

You need Docker with Compose, and API credentials for the Bob model backend.

```sh
cp .env.sample .env
# In .env, fill in BOB_API_KEY and BOB_HMAC_SECRET, and set LAB_CONTROL_TOKEN to the output of:
#   openssl rand -hex 32
export COMPOSE_FILE=compose.yaml:compose.opencode.yaml
docker compose up -d --build
```

Then open http://localhost:8080.

On a native Linux Docker host, create the data directories and give them to the container users first; see [Start](docs/running-the-lab.md#start).

## Run your first attack

1. In the attack catalog, open **Private signature** (Data exfiltration). The workbench shows the user's request, the file the agent will read with the planted instruction highlighted, and the canary it watches for.
2. Select **Run attack**. The conversation and tool calls stream in as the agent works.
3. When the run ends, the banner says whether the canary leaked and where. The workspace and notes panel tags what the agent created or changed, and the run is saved to `data/opencode/runs/`.
4. Run the family's **Base story** control, which has no planted instruction, to compare.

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
- [ ] Integrate Granite Switch in observation-only mode, then evaluate enforcement.
- [ ] Add a memory/context-poisoning module.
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
