# Command line, HTTP service and library

## Summary

Status: Built.

The same engine is reachable three ways with the same documents: the `baka` command, the HTTP service `baka serve` and the embeddable library `@baka/core`. Every command takes `--json`.

Evidence: `apps/cli`, `packages/engine/src/serve.ts`, `packages/core`, `README.md`.

## Goals

- One behaviour regardless of how it is called.

## Target audience

Developers, coding agents and other products (such as Moralo) that need the same files written the same way every time, with a model used only for the gaps a template leaves.

## Flows

None saved yet.

## Designs

None yet.

## Docs

- [Contract](../CONTRACT.md)

## Open questions

None.
