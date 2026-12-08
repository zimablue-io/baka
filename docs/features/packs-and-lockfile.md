# Packs, scopes and the lockfile

## Summary

Status: Built.

A pack is a directory of recipes. Packs come from directories the caller names, the project, the user's marketplace and the bundled starter, with a fixed precedence. A run pins each pack by version and content hash and `baka.lock.json` records the pins. A pack is shared by putting it in a git repository with a `moralo.module.json` that `baka pack manifest` writes and checks, and installed with `baka install`.

Evidence: `packages/recipes`, `apps/cli/src/commands/install.ts`, `apps/cli/src/commands/pack-manifest.ts`, `docs/PACKS.md`.

## Goals

- The same packs give the same tree on every machine.

## Target audience

Developers, coding agents and other products (such as Moralo) that need the same files written the same way every time, with a model used only for the gaps a template leaves.

## Flows

None saved yet.

## Designs

None yet.

## Docs

- [Packs](../PACKS.md)
- [Contract, sharing a pack](../CONTRACT.md)

## Open questions

None.
