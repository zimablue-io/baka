// Pure helpers for the bench: comparing plans, trees and counts. No I/O except
// reading a directory into memory; nothing here calls a model.

import { createHash } from "node:crypto"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

/** Marker a slot value is replaced with, so two trees differ only where Baka's templates differ. */
export const slotMarker = (id) => `«${id}»`

const SKIPPED = new Set([".baka", "node_modules", "baka.lock.json"])

/** Every file under `root` as a Map of posix path to text, without Baka's own bookkeeping. */
export function snapshotTree(root) {
	const files = new Map()
	const walk = (dir) => {
		for (const name of readdirSync(dir).sort()) {
			if (SKIPPED.has(name)) continue
			const full = join(dir, name)
			if (statSync(full).isDirectory()) walk(full)
			else files.set(relative(root, full).split("\\").join("/"), readFileSync(full, "utf8"))
		}
	}
	walk(root)
	return files
}

export function treeHash(files) {
	const h = createHash("sha256")
	for (const path of [...files.keys()].sort()) h.update(`${path}\0${files.get(path)}\0`)
	return h.digest("hex")
}

/** Replace each slot's filled text with its marker, longest value first so a short one cannot cut a long one. */
export function maskSlots(files, slots) {
	const ordered = slots
		.filter((s) => typeof s.value === "string" && s.value !== "")
		.sort((a, b) => b.value.length - a.value.length)
	const out = new Map()
	for (const [path, text] of files) {
		let masked = text
		for (const s of ordered) masked = masked.split(s.value).join(slotMarker(s.id))
		out.set(path, masked)
	}
	return out
}

function normalizeValue(v) {
	return String(v).trim()
}

function normalizeStep(step) {
	const params = Object.entries(step.params ?? {})
		.filter(([, v]) => v !== undefined && v !== null && normalizeValue(v) !== "")
		.map(([k, v]) => [k, normalizeValue(v)])
		.sort(([a], [b]) => (a < b ? -1 : 1))
	return JSON.stringify([step.pack, step.recipe, params])
}

/** Two plans are the same when they hold the same steps with the same params, in any order. */
export function samePlan(got, gold) {
	const a = got.map(normalizeStep).sort()
	const b = gold.map(normalizeStep).sort()
	return a.length === b.length && a.every((s, i) => s === b[i])
}

/** Bag of "path<NUL>trimmed line" over a tree; lines that hold a slot marker are left out when asked. */
function lineBag(files, { dropSlotLines }) {
	const bag = new Map()
	for (const [path, text] of files) {
		for (const raw of text.split("\n")) {
			const line = raw.trim()
			if (line === "" || (dropSlotLines && line.includes("«"))) continue
			const key = `${path}\0${line}`
			bag.set(key, (bag.get(key) ?? 0) + 1)
		}
	}
	return bag
}

/** F1 of the lines a tree shares with the gold tree, per file. 1 means every line is the template's line. */
export function lineF1(files, gold) {
	const got = lineBag(files, { dropSlotLines: true })
	const want = lineBag(gold, { dropSlotLines: true })
	let overlap = 0
	let gotTotal = 0
	let wantTotal = 0
	for (const n of got.values()) gotTotal += n
	for (const n of want.values()) wantTotal += n
	for (const [k, n] of want) overlap += Math.min(n, got.get(k) ?? 0)
	if (gotTotal === 0 || wantTotal === 0) return 0
	const p = overlap / gotTotal
	const r = overlap / wantTotal
	return p + r === 0 ? 0 : (2 * p * r) / (p + r)
}

export function samePaths(files, gold) {
	const a = [...files.keys()].sort().join("\n")
	const b = [...gold.keys()].sort().join("\n")
	return a === b
}

/** Does the tree do what the intent asked? Each check names a file by regex and the text it must hold. */
export function requirementsMet(files, checks) {
	return checks.every((c) => {
		for (const [path, text] of files) {
			if (!c.file.test(path)) continue
			const low = text.toLowerCase()
			if (c.includes.every((s) => low.includes(s.toLowerCase()))) return true
		}
		return false
	})
}

/** Wilson 95% interval for k of n; the honest way to show a rate from a handful of runs. */
export function wilson(k, n) {
	if (n === 0) return { p: 0, lo: 0, hi: 0 }
	const z = 1.96
	const p = k / n
	const d = 1 + (z * z) / n
	const centre = (p + (z * z) / (2 * n)) / d
	const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d
	return { p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) }
}

export function mean(xs) {
	return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length
}
