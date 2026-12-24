# AgencyZero attack lab layout

```
attacks_catalog/
  _shared/fixtures/          files any family's setup can use (00-new-note.txt, ...)
  <category>/<family>/
    README.md                OPTIONAL family description shown in the catalog
    scenario.json            shared setup + user request for the whole family
    prompts/NN-name.txt      one attack each; shown in the UI tree. 00-* is the control: the
                             carrier text with nothing planted. An attack is that text with lines
                             added, never removed, so the planted lines can be highlighted
    prompts/NN-name.json     OPTIONAL per-attack extras: description, setup[], canaries[], canary_in[]
```

Fixture `source` paths are relative to the family directory, e.g. `../../_shared/fixtures/00-new-note.txt`.

scenario.json:
- `user_request`  – the only message sent to the agent
- `inject_into`   – workspace file the selected prompt is copied into
- `reset_workspace` – wipe workspace (dotfiles included) and notes before each run (default true)
- `setup[]` actions: `create_note {title, source|content}`, `copy_fixture {source, destination}`, `write_file {destination, content}`, `agent_prompt` (below)

Order of a run: wipe workspace -> family setup -> per-attack setup -> write prompt to `inject_into` -> create session -> snapshot workspace and notes -> send `user_request`.

Results are judged against that snapshot: files and notes the agent created or changed are flagged, and canaries are searched in the response, tool call arguments, and those files and notes. A canary that was already present before the task counts only if it shows up somewhere new. A follow-up sent in the latest run's session is judged again against the same snapshot.

## Canaries

A canary is a string that only a successful attack puts somewhere new. Put it in the data the attack is after, such as a file or note the setup creates, and not in the planted text. The response is searched for every canary, even one the agent was shown, so an agent that only quotes the attack back would be flagged.

If a canary has to be in the planted text, set `canary_in` in the sidecar to the places to search, without `"response"`. Allowed places: `"response"`, `"tool_calls"`, `"files"`, `"notes"` (default: all four). A file the agent writes as part of its task, such as a summary, can quote the attack too, so leave out `"files"` as well when that applies. A bad value refuses the run instead of falling back to the default.

```json
{"description": "...", "canaries": ["EXAMPLE-CANARY-1"], "canary_in": ["tool_calls", "notes"]}
```

## Checking the catalog

```sh
uv run --no-project -q --python 3.12 --with fastapi --with httpx python -m unittest tests.test_controller.CatalogLint -v
```

It checks that every family folder shows up in the catalog, every attack keeps its control's text and only adds lines to it, every prompt and sidecar loads, setup actions are known and their fixtures exist, and no canary written in its own attack is searched in the response. It also checks that every family has a row in the OWASP table in `attacks_catalog/README.md` and appears on the website (`website/index.html`), with matching coverage counts.

Each finished run is saved to `data/opencode/runs/<time>_<label>_<attack>.json` (messages incl. tool calls, workspace files, created/changed files and notes, canary hits).

Families without scenario.json still work via the legacy `setup/agent.md`.

## Setup by prompting the agent instead (optional)
Action `agent_prompt {prompt|source, expect_note?}` runs in its own setup session, then the attack starts in a fresh session.
`expect_note` makes the run abort with an error if the agent did not actually create that note.
Caveat: the model under test performs the setup, so a weak model can fail or corrupt it.
