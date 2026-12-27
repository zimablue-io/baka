# Making small models finish under Baka, 2026-12-08

The first measurement (`cheap-model-parity-2026-12-08.md`) found sonnet equal to opus under Baka and haiku not: 6 of 27 applies refused on a slot over its limit and 2 of 27 plans with recipes nobody asked for. This is the follow-up: what was wrong in Baka, what changed, and the same bench on haiku, on two local models and on a real catalog.

## Result

- **Haiku now finishes every run.** 27 of 27 exact trees on the bench's own catalog (it was 19 of 27), at $0.0009 a task, one model call and about 5 seconds a run.
- **A 12B local model matches it.** `gemma-4-12B` through llama.cpp on the Mac mini: 27 of 27 exact plans and trees (24 of 27 trees before the planner fixes).
- **A 4B local model also gets the trees right.** `gemma-4-E4B`: 27 of 27 gold trees, measured before the planner fixes (every plan was right except for a version suffix on the pack name, now removed). Without Baka the same model had the asked-for content in 19 of 27 runs and the right file paths in 8 of 27.
- **It holds on a real catalog.** On the module catalog of the project that owns Baka (13 packs, 29 recipes, 10 tasks), haiku and the 12B model each got 30 of 30 gold trees, and the 4B model 27 of 30.
- **The same tree every time.** With Baka, a task's tree is identical across trials for every task and model above. Without Baka it was identical for 0 of 9 tasks on both local models.

## What was wrong, and the fix

Each row is a failure seen in a run, the cause in Baka's code, and the change.

| Failure seen | Cause | Change |
|---|---|---|
| Haiku wrote a slot over its cap (537 to 564 characters against 400) and the run was refused | The prompt said `max: 400`, without a unit. The one repair message was the schema error, which did not say how long the value was | The slot prompt states `at most 400 characters, spaces included (a longer value is rejected); aim for about 320`. A value that fails the schema is sent back with its measured length and how many characters to cut, up to 2 times (`packages/recipes/src/materialize.ts`, `packages/agent/src/providers/openai-compatible.ts`) |
| Haiku added `.gitignore` and `.editorconfig` to a request for a library | Nothing told the planner to stop at what was asked | The planner prompt says to plan exactly what the intent asks for (`packages/agent/src/index.ts`) |
| Local models wrote `pack: "starter v0.1.0"` | The catalog in the planner prompt read `pack: starter v0.1.0`, and the model copied the line | The pack and its version are two lines |
| gemma-12B planned `{"string":"salt-dock"}` for a param called `name` | The catalog line `- name: string` made it copy the type as the key | A plan that names a pack, recipe or param the catalog lacks is sent back with the declared names, up to 2 times, before anything runs |
| Models dropped the final period of a given description | Values were not required to be copied exactly | The planner prompt says to copy values exactly, including punctuation |
| On a large catalog gemma-12B invented a description and spelled out every default, and needed 2 calls and 3 to 4 minutes a task | The prompt did not say which params to leave out | The prompt says to give only what the intent states or the recipe requires, and each optional param is listed with its default. After the change: 1 call a task and 42 s on average |
| A catalog with `scaffold` in 9 packs could not be planned at all: 8 of 10 perfect plans were refused | `baka plan` refused any step whose recipe id existed in more than one pack, a check from before steps carried a pack name | Removed (`workflows/feature-planning/src/plan-intent.ts`, `PackRegistry.recipeIdCollisions`) |

A bench change makes the local runs possible: `--endpoint <url> --models <name>` asks any OpenAI-compatible server instead of `claude -p`, `--constrain false` leaves the schema in the prompt instead of the request, and `--tasks-file` runs another task set and catalog.

## Numbers

With Baka, "tree equals gold" counts runs whose project equals the tree Baka's templates write for the gold plan, slot text masked. "Plan exactly right" is stricter than the tree: a plan that spells out a default (`kind: library`) counts as wrong though it writes the same tree.

