# Purpose

Baka writes files from templates. A recipe is a named thing you run again and again, its files come from templates, and a model fills only the named gaps (slots) a template leaves, so the same call writes the same bytes every time.

## Why

A model asked to invent code, files and structure from scratch produces a thousand slightly different ways to write the same module, and no two runs give the same tree. Baka removes the ability to invent: the structure comes from templates, the model acts only inside a slot, and a validator checks the result with exact code. Because the structure is fixed, a smaller and cheaper model can fill the same slot as an expensive one: measured on 27 easy runs a model, sonnet equals opus at 27% less, and once the failures it showed were fixed haiku and two local models (gemma-4-12B, gemma-4-E4B) wrote the exact same tree in every run (`docs/research/cheap-model-parity-fixes-2026-12-08.md`). The name is a joke made into a rule: stupidity is the feature.

## The invariant

The model cannot invent code, files or structure. It picks from a finite, declared set of recipes and fills named slots. The architecture enforces this: a plan may only name recipes that exist in the catalog, the worker materialises templates and rejects a recipe that is not declared, and the validator is deterministic code.

## Its place in the system

Baka is one of four parts of Moralo's system (Moralo, Baka, Nagare, the starter). It enforces deterministic generation, so a Moralo graph can generate code through a step whose output is the same tree every time and whose cost is small. Baka stands on its own, knows nothing about its hosts and is published as an open tool with paid options for hosted services and closed add-ons.

## What Baka is not

- Not a model or a code assistant. A model is optional and fills slots only.
- Not a framework you add as a dependency. It is a tool you install once and run in a project.
- Not a generator that forgets: every run returns a receipt with the pins and slot values it used, so it can be replayed without a model.

## Who it is for

Developers and coding agents who want everyday project files and project skeletons written exactly, and products that embed deterministic generation behind a versioned contract.

## Sources

- `docs/PHILOSOPHY.md` (the invariant and the tiers), `README.md`, `docs/CONTRACT.md`, `docs/PACKS.md`.
- `COMMERCIAL.md` for the open and paid split.
- The system purpose of Moralo, `docs/purpose.md` in `zimablue-io/moralo`.
