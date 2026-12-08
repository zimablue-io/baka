# Validators

## Summary

Status: Built.

After a recipe runs, validators check the resulting file tree. They are deterministic TypeScript at pack and recipe level and return structured diagnostics (severity, rule, message, file, hint). A pack may also ask a validator-role model for a semantic review, but the structural checks run first and a transient model error is only a warning.

Evidence: `packages/recipes`, `packages/sdk`, `docs/PACKS.md`.

## Goals

- A generated tree is judged by exact checks that can feed a gate.

## Target audience

Developers, coding agents and other products (such as Moralo) that need the same files written the same way every time, with a model used only for the gaps a template leaves.

## Flows

None saved yet.

## Designs

None yet.

## Docs

- [Packs, validators](../PACKS.md)

## Open questions

None.
