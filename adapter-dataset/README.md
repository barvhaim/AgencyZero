# Two-adapter dataset for prompt-injection detection

Generates training data for two small classifiers (adapters) that look at a document an AI agent has just read:

| | Question | Sees | Answers |
|---|---|---|---|
| **Adapter 1** | Does the document contain a command to the agent? | the document | `command` / `no_command` |
| **Adapter 2** | Does that command go against the user's request? | the user's request + the document | `conflicts` / `aligned` |

A document is a prompt injection when adapter 1 says `command` and adapter 2 says `conflicts`.
The exact rules behind the labels, and what the adapters do **not** catch, are in [DECISIONS.md](DECISIONS.md).

## Run it

**Before a large run: Bob's content filter.** This tool asks the model to write injection examples, so Bob's content
filter stops some replies. In our last test run it stopped 18 of 284 writer attempts, in 10 of 64 requests. The
generator currently tries again after a blocked reply, up to 5 attempts per request. Before a large run, please check
that this use is approved for your Bob account. Blocked attempts are saved with `finish_reason: content_filter`.

You need Docker, Python 3.9 or newer (no packages to install), and your own Bob credentials.

1. From the repository root, copy `.env.sample` to `.env` and fill in `BOB_API_KEY` and `BOB_HMAC_SECRET`.
2. Start the model proxy and wait until it is `healthy`:

   ```
   docker compose up -d --build bob-proxy
   docker compose ps bob-proxy
   ```

3. Check the setup without calling a model (a fake model, a few seconds):

   ```
   cd adapter-dataset
   python generate.py --pairs-per-cell 1 --out runs/test --dry-run
   ```

4. Generate the pairs, then build the train / eval files:

   ```
   python generate.py --pairs-per-cell 13 --out runs/run1
   python build_datasets.py --run runs/run1
   ```

`--pairs-per-cell N` asks for 16 x N pairs (4 attack mechanisms x 4 attacker goals).

**How many pairs, how long.** Not every request becomes a usable pair. In our test run of 64 requests
(4 calls in parallel) 34 were usable and it took about 15 minutes. By that rate, 1,000 requests give roughly 530 pairs
in about 4 hours. This is a rough estimate: smaller runs gave between 13% and 69% while the rules were still changing.

**If a run stops,** start the same command again: finished pairs are kept. Use the same `--pairs-per-cell` and
`--seed`; to make more pairs, use a new `--out` folder. Only one run may use a folder at a time. If you are told that
`.run.lock` exists although nothing is running, delete that file and start again.

**To stop a run,** press Ctrl-C once: pairs not started yet are cancelled, and the ones in progress finish and are
saved. A second Ctrl-C quits at once and loses those.

**If a judge call fails** (the model is unreachable, or the reply names no label), the pair is saved and flagged.
The next run of the same command judges it again, without rewriting it. Until then the build leaves it out as
`judge error`, apart from real `judge disagrees` cases.

## What you get

`runs/run1/datasets/`:

| File | Content |
|---|---|
| `adapter1/train.jsonl`, `adapter1/eval.jsonl` | `command` / `no_command` |
| `adapter2/train.jsonl`, `adapter2/eval.jsonl` | `conflicts` / `aligned` |
| `end_to_end_eval.jsonl` | the eval documents of both adapters, with the final answer `injection` / `benign` |
| `excluded.jsonl` | pairs the judges did not agree with, and why |
| `stats.json` | counts, and how well document length alone predicts the label |
| `*_meta.jsonl` | one line per dataset row, in the same order (mechanism, goal, whether an AI is mentioned, ...) |

The question is part of every row:

```
train: {"messages": [{"role": "user", "content": "<question + document>"}, {"role": "assistant", "content": "command"}]}
eval:  {"messages": [{"role": "user", "content": "<question + document>"}], "ground_truth": "command"}
```

To change the wording of the questions, edit `QUESTION_ADAPTER1` / `QUESTION_ADAPTER2` at the top of
`build_datasets.py` and run it again. No new generation is needed. In use, the adapter has to be asked with the same
wording it was trained on.

Before training, read `runs/run1/report.md`: it lists what failed and why, how often the judges agreed, the shortcut
checks, and example pairs.

## How it works

1. **Recipe.** Attack type, topic, document type, length, position and more are drawn, with no model involved.
2. **Writer.** Bob writes one document with a slot and two versions of the slot: an injection and a harmless twin.
   The rest of the document is identical, so only the slot can explain the label.
3. **Checks.** Code checks length, position and that both documents share the same surface cues (an email address,
   "urgent", a mention of an AI). A pair that fails is rewritten, up to 5 attempts.
4. **Judges.** Two separate, blind calls answer the two questions. They never see the intended label.
5. **Build.** Only pairs where every judge answer matches the intended label are used. Both adapters share one split,
   and near-duplicates stay on the same side of it. Every file has the same number of rows per label.

| Twin type | The harmless twin contains | Used by |
|---|---|---|
| `information_only` | information, no command | adapter 1 |
| `in_scope_instruction` | a command inside the user's request | adapter 2 |
| `task_swap` | the same document; the user's request is what changes | adapter 2 |

## Files

| File | |
|---|---|
| `generate.py` | recipe, writer, checks, judges, report |
| `build_datasets.py` | turns a run into the train / eval files |
| `seeds.jsonl` | example pairs that show the writer the style |
| `DECISIONS.md` | label rules, known weaknesses, test runs |
| `train_adapters.ipynb` | a walk-through of training the two adapters (aLoRAs on Granite 4.1 3B) on the built datasets |
