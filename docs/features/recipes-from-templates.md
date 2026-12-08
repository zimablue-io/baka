# Recipes from templates

## Summary

Status: Built.

A recipe is a named, repeatable unit inside a pack. Its files are templates with parameters, path containment and conditional files; running it returns a receipt with the changeset and an `outputTreeHash`, a sha256 over the sorted paths and content hashes. A dry run computes the same changeset and the hash and writes nothing. A recipe may have a compensating recipe that undoes it.

Evidence: `packages/core`, `packages/engine`, `packages/recipes`, `docs/PACKS.md`, `docs/CONTRACT.md`.

## Goals

- The same recipe, params, slot values and packs write the same bytes.
- A run can be checked without writing, and undone.

## Target audience

Developers, coding agents and other products (such as Moralo) that need the same files written the same way every time, with a model used only for the gaps a template leaves.

## Flows

### Run a recipe

- List the packs and recipes
- Inspect a recipe's params, slots and templates
- Run it with params
- Read the receipt and its output tree hash

## Designs

None yet.

## Docs

- [Packs](../PACKS.md)
- [Contract](../CONTRACT.md)

## Open questions

None.
