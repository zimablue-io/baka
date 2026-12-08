# Planner

## Summary

Status: Built.

`baka plan` takes an intent and the full catalog and returns a plan of recipe steps. The plan is validated against a schema, and a step that names a recipe not in the catalog is a hard error, so the planner is a fuzzy picker over declared recipes and never the product.

Evidence: `apps/cli/src/commands/plan.ts`, `workflows/feature-planning/src/plan-intent.ts`, `docs/PHILOSOPHY.md`.

## Goals

- A model chooses among declared recipes and invents none.

## Target audience

Developers, coding agents and other products (such as Moralo) that need the same files written the same way every time, with a model used only for the gaps a template leaves.

## Flows

None saved yet.

## Designs

None yet.

## Docs

- [Philosophy](../PHILOSOPHY.md)

## Open questions

None.
