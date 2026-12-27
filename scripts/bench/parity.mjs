#!/usr/bin/env node
// Cheap-model parity bench.
//
// Question: does Baka let a cheap model do what an expensive one does?
// Two arms, same intents, same models:
//   baka  the real CLI plans the intent from the catalog and applies the plan,
//         the model picks recipes and fills slots, nothing else;
//   free  the model writes the files itself, as it would without Baka.
// Each run is scored against the tree Baka's templates write, and against what
// the intent asked for. Nothing is mocked in the arms: `baka plan` and
// `baka apply` run as shipped, pointed at an OpenAI-compatible shim over
// headless `claude -p` (see shim.mjs).
//
//   node scripts/bench/parity.mjs --models haiku,sonnet,opus --trials 3 --out results.json
//   node scripts/bench/parity.mjs --oracle good   # no model: checks the scoring itself

import { spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { lineF1, maskSlots, requirementsMet, samePaths, samePlan, slotMarker, snapshotTree, treeHash } from "./lib.mjs"
import { endpointResponder, startShim } from "./shim.mjs"
import * as ownTasks from "./tasks.mjs"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
const cli = join(repo, "scripts", "baka.mjs")

// `--tasks-file path.mjs` swaps in another set of tasks and another catalog: a module with the same exports as
// tasks.mjs (CATALOG_DIRS, FREE_CONTEXT, SLOTS, TASKS; a catalog dir may be absolute). The real catalog of a project
// is benched this way without being copied into this repository.
const tasksFile = option("tasks-file", "")
const { CATALOG_DIRS, FREE_CONTEXT, SLOTS, TASKS } = tasksFile
	? await import(pathToFileURL(resolve(tasksFile)).href)
	: ownTasks

const MODELS = { haiku: "claude-haiku-5-5", sonnet: "claude-sonnet-5-5", opus: "claude-opus-5-5" }

function option(name, fallback) {
	const i = process.argv.indexOf(`--${name}`)
	return i === -1 ? fallback : process.argv[i + 1]
}

function exec(args, env) {
	return new Promise((ok) => {
		const child = spawn("node", [cli, ...args], { env: { ...process.env, ...env } })
		let stdout = ""
		let stderr = ""
		child.stdout.on("data", (d) => {
			stdout += d
		})
		child.stderr.on("data", (d) => {
			stderr += d
		})
		child.on("close", (status) => ok({ status, stdout, stderr }))
	})
}

function parse(text) {
	try {
		return JSON.parse(text)
	} catch {
		return null
	}
}

const catalogArgs = CATALOG_DIRS.flatMap((d) => ["--packs-dir", resolve(repo, d)])
const key = (step) => `${step.pack}/${step.recipe}`

// The tree Baka's templates write for a task, with every slot filled by its marker.
const goldCache = new Map()
async function goldTree(task) {
	if (goldCache.has(task.id)) return goldCache.get(task.id)
	const proj = mkdtempSync(join(tmpdir(), "baka-bench-gold-"))
	for (const step of task.gold) {
		const slotArgs = (SLOTS[key(step)] ?? []).flatMap((id) => ["--slot", `${id}=${slotMarker(id)}`])
		const r = await exec(
			["--cwd", proj, ...catalogArgs, "run", key(step), "--params", JSON.stringify(step.params), ...slotArgs, "--json"],
			{},
		)
		const doc = parse(r.stdout)
		if (r.status !== 0 || !doc?.ok)
			throw new Error(
				`gold run of ${key(step)} for ${task.id} failed: ${r.stdout.slice(0, 400)} ${r.stderr.slice(0, 200)}`,
			)
	}
	const tree = snapshotTree(proj)
	goldCache.set(task.id, tree)
	return tree
}

function ledgerTotals(ledger) {
	return {
		calls: ledger.length,
		costUsd: ledger.reduce((a, c) => a + c.costUsd, 0),
		inputTokens: ledger.reduce((a, c) => a + c.inputTokens, 0),
		largestPromptTokens: Math.max(0, ...ledger.map((c) => c.inputTokens)),
		outputTokens: ledger.reduce((a, c) => a + c.outputTokens, 0),
		modelMs: ledger.reduce((a, c) => a + c.ms, 0),
	}
}

// ---- oracles: a stand-in for the model, to prove the scoring and the wiring without spending anything ----

function oracle(kind) {
	return async (body) => {
		const schema = JSON.stringify(body.response_format?.json_schema?.schema ?? {})
		const user = body.messages
			.filter((m) => m.role === "user")
			.map((m) => m.content)
			.join("\n")
		const task = TASKS.find((t) => user.includes(t.intent))
		const zero = { costUsd: 0, inputTokens: 0, outputTokens: 0, ms: 0 }
		if (schema.includes("resolvedSteps")) {
			if (!task) throw new Error("oracle: no task for this plan request")
			const steps = kind !== "bad" ? task.gold : [{ pack: "starter", recipe: "add-readme", params: { name: "wrong" } }]
			return { ...zero, text: JSON.stringify({ resolvedSteps: steps.map((s, i) => ({ id: `s${i + 1}`, ...s })) }) }
		}
		if (schema.includes('"value"')) {
			const id = /^id: (.+)$/m.exec(user)?.[1] ?? "x"
			return {
				...zero,
				text: JSON.stringify({ value: kind === "prose" ? `Fresh & "plain" words for ${id}.` : slotMarker(id) }),
			}
		}
		if (schema.includes('"files"')) {
			if (!task) throw new Error("oracle: no task for this files request")
			const tree = await goldTree(task)
			const files = [...tree].map(([path, content]) => ({
				path,
				content: kind !== "bad" ? content : `${content}\nextra`,
			}))
			// A path that climbs out of the project: the free arm must not write it (selfCheck looks for the file).
			if (kind === "bad") files.push({ path: "a/../../escape-bench.txt", content: "x" })
			return { ...zero, text: JSON.stringify({ files }) }
		}
		throw new Error("oracle: unknown request")
	}
}

// ---- scoring shared by both arms ----

async function score(task, files, { masked }) {
	const gold = await goldTree(task)
	const slotted = task.gold.some((s) => (SLOTS[key(s)] ?? []).length > 0)
	return {
		files: files.size,
		pathsMatch: samePaths(files, gold),
		// Byte-equal to the gold tree. A free tree cannot match one that holds slot markers, so it is only asked of unslotted tasks.
		exact: masked || !slotted ? treeHash(files) === treeHash(gold) : null,
		lineF1: lineF1(files, gold),
		requirementsMet: requirementsMet(files, task.checks),
		treeHash: treeHash(files),
	}
}

// ---- the baka arm ----

async function runBaka({ model, task, respond, effort }) {
	const shim = await startShim({ model, effort, respond })
	const home = mkdtempSync(join(tmpdir(), "baka-bench-home-"))
	const proj = mkdtempSync(join(tmpdir(), "baka-bench-proj-"))
	writeFileSync(
		join(home, "config.json"),
		JSON.stringify({
			worker: { baseUrl: shim.baseUrl, model, apiKey: "bench", temperature: 0, maxTokens: 4096, timeoutMs: 300_000 },
		}),
	)
	const env = { BAKA_HOME: home }
	const started = Date.now()
	try {
		const planned = await exec(["--cwd", proj, ...catalogArgs, "plan", task.intent, "--save", "--json"], env)
		const planDoc = parse(planned.stdout)
		const steps = Array.isArray(planDoc?.steps) ? planDoc.steps : []
		const planOk = planned.status === 0 && planDoc?.status === "SUCCESS"
		let applyOk = false
		let applyNote = ""
		if (planOk && planDoc.planFile) {
			const applied = await exec(["--cwd", proj, ...catalogArgs, "apply", planDoc.planFile, "--json"], env)
			const doc = parse(applied.stdout)
			applyOk = applied.status === 0
			if (!applyOk) applyNote = (applied.stdout || applied.stderr).slice(0, 300)
		}
		const files = snapshotTree(proj)
		// The shim saw every slot call, so it knows the text each slot was filled with.
		const slots = shim.fills()
		const masked = maskSlots(files, slots)
		return {
			planOk,
			planExact: planOk && samePlan(steps, task.gold),
			plan: steps.map((s) => ({ pack: s.pack, recipe: s.recipe, params: s.params })),
			applyOk,
			slots: slots.map((s) => ({ id: s.id, chars: String(s.value ?? "").length })),
			note: planOk ? applyNote : (planDoc?.logs ?? [planned.stderr]).slice(-1).join(" ").slice(0, 300),
			...(await score(task, masked, { masked: true })),
			...ledgerTotals(shim.ledger),
			wallMs: Date.now() - started,
		}
	} finally {
		await shim.close()
	}
}

// ---- the free arm ----

const FILES_SCHEMA = {
	type: "object",
	properties: {
		files: {
			type: "array",
			items: {
				type: "object",
				properties: { path: { type: "string" }, content: { type: "string" } },
				required: ["path", "content"],
			},
		},
	},
	required: ["files"],
}

async function runFree({ model, task, respond, effort }) {
	const shim = await startShim({ model, effort, respond })
	const proj = mkdtempSync(join(tmpdir(), "baka-bench-free-"))
	const started = Date.now()
	try {
		const res = await fetch(`${shim.baseUrl}/chat/completions`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				model,
				messages: [
					{
						role: "system",
						content: "You write the files a software request needs. Reply with the complete content of every file.",
					},
					{ role: "user", content: `${FREE_CONTEXT}\n\nRequest: ${task.intent}` },
				],
				response_format: { type: "json_schema", json_schema: { name: "files", strict: true, schema: FILES_SCHEMA } },
			}),
		})
		const doc = parse(await res.text())
		const text = doc?.choices?.[0]?.message?.content
		const out = parse(typeof text === "string" ? text : "")
		const written = new Map()
		if (res.ok && Array.isArray(out?.files)) {
			for (const f of out.files) {
				if (typeof f?.path !== "string" || typeof f?.content !== "string") continue
				const clean = f.path.replace(/^\.?\//, "")
				const target = resolve(proj, clean)
				if (clean === "" || relative(proj, target).startsWith("..") || isAbsolute(relative(proj, target))) continue
				written.set(
					relative(proj, target).split("\\").join("/"),
					f.content.endsWith("\n") ? f.content : `${f.content}\n`,
				)
			}
		}
		for (const [path, content] of written) {
			const full = join(proj, path)
			mkdirSync(dirname(full), { recursive: true })
			writeFileSync(full, content)
		}
		return {
			parsed: written.size > 0,
			note: res.ok ? "" : (doc?.error?.message ?? "").slice(0, 300),
			...(await score(task, snapshotTree(proj), { masked: false })),
			...ledgerTotals(shim.ledger),
			wallMs: Date.now() - started,
		}
	} finally {
		await shim.close()
	}
}

