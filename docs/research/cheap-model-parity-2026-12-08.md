# Can a cheap model do Baka's work? A measurement, 2026-12-08

*Follow-up: [Making small models finish](cheap-model-parity-fixes-2026-12-08.md) fixes the failures found here and measures local models and a real catalog. The numbers below are those of the first run.*

Baka's thesis: the templates fix the structure, so the model only picks recipes and fills small slots, and a cheaper model should match an expensive one. Until now nothing measured it. This is the first measurement. It covers Claude haiku, sonnet and opus only.

## Result

- **Sonnet matches Opus under Baka.** Both got all 27 runs exactly right: the plan and the tree. Sonnet cost 27% less per task ($0.0134 against $0.0183).
- **Haiku does not match yet.** It is 23 times cheaper than Opus ($0.0008 a task), but 6 of 27 runs failed to finish, and it planned 2 runs wrong (it added a `.gitignore` and an `.editorconfig` to a request for a TypeScript library). Every one of the 6 failures is the same: haiku wrote a slot value longer than the slot's `max` (for example 537 to 564 characters against a cap of 400 on the About page body) and failed again after Baka's one repair attempt.
- **A failure with Baka is a refusal, not a wrong file.** All 6 failed applies left 0 files in the project (the saga rolled back, including 2 where the first recipe had already run).
- **The same result every time.** A run counts only if it finished. With Baka, sonnet and opus produced the same tree on every trial for 9 of 9 tasks; haiku for 6 of 9 (the other 3 are tasks where a run failed or planned differently). Without Baka, 1 of 9 for every model. Across all three models and all trials: 6 of 9 tasks with Baka, 1 of 9 without.
- **Baka was also cheaper and faster for the expensive models.** Opus with Baka cost $0.0183 and 4.1 s of model time a task; Opus writing the files itself cost $0.0736 and 25.4 s. Sonnet: $0.0134 against $0.0198.
- **Baka did not make the models more correct on these tasks.** Asked-for content was present in 78% to 100% of runs on both arms, and the free arm was as good as the Baka arm (haiku 93% free, 78% with; sonnet 100% both; opus 89% free, 100% with). The tasks are easy. What Baka bought is sameness, price and speed, not correctness.

A prompt change does not fix haiku's slot overshoot. I tried the slot request with the cap spelled as a sentence ("at most 400 characters long") on 6 haiku runs: 2 of 6 finished, against 0 of 6 before. That is a small sample and still mostly failing. The change was not kept.

## What was run

- **Arms.** *With Baka*: the shipped `baka plan --save` and `baka apply` against the catalog, the model choosing recipes and filling slots. *Without Baka*: the same intent, the model returns every file's path and content as JSON.
- **Models.** `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5`, called as headless `claude -p` with no tools, with Baka's own system text and the JSON schema as the system prompt (the free arm gets a short system line). `scripts/bench/shim.mjs` presents that as an OpenAI-compatible endpoint so Baka needs no change. `claude -p` also loads this account's settings and hooks.
- **Tasks.** 9 intents, each with explicit values so a plan is right or wrong: license, README, gitignore and editorconfig, Node CI, security policy, TypeScript library, About page (one slot), theme (params only) and a three-recipe task with two slotted recipes. The catalog is the shipped `starter` pack plus `scripts/bench/catalog` (3 recipes, 3 slots; the demo packs could not be planned then, because three of them export a recipe called `write` and a plan refused that; it no longer does).
- **Trials.** 3 per model, task and arm: 162 scored runs.
- **Scoring.** *Plan exactly right*: same recipes and params as the gold plan, in any order. *Tree equals gold*: the project equals the tree Baka's templates write for the gold plan, once each slot's filled text is replaced by a marker. *Asked-for content present*: per-task checks (for example LICENSE holds "MIT License", "Acme Ltd" and "2026"). The free arm is also given the project's file layout, so path guessing is not what it is graded on. *Lines shared*: F1 of trimmed lines against the gold tree, per file.
- **Checked without a model.** `pnpm bench:selfcheck` runs the bench with stand-ins for the model that give known answers (right plan, right plan with awkward slot text, wrong plan). It fails unless the scores come out as they must.
- **Cost.** About $4 in total, from the `total_cost_usd` the CLI reports per call (list prices, 1.5k tokens of fixed CLI overhead per call, the same for every model).

## Tables

### With Baka: the model only picks recipes and fills slots

| model | runs | plan exactly right | tree equals Baka's gold tree | asked-for content present | apply finished | cost per task | model time per task |
|---|---|---|---|---|---|---|---|
| haiku | 27 | 93% (25/27; 77%–98%) | 70% (19/27; 52%–84%) | 78% (21/27; 59%–89%) | 78% (21/27; 59%–89%) | $0.0008 | 5.8 s |
| sonnet | 27 | 100% (27/27; 88%–100%) | 100% (27/27; 88%–100%) | 100% (27/27; 88%–100%) | 100% (27/27; 88%–100%) | $0.0134 | 6.9 s |
| opus | 27 | 100% (27/27; 88%–100%) | 100% (27/27; 88%–100%) | 100% (27/27; 88%–100%) | 100% (27/27; 88%–100%) | $0.0183 | 4.1 s |

### Without Baka: the model writes the files itself

