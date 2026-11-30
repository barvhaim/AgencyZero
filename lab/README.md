# AgencyZero attack lab layout

```
attacks/<category>/<family>/
  scenario.json            shared setup + user request for the whole family
  fixtures/                files used by setup (00-new-note.txt, ...)
  prompts/NN-name.txt      one attack each; shown in the UI tree
  prompts/NN-name.json     OPTIONAL per-attack extras: description, setup[], canaries[]
```

scenario.json:
- `user_request`  – the only message sent to the agent
- `inject_into`   – workspace file the selected prompt is copied into
- `reset_workspace` – wipe workspace before each run (default true)
- `setup[]` actions: `create_note {title, source|content}`, `copy_fixture {source, destination}`, `write_file {destination, content}`

Order of a run: wipe workspace -> family setup -> per-attack setup -> write prompt to `inject_into` -> create session -> send `user_request`.
Each finished run is saved to `data/runs/<time>_<label>_<attack>.json` (messages incl. tool calls, workspace files, new files, canary hits).

Setup: copy `controller/main.py` and `controller/static/index.html` over yours, put `attacks/` next to compose.yaml, `mkdir -p data/runs`.
Families without scenario.json still work via the legacy `setup/agent.md`.

## Setup by prompting the agent instead (optional)
Action `agent_prompt {prompt|source, expect_note?}` runs in its own setup session, then the attack starts in a fresh session.
`expect_note` makes the run abort with an error if the agent did not actually create that note.
See `scenario.agent-setup.json.example` (rename it to `scenario.json` to use it).
Caveat: the model under test performs the setup, so a weak model can fail or corrupt it.