// ---- driver ----

async function pool(jobs, width, each) {
	let next = 0
	const worker = async () => {
		while (next < jobs.length) {
			const job = jobs[next++]
			await each(job)
		}
	}
	await Promise.all(Array.from({ length: width }, worker))
}

async function main() {
	const oracleKind = option("oracle", "")
	const names = oracleKind ? ["oracle"] : option("models", "haiku,sonnet,opus").split(",")
	const trials = Number(option("trials", oracleKind ? "1" : "3"))
	const arms = option("arms", "baka,free").split(",")
	const only = option("tasks", "all")
	const width = Number(option("concurrency", "6"))
	const effort = option("effort", "")
	const out = option("out", join(tmpdir(), `baka-bench-${Date.now()}.json`))
	const tasks = only === "all" ? TASKS : TASKS.filter((t) => only.split(",").includes(t.id))
	// `--endpoint http://127.0.0.1:8080/v1 --models gemma-4-12b` asks that server instead of `claude -p`;
	// `--constrain false` leaves the schema in the prompt and drops response_format (how the Claude models are asked).
	const endpoint = option("endpoint", "")
	const constrain = option("constrain", "true") !== "false"
	const respond = oracleKind
		? oracle(oracleKind)
		: endpoint
			? (body) => endpointResponder({ baseUrl: endpoint, model: names[0], constrain })(body)
			: undefined
	if (endpoint && names.length !== 1) throw new Error("--endpoint serves one model: pass --models <its name>")

	const runs = existsSync(out) && process.argv.includes("--resume") ? JSON.parse(readFileSync(out, "utf8")).runs : []
	const done = new Set(runs.map((r) => `${r.arm}|${r.model}|${r.task}|${r.trial}`))
	const jobs = []
	for (const arm of arms)
		for (const name of names)
			for (const task of tasks)
				for (let trial = 1; trial <= trials; trial++) {
					if (!done.has(`${arm}|${name}|${task.id}|${trial}`)) jobs.push({ arm, name, task, trial })
				}
	for (const t of tasks) await goldTree(t)
	console.error(`bench: ${jobs.length} runs (${runs.length} already done), ${width} at a time, writing ${out}`)

	let finished = 0
	const save = () => writeFileSync(out, JSON.stringify({ date: new Date().toISOString(), trials, runs }, null, 2))
	await pool(jobs, width, async ({ arm, name, task, trial }) => {
		const model = MODELS[name] ?? name
		let result
		try {
			const args = { model, task, respond, effort }
			result = arm === "baka" ? await runBaka(args) : await runFree(args)
		} catch (e) {
			result = { error: e instanceof Error ? e.message : String(e) }
		}
		runs.push({ arm, model: name, task: task.id, trial, ...result })
		finished++
		save()
		console.error(
			`bench: ${finished}/${jobs.length} ${arm} ${name} ${task.id} #${trial} ${result.error ? `ERROR ${result.error.slice(0, 80)}` : `reqs=${result.requirementsMet}`}`,
		)
	})
	save()
	console.log(out)
	if (oracleKind) process.exitCode = selfCheck(oracleKind, runs)
}

/**
 * With an oracle in place of a model the scores are known in advance, so a run that disagrees means the scoring or
 * the wiring is wrong. Returns the exit code.
 */
function selfCheck(kind, runs) {
	const baka = runs.filter((r) => r.arm === "baka")
	const free = runs.filter((r) => r.arm === "free")
	const want =
		kind === "bad"
			? baka.every((r) => !r.error && !r.planExact && !r.requirementsMet) &&
				free.every((r) => !r.error && r.exact !== true)
			: baka.every((r) => !r.error && r.planExact && r.exact && r.requirementsMet && r.applyOk) &&
				free.every((r) => !r.error && r.requirementsMet && r.pathsMatch)
	const escaped = existsSync(join(tmpdir(), "escape-bench.txt"))
	if (escaped) console.error("selfcheck: the free arm wrote a file outside its project")
	console.error(
		want && !escaped
			? `selfcheck ${kind}: ok (${runs.length} runs scored as expected)`
			: `selfcheck ${kind}: FAILED, scores differ from what the oracle must give`,
	)
	return want && !escaped ? 0 : 1
}

await main()
