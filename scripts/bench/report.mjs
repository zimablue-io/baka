#!/usr/bin/env node
// Turns a parity.mjs results file into the Markdown tables of the report.
//
//   node scripts/bench/report.mjs results.json > tables.md

import { readFileSync } from "node:fs"
import { mean, wilson } from "./lib.mjs"

const pct = (x) => `${Math.round(x * 100)}%`
const usd = (x) => (x >= 0.1 ? `$${x.toFixed(2)}` : `$${x.toFixed(4)}`)
const rate = (k, n) => {
	if (n === 0) return "n/a"
	const w = wilson(k, n)
	return `${pct(w.p)} (${k}/${n}; ${pct(w.lo)}–${pct(w.hi)})`
}
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`

function table(head, rows) {
	return [
		`| ${head.join(" | ")} |`,
		`|${head.map(() => "---").join("|")}|`,
		...rows.map((r) => `| ${r.join(" | ")} |`),
	].join("\n")
}

export function renderTables(doc) {
	const runs = doc.runs.filter((r) => !r.error)
	const errors = doc.runs.filter((r) => r.error)
	const models = [...new Set(doc.runs.map((r) => r.model))]
	const tasks = [...new Set(doc.runs.map((r) => r.task))]
	const of = (arm, model, task) =>
		runs.filter((r) => r.arm === arm && (!model || r.model === model) && (!task || r.task === task))
	const count = (rs, f) => rs.filter(f).length
	const out = []

	out.push("### With Baka: the model only picks recipes and fills slots\n")
	out.push(
		table(
			[
				"model",
				"runs",
				"plan exactly right",
				"tree equals Baka's gold tree",
				"asked-for content present",
				"apply finished",
				"cost per task",
				"model time per task",
				"model calls per task",
				"prompt tokens per task",
				"largest single prompt (tokens)",
			],
			models.map((m) => {
				const rs = of("baka", m)
				return [
					m,
					rs.length,
					rate(
						count(rs, (r) => r.planExact),
						rs.length,
					),
					rate(
						count(rs, (r) => r.exact),
						rs.length,
					),
					rate(
						count(rs, (r) => r.requirementsMet),
						rs.length,
					),
					rate(
						count(rs, (r) => r.applyOk),
						rs.length,
					),
					usd(mean(rs.map((r) => r.costUsd))),
					secs(mean(rs.map((r) => r.modelMs))),
					mean(rs.map((r) => r.calls)).toFixed(1),
					Math.round(mean(rs.map((r) => r.inputTokens))),
					// A results file from before the bench recorded it has no prompt size to show.
					rs.every((r) => r.largestPromptTokens !== undefined)
						? Math.max(0, ...rs.map((r) => r.largestPromptTokens))
						: "n/a",
				]
			}),
		),
	)

	out.push("\n### Without Baka: the model writes the files itself\n")
	out.push(
		table(
			[
				"model",
				"runs",
				"asked-for content present",
				"right file paths",
				"lines shared with Baka's tree (F1)",
				"byte-equal to Baka's tree (unslotted tasks)",
				"cost per task",
				"model time per task",
			],
			models.map((m) => {
				const rs = of("free", m)
				const bytes = rs.filter((r) => r.exact !== null && r.exact !== undefined)
				return [
					m,
					rs.length,
					rate(
						count(rs, (r) => r.requirementsMet),
						rs.length,
					),
					rate(
						count(rs, (r) => r.pathsMatch),
						rs.length,
					),
					pct(mean(rs.map((r) => r.lineF1))),
					rate(
						count(bytes, (r) => r.exact),
						bytes.length,
					),
					usd(mean(rs.map((r) => r.costUsd))),
					secs(mean(rs.map((r) => r.modelMs))),
				]
			}),
		),
	)

	out.push("\n### Same result every time? Tree identical across runs\n")
	// A run that failed leaves an empty tree, and three identical failures are not consistency: every run must have finished.
	const sameAcross = (rs) => {
		const hashes = new Set(rs.map((r) => r.treeHash))
		return rs.length > 0 && hashes.size === 1 && rs.every((r) => r.applyOk !== false && r.parsed !== false)
	}
	const stabRows = ["baka", "free"].map((arm) => {
		const perModel = models.map((m) => {
			const ok = tasks.filter((t) => sameAcross(of(arm, m, t))).length
			return `${ok}/${tasks.length}`
		})
		const acrossModels = tasks.filter((t) => sameAcross(of(arm, null, t))).length
		return [
			arm === "baka" ? "with Baka (slot text masked)" : "without Baka",
			...perModel,
			`${acrossModels}/${tasks.length}`,
		]
	})
	out.push(
		table(
			["", ...models.map((m) => `${m}: tasks where all trials match`), "tasks where every model and trial match"],
			stabRows,
		),
	)

	out.push("\n### Per task: asked-for content present, runs passed of runs made\n")
	out.push(
		table(
			["task", ...models.flatMap((m) => [`${m} with Baka`, `${m} without`])],
			tasks.map((t) => [
				t,
				...models.flatMap((m) =>
					["baka", "free"].map((arm) => {
						const rs = of(arm, m, t)
						return `${count(rs, (r) => r.requirementsMet)}/${rs.length}`
					}),
				),
			]),
		),
	)

	const bad = of("baka").filter((r) => !r.planExact || !r.exact || !r.applyOk)
	out.push("\n### Runs with Baka that did not produce the gold tree\n")
	out.push(
		bad.length === 0
			? "None."
			: table(
					["model", "task", "trial", "plan right", "tree equals gold", "note"],
					bad.map((r) => [
						r.model,
						r.task,
						r.trial,
						r.planExact,
						r.exact,
						(r.note || "").replace(/\|/g, "/").replace(/\n/g, " ").slice(0, 160),
					]),
				),
	)
	if (errors.length > 0) {
		out.push(`\n### Runs that errored (not scored): ${errors.length}\n`)
		out.push(
			table(
				["arm", "model", "task", "trial", "error"],
				errors.map((r) => [r.arm, r.model, r.task, r.trial, r.error.replace(/\|/g, "/").slice(0, 120)]),
			),
		)
	}
	return out.join("\n")
}

if (process.argv[1]?.endsWith("report.mjs")) {
	process.stdout.write(`${renderTables(JSON.parse(readFileSync(process.argv[2], "utf8")))}\n`)
}
