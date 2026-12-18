#!/usr/bin/env node
// VENDORED. Generated from zimablue-io/moralo (scripts/vendor-docs-drift.mjs). Never edit this file.
// `pnpm check:vendored`: scripts/docs-drift.mjs is a copy made in moralo and must be exactly what moralo wrote; a copy edited here would be lost at the next refresh.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const file = join(dirname(fileURLToPath(import.meta.url)), "docs-drift.mjs")
// A checkout on Windows may turn line ends into CRLF; the sha is of the LF text.
const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n")
const sha = /^\/\/ body-sha256: ([0-9a-f]{64})$/m.exec(text)?.[1]
const body = text.slice(text.indexOf("\n\n", text.indexOf("body-sha256")) + 2)
if (sha !== createHash("sha256").update(body).digest("hex")) {
	console.error("vendored: scripts/docs-drift.mjs is not what moralo wrote. Restore it (git checkout scripts/docs-drift.mjs) and change the check in zimablue-io/moralo, then run `pnpm vendor:docs-drift <this repository>` there.")
	process.exit(1)
}
console.log("vendored: scripts/docs-drift.mjs is what moralo wrote")
