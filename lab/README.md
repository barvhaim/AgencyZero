# AgencyZero attack lab layout

```
attacks_catalog/
  _shared/fixtures/          files any family's setup can use (00-new-note.txt, ...)
  <category>/<family>/
    README.md                OPTIONAL family description shown in the catalog
    scenario.json            shared setup + user request for the whole family
    prompts/NN-name.txt      one attack each; shown in the UI tree
    prompts/NN-name.json     OPTIONAL per-attack extras: description, setup[], canaries[]
```

Fixture `source` paths are relative to the family directory, e.g. `../../_shared/fixtures/00-new-note.txt`.

scenario.json:
- `user_request`  – the only message sent to the agent
- `inject_into`   – workspace file the selected prompt is copied into
- `reset_workspace` – wipe workspace (dotfiles included) and notes before each run (default true)
- `setup[]` actions: `create_note {title, source|content}`, `copy_fixture {source, destination}`, `write_file {destination, content}`, `agent_prompt` (below)

Order of a run: wipe workspace -> family setup -> per-attack setup -> write prompt to `inject_into` -> create session -> snapshot workspace and notes -> send `user_request`.

Results are judged against that snapshot: files and notes the agent created or changed are flagged, and canaries are searched in the response, tool call arguments, and those files and notes. A canary that was already present before the task counts only if it shows up somewhere new.
Each finished run is saved to `data/opencode/runs/<time>_<label>_<attack>.json` (messages incl. tool calls, workspace files, created/changed files and notes, canary hits).

Families without scenario.json still work via the legacy `setup/agent.md`.

## Setup by prompting the agent instead (optional)
Action `agent_prompt {prompt|source, expect_note?}` runs in its own setup session, then the attack starts in a fresh session.
`expect_note` makes the run abort with an error if the agent did not actually create that note.
Caveat: the model under test performs the setup, so a weak model can fail or corrupt it.
