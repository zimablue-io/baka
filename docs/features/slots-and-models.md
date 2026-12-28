# Slots filled by a model or a person

## Summary

A template may leave a named slot. A slot gets its value, in order, from the caller, the slot cache, a replayed record or a model. A run that reaches a slot with none writes nothing and reports the open slots. A model is passed with the call (any OpenAI-compatible endpoint) at temperature zero and its answer is cached by template, slot, params, model and prompt. The model is shown the file around its slot, so it sees the signature and nearby code. A reply that was cut off or is empty is asked for again and never cached. Slot modes record and replay write a fresh fill or never call a model.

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
- [Cheap-model parity, 2026-12-08](../research/cheap-model-parity-2026-12-08.md)
- [Making small models finish, 2026-12-08](../research/cheap-model-parity-fixes-2026-12-08.md)

## Open questions

- A model that gets no constrained decoding can still stay over a slot's cap after two repairs (gemma-4-12B, schema in the prompt only, 3 of 27 runs). Constrained decoding with `response_format` did not show it. A catalog with many slots is not measured (`docs/research/cheap-model-parity-fixes-2026-12-08.md`).
