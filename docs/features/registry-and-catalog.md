# Registry and catalog

## Summary

Status: Partly.

A registry service takes published packs (clone, manifest, semver), screens them (static scan, a dry run, output validation, a trust tier) and serves a catalog, and the command line and MCP server have commands for it. A community maintainer can publish a catalog as one JSON document. The deploy file says its secrets, domain and DNS stay with a human, so a running public registry is not shown by the repository.

Evidence: `apps/registry/src/publish`, `apps/registry/src/screening`, `apps/registry/src/catalog`, `apps/cli/src/commands/registry.ts`, `docs/CATALOG-FORMAT.md`, `render.yaml`.

## Goals

- Find and install packs from a trusted catalog.

## Target audience

Developers, coding agents and other products (such as Moralo) that need the same files written the same way every time, with a model used only for the gaps a template leaves.

## Flows

None saved yet.

## Designs

None yet.

## Docs

- [Catalog format](../CATALOG-FORMAT.md)
- [Publishing](../PUBLISHING.md)

## Open questions

- Is the registry deployed anywhere? render.yaml is marked as not a completed deploy.
