# Install and releases

## Summary

Status: Built.

A shell installer needs only Node.js 24 and checks the download against a sha256. Releases are tarballs per package served from the install site and from GitHub releases; nothing is published to npm. The dashboard app hosts the install and its manifest.

Evidence: `install.sh`, `scripts/stage-site.mjs`, `apps/dashboard`, `docs/PUBLISHING.md`.

## Goals

- Install in one line, with the result checked by an answer from the installed tool.

## Target audience

Developers, coding agents and other products (such as Moralo) that need the same files written the same way every time, with a model used only for the gaps a template leaves.

## Flows

None saved yet.

## Designs

None yet.

## Docs

- [Publishing](../PUBLISHING.md)

## Open questions

- The README says the repository is not yet public, so releases are served from the install site.
