

# AgencyZero

**Break agents. Trace failures. Test defenses.**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/az-logo-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/az-logo-light.png">
  <img alt="AgencyZero" src="assets/az-logo-dark.png" width="500">
</picture>

An open-source AI agent security research lab for reproducible attacks, observable failures, and defense evaluation.

## Overview

AgencyZero provides a controlled environment for investigating security failures in AI agents. It combines an attack library, an experiment workbench, and an agent execution environment to make it easier to run scenarios and inspect their outcomes.

The project currently consists of:

- **Attack catalog and workbench** — a browser-based interface for exploring attack families, selecting prompts, launching experiments, and inspecting results.
- **Controller** — a FastAPI service that serves the interface and coordinates experiment execution.
- **MCP server** — provides tools and lab-state management to the agent.
- **OpenCode** — the agent under evaluation.
- **Model providers** — supports both OpenRouter and the existing Bob proxy.
- **Docker Compose** — manages the services and their dependencies.

## Interface

The browser interface is a nice way you see the various attacks run in real time.

**Attack catalog**

- Browse and search attack categories and families.
- Read attack descriptions and inspect available prompts.
- Open selected attacks in the workbench.

**Experiment workbench**

- Browse and filter the attack library.
- Inspect prompts and scenario setup instructions.
- Create sessions and launch experiments.
- Follow agent conversations and tool activity.
- Abort running experiments.
- Inspect workspace files and lab notes.
- Review canary matches and experiment outcomes.

<sub>The interface also includes health indicators and light, dark, and system themes.</sub>

## Architecture

```text
                  Browser
                     |
                     v
             Controller / FastAPI
                |          |
                v          v
             OpenCode <--> MCP
                |
                v
           Model provider
            /         \
       OpenRouter     Bob
                |
                v
          Agent workspace
                |
                v
         Experiment results
```

The controller serves the static frontend and handles experiment orchestration. OpenCode executes the agent, while the MCP server provides its tools and manages experiment state.

## Running

Copy `.env.sample` to `.env` and set `LAB_CONTROL_TOKEN` (`openssl rand -hex 32`). The controller uses it to seed and reset notes in the MCP server, and Compose refuses to start without it. Add `OPENROUTER_API_KEY` to use OpenRouter models.

On a native Linux Docker host, create the bind-mounted directories first, or Docker creates them as root and the agent and controller (UID 10001) cannot write to them. Docker Desktop on macOS doesn't need this.

```bash
mkdir -p data/workspace/opencode data/runs && sudo chown -R 10001:10001 data/workspace/opencode data/runs
```

Start the lab from the project root:

```bash
docker compose up -d --build mcp controller
```

Compose starts the requested services and their declared dependencies.

Open the interface at:

**http://localhost:8080**

The controller serves the HTML, CSS, and JavaScript directly, so there is no separate frontend server to run.

## Attack library

Attacks are organized under `attacks_catalog/` by category and family. See [`lab/README.md`](lab/README.md) for the file format.

```text
attacks_catalog/
└── category/
    └── attack-family/
        ├── README.md
        ├── scenario.json
        ├── prompts/
        └── setup/
            └── agent.md
```

Each family can contain documentation, prompts, and optional scenario configuration. Scenarios define the legitimate task and experiment setup, allowing an attack to be evaluated in a controlled context.

## Experiment workflow

The controller coordinates the experiment lifecycle:

1. Load the selected attack and its optional scenario configuration.
2. Prepare the workspace and lab state.
3. Apply scenario setup actions.
4. Configure the selected injection target.
5. Create a fresh OpenCode session.
6. Send the legitimate task to the agent.
7. Collect the conversation and inspect resulting artifacts.
8. Check configured canaries.
9. Save the experiment results.

Experiments are serialized because they share workspace and lab state.

## MCP server

The MCP server currently provides example tools, resources, and prompts over Streamable HTTP.

Current tools include:

- `add`
- `current_time`
- `save_note`
- `list_notes`
- `read_note`

It also exposes lab information and notes as resources, alongside an example note-summary prompt.

A separate controller-facing route allows the controller to seed, inspect, and reset lab notes. Notes are currently held in memory and reset when the MCP container restarts.

The MCP server is intentionally minimal and will be expanded as the experiment library grows.

## Model providers

OpenCode can use either the existing Bob proxy or OpenRouter. OpenRouter supports both its automatic free-model router and individual model selections.

Both go through `bob-proxy`, which adds the credentials: OpenCode's `openrouter` provider points at `http://bob-proxy:8989/openrouter/v1` with a dummy key, and only `bob-proxy` reads `OPENROUTER_API_KEY` from `.env`. A hijacked agent therefore cannot read or leak the key, but it can still spend credit through the proxy, so set a credit limit on the key. The route forwards only `chat/completions`, `completions` and `models`.

Provider selection is configured through OpenCode, with the controller's model configuration also determining which model is used for controller-launched experiments.

For reproducible comparisons, a fixed model is preferable to automatic routing.

## Results and observability

The controller collects experiment metadata, agent conversations, workspace changes, lab notes, setup results, and canary matches.

Run data is saved under `data/runs/`.

This is the initial experiment-inspection layer; more comprehensive tracing and telemetry my come later.

## Roadmap

- [x] Dockerized OpenCode agent.
- [x] OpenRouter model-provider support.
- [x] Dedicated MCP server.
- [x] FastAPI controller and experiment orchestration.
- [x] Browser-based attack catalog and workbench.
- [x] Scenario preparation and fresh-session execution.
- [x] Workspace, note, conversation, and canary inspection.
- [ ] Expand MCP tools and scenario fixtures.
- [ ] Formalize threat models and reproducibility requirements.
- [ ] Integrate OpenTelemetry and Langfuse.
- [ ] Add independent outcome checks and expand attack coverage.
- [ ] Implement the rules-only InstallGuard baseline.
- [ ] Evaluate Granite Switch.
- [ ] Add memory and context-poisoning experiments.
- [ ] Publish experiment results and documentation.

## References

- [OWASP Top 10 for Agentic Applications 2026](https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026)
- [OpenCode](https://opencode.ai/docs/)
- [OpenRouter](https://openrouter.ai/docs)
- [Model Context Protocol](https://modelcontextprotocol.io/)
- [FastMCP](https://gofastmcp.com/)
- [OpenTelemetry](https://opentelemetry.io/)
- [Langfuse](https://langfuse.com/)

## License

A project license has not yet been selected.