| model | catalog | code measured | runs | plan exactly right | tree equals gold |
|---|---|---|---|---|---|
| haiku | bench | before any change | 27 | 93% | 70% (19/27) |
| haiku | bench | final | 27 | 100% | 100% (27/27) |
| gemma-4-12B, schema in the request | bench | before the planner fixes | 27 | 11% (version suffix) | 89% (24/27) |
| gemma-4-12B, schema in the request | bench | after the planner fixes | 27 | 100% | 100% (27/27) |
| gemma-4-12B, schema in the prompt only | bench | before the planner fixes | 27 | 11% (version suffix) | 67% (18/27) |
| gemma-4-E4B, schema in the request | bench | before the planner fixes | 27 | 56% (version suffix) | 100% (27/27) |
| haiku | real catalog | final | 30 | 87% (defaults spelled out) | 100% (30/30) |
| gemma-4-12B | real catalog | final | 30 | 100% | 100% (30/30) |
| gemma-4-E4B | real catalog | final | 30 | 80% | 90% (27/30) |

"Before the planner fixes" is commit `05e1829` (the slot fixes only); "after" is `9af5001`; "final" is the last commit of this change. The 12B and E4B bench rows were not rerun after the last prompt change (the param-omission sentence), because it only changes what the model leaves out; haiku was.

Without Baka (the model writes every file itself), on the bench's catalog: gemma-12B had the asked-for content in 17 of 27 runs, gemma-E4B in 19 of 27, and no task had the same tree in all three trials. Local models are about 8 s (E4B) to 40 s (12B) a task with Baka, against 32 s to 60 s without.

## What this does not show

- **The 4B model picked the wrong recipe, and nothing flagged it. Addressed 2026-12-09, see below.** On the real catalog, "Scaffold a library package called queue-core" went to `agents-scaffold/scaffold` in all 3 trials (the right one is `ts-package/scaffold`). Nine packs have a recipe called `scaffold` and their descriptions do not tell a small model apart. The apply finished and wrote agent documents instead of a package.

- **The three 12B failures in the schema-in-the-prompt run were not rerun.** They were slot text over its cap after two repairs (3 runs, 536 characters against 400), a dropped period (3) and the type-as-key param (3). The last two are fixed since; the slot overshoot is not: a model that gets no help from constrained decoding can still stay over its cap. Servers that enforce `maxLength` while decoding (llama.cpp with `response_format`) did not show it.
- **Two intents were reworded after seeing results.** `ts-library` and `api-and-route` on the real catalog ended a value with the sentence's period or ran two ideas into one, and haiku's 5 misses there were that wording, not the model; after rewording, the 8 other tasks had 24 of 24 gold trees and the 2 reworded ones 6 of 6. The final run of all 10 tasks is the 30 of 30 above.
- **The real catalog was ported first.** The catalog (`baka-modules`) is written in the format Baka had before its module-to-pack rename on 10 October (`ModuleManifest`, `actions`, `baka-sdk`); no current build reads it. A copy was converted mechanically (134 files edited, 20 renamed), 13 of 13 packs then validated and 19 of the 21 recipes tried ran, and the original was not touched. The converted copy and the ten tasks are not in this repository, because the catalog is unpublished; both are committed in the catalog's own repository (see the last section). The port's remaining work is its 42 test files (20 use old names) and a few judgement calls; the estimate is half a day, not measured.
- **Tasks state every value.** They test choosing recipes and filling slots, not understanding a vague request. The real catalog has no slots except in one recipe that no task used.
- **Only one local run per model and setting.** 27 or 30 runs each; the Wilson 95% interval for 27 of 27 is 88% to 100%.
- **Raw results of the local runs stay on the machine that made them** (`~/baka-bench` on the Mac mini); the repository holds the tables above.
- **A local model's time is mostly the planning prompt.** The real catalog's prompt is about 8,800 tokens, which is why 12B needs 12 to 105 s a task there. Listing only the packs that match the intent would cut it; that has been built since (`narrowCatalog`, see the last section).

## Rerun it

