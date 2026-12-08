#!/usr/bin/env node
/** `pnpm install` points git at .githooks, where pre-push runs `pnpm check:docs`. A copy without a .git folder has no hooks to install. */
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = dirname(dirname(fileURLToPath(import.meta.url)))
if (!existsSync(join(root, ".git"))) process.exit(0)

const hook = join(root, ".githooks", "pre-push")
if (existsSync(hook)) chmodSync(hook, 0o755)
process.exit(spawnSync("git", ["config", "core.hooksPath", ".githooks"], { cwd: root }).status ?? 1)