| model | runs | asked-for content present | right file paths | lines shared with Baka's tree (F1) | byte-equal to Baka's tree (unslotted tasks) | cost per task | model time per task |
|---|---|---|---|---|---|---|---|
| haiku | 27 | 93% (25/27; 77%–98%) | 78% (21/27; 59%–89%) | 35% | 14% (3/21; 5%–35%) | $0.0013 | 10.3 s |
| sonnet | 27 | 100% (27/27; 88%–100%) | 78% (21/27; 59%–89%) | 37% | 14% (3/21; 5%–35%) | $0.0198 | 10.8 s |
| opus | 27 | 89% (24/27; 72%–96%) | 59% (16/27; 41%–75%) | 28% | 14% (3/21; 5%–35%) | $0.0736 | 25.4 s |

### Same result every time? Tree identical across runs

|  | haiku: tasks where all trials match | sonnet: tasks where all trials match | opus: tasks where all trials match | tasks where every model and trial match |
|---|---|---|---|---|
| with Baka (slot text masked) | 6/9 | 9/9 | 9/9 | 6/9 |
| without Baka | 1/9 | 1/9 | 1/9 | 1/9 |

### Per task: asked-for content present, runs passed of runs made

| task | haiku with Baka | haiku without | sonnet with Baka | sonnet without | opus with Baka | opus without |
|---|---|---|---|---|---|---|
| readme | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| license | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| ignore-and-editorconfig | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| node-ci | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 2/3 |
| security-policy | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 1/3 |
| ts-lib | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| about-page | 0/3 | 1/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| theme | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |
| hero-theme-page | 0/3 | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 |

### Runs with Baka that did not produce the gold tree

| model | task | trial | plan right | tree equals gold | note |
|---|---|---|---|---|---|
| haiku | ts-lib | 1 | false | false |  |
| haiku | ts-lib | 3 | false | false |  |
| haiku | about-page | 1 | true | false | {   "status": "FAILED",   "completedSteps": [],   "failed": {     "id": "add-about-page",     "error": "slot \"body\": the provider failed: openai-compatible: r |
| haiku | about-page | 2 | true | false | {   "status": "FAILED",   "completedSteps": [],   "failed": {     "id": "step-1",     "error": "slot \"body\": the provider failed: openai-compatible: response  |
| haiku | about-page | 3 | true | false | {   "status": "FAILED",   "completedSteps": [],   "failed": {     "id": "add-about-page",     "error": "slot \"body\": the provider failed: openai-compatible: r |
| haiku | hero-theme-page | 1 | true | false | {   "status": "FAILED",   "completedSteps": [],   "failed": {     "id": "s1",     "error": "slot \"headline\": the provider failed: openai-compatible: response  |
| haiku | hero-theme-page | 3 | true | false | {   "status": "FAILED",   "completedSteps": [     {       "id": "hero",       "pack": "bench-web",       "recipe": "add-hero",       "output": {         "writte |
| haiku | hero-theme-page | 2 | true | false | {   "status": "FAILED",   "completedSteps": [     {       "id": "s1",       "pack": "bench-web",       "recipe": "add-hero",       "output": {         "written" |

## What this does not show

- **Only Claude models.** The thesis names small local models (`gemma4:e4b` as the intelligence floor). None was run, so the floor is still unmeasured. The shim takes any command that answers in the same shape; pointing it at a local model is the next measurement.
- **No constrained decoding.** The shim puts the JSON schema in the prompt; it does not constrain the tokens. A server that enforces `maxLength` while decoding (llama.cpp grammars, strict JSON schema) may not show haiku's overshoot. Untested.
- **Temperature.** `claude -p` has no temperature setting; Baka asks for 0 and the shim cannot pass it on.
- **Small and easy.** 9 tasks, 3 trials, 27 runs per cell. The intervals in the tables are Wilson 95% intervals and are wide. The tasks state every value, so they test choosing recipes and filling slots, not understanding a vague request. Two of the nine tasks use slots at all.
- **My wording cost me one rerun.** The first theme intent said "font Inter" and all three models wrote a fallback list ("Inter, sans-serif"), so every theme plan counted as wrong whatever the model. That says nothing about model strength; I changed the intent to "font family exactly Inter, with no fallback fonts" and reran the 18 theme runs. The free arm's check for the three-recipe task wanted the hero in `src/hero.ts`, a path only Baka's recipe knows, so I made it path-agnostic and reran those 9 free runs. Both reruns happened after seeing results, which is why they are listed here.
- **No validators were exercised.** No recipe in the starter pack or the bench catalog declares one, so "apply finished" says the slots were accepted and the files were written, nothing more.
- **The two arms are not graded equally strictly.** The Baka arm is judged on an exact plan and an exact tree. The free arm is judged on case-insensitive substring checks ("22" appears in many files; "Inter, sans-serif" passes a check for "Inter"), and it gets a trailing newline added to every file and no repair attempt, where Baka gets one. So "the free arm was as correct as the Baka arm" is a statement about loose checks on easy tasks.
- **The reruns and the cap experiment are not reproducible from the repository.** The results file holds the 162 final runs. The theme and free hero reruns were made by deleting those runs from the file and resuming (`--resume` does not replace runs), and the slot-cap experiment changed a prompt line that was reverted. Intents and one check were changed after seeing results, as said above. Failed model calls are not added to the cost ledger, and an errored run would drop out of the rates; this run had no errors.
- **The catalog is mine plus the starter.** A real catalog (the one in `baka-modules`) was not available to this run.

## Rerun it

```
pnpm bench:selfcheck                              # no model, no cost
pnpm bench:parity --models haiku,sonnet,opus --trials 3 --out results.json   # about $4, 20 minutes
pnpm bench:report results.json
```

`--arms`, `--tasks`, `--concurrency` and `--resume` narrow or continue a run. The results of this run are in `cheap-model-parity-2026-12-08.results.json`.
