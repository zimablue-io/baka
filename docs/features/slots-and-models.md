# Slots filled by a model or a person

## Summary

Status: Built.

A template may leave a named slot. A slot gets its value, in order, from the caller, the slot cache, a replayed record or a model. A run that reaches a slot with none writes nothing and reports the open slots. A model is passed with the call (any OpenAI-compatible endpoint) at temperature zero and its answer is cached by template, slot, params and model. Slot modes record and replay write a fresh fill or never call a model.

Evidence: `packages/agent`, `packages/core`, `docs/PACKS.md`, `docs/CONTRACT.md`.

## Goals

- A model acts only inside a slot, never authors headings, paths or file lists.
- Any run can be replayed from its receipt without a model.

## Target audience

Developers, coding agents and other products (such as Moralo) that need the same files written the same way every time, with a model used only for the gaps a template leaves.

## Flows

None saved yet.

## Designs

None yet.

## Docs

- [Packs, slot records and replay](../PACKS.md)
- [Contract, slots without a model](../CONTRACT.md)

## Open questions

- The documents name a small local model as the intelligence floor but hold no measured comparison of a cheap model against an expensive one, so parity is unmeasured.
