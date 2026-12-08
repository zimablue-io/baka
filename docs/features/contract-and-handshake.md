# Versioned contract and handshake

## Summary

Status: Built.

What a host may rely on: versioned documents (`baka.receipt/1`, catalogs, pins, locks, slot lists) with JSON Schemas, exit codes with one meaning everywhere (0 done, 1 ran and failed, 2 bad input, 3 not available or incompatible), error documents with a code and a hint, and a handshake that reports the contract version and capabilities. A host asks the install itself whether it is compatible. `--isolated` makes a call depend only on its flags, environment and project.

Evidence: `packages/protocol`, `docs/CONTRACT.md`, `packages/core/schemas`.

## Goals

- Another product can read Baka's output without installing the engine.

## Target audience

Hosts: scripts, CI jobs, coding agents and Moralo.

## Flows

None saved yet.

## Designs

None yet.

## Docs

- [Contract](../CONTRACT.md)

## Open questions

None.