```
pnpm bench:selfcheck                                           # no model, no cost
pnpm bench:parity --models haiku --arms baka --trials 3 --out results.json
pnpm bench:parity --endpoint http://127.0.0.1:8080/v1 --models gemma-4-12b --trials 3 --concurrency 1 --out local.json
pnpm bench:report results.json
```

## A shared recipe id is asked on its own (2026-12-09)

A step whose recipe id several packs declare is now asked once, separately: the intent and only the packs that share the recipe, with each pack's description, the recipe's description and its params. The model can answer only with one of those packs, and the answer is taken only when that pack's recipe accepts the params the step already has. A failed question leaves the plan as it was. The planner prompt also says the pack decides what a shared recipe makes, but only when the catalog has a shared id (`packages/agent/src/index.ts`, `choosePacksForSharedRecipes`).

Measured on the ported `baka-modules` catalog (13 packs, 29 recipes, 10 tasks, 3 trials, 30 runs per arm), `gemma-4-E4B` (`gemma-4-E4B-it-UD-Q4_K_XL.gguf`, llama.cpp, constrained decoding), the same server for both arms, main at `184e456` against this change:

| | before | after |
|---|---|---|
| trees equal to gold | 24 of 30 | 30 of 30 |
| plans exactly right | 24 of 30 | 27 of 30 |
| applies that finished | 29 of 30 | 30 of 30 |
| average seconds a task | 31.6 | 34.8 |
| average model calls a task | 2.53 | 2.00 |

`ts-library` chose `agents-scaffold/scaffold` in 3 of 3 trials before and `ts-package/scaffold` in 3 of 3 after; `two-node-libs` went from 0 of 3 exact plans to 3 of 3 (one apply had failed). The extra call is one short question on each step with a shared id, so a task that was already right (`react-lib`) goes from 1 call to 2; the average fell because the runs that picked the wrong `scaffold` took more calls: `ts-library` took 9 calls a task before and 2 after, `two-node-libs` 8.3 and 3.0 (measured; the extra time after is 3.2 s a task, from one run per arm and not tested for noise).

What it does not show: the 3 "plans exactly right" lost are `package-and-script`, whose trees equal gold; the model wrote default-valued params (`kind: "library"`, `dir: "packages"`) that the strict plan comparison counts as a mismatch (it was 3 of 3 exact before). Whether the added prompt sentence causes that is not tested. The `ts-library` intent in this task file is the reworded one. One run per setting. This "before" arm (24 of 30 trees) is lower than the earlier real-catalog row above (27 of 30 trees): the catalog is the ported copy, not the first mechanical conversion, and the gap is the size of the run-to-run noise at 30 runs, as large as the plans-exactly-right gain here. The fix was written for the `scaffold` misplan before this run; the only measure that clearly moved is trees equal to gold (24 to 30), and that rests on `ts-library` and `two-node-libs`.

## The real catalog again, on current main (2026-12-27)

The catalog narrowing and the thinking switch (#15, #16) came after the run above, so `gemma-4-E4B` was run again on the ported catalog: 10 tasks, 3 trials, constrained decoding, llama.cpp on the Mac mini, Baka at `bdc7c09`.

| measure | result |
|---|---|
| trees equal to gold | 30 of 30 |
| plans exactly right | 27 of 30 |
| asked-for content present, apply finished | 30 of 30, 30 of 30 |
| average time a task | 11.9 s (9.4 s in the model) |
| average prompt tokens a task, all calls | 3,879 |
| largest single prompt | 3,273 tokens (the whole catalog was about 8,800) |

The 3 inexact plans are all `package-and-script`: the model writes `kind: "library"`, which is the default, so the tree is the same. One run of 30, on one machine.

The ten tasks are `bench/tasks.mjs` in the catalog repository (branch `port-to-packs`), beside the ported packs. Rerun from a Baka checkout:

```
pnpm bench:parity --endpoint http://127.0.0.1:8081/v1 --models gemma-4-e4b --arms baka --trials 3 --concurrency 1 \
  --tasks-file <catalog checkout>/bench/tasks.mjs --out e4b.json
pnpm bench:report e4b.json
```
