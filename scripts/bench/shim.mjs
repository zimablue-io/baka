// An OpenAI-compatible /v1/chat/completions endpoint backed by headless
// `claude -p`, so the real Baka CLI can be pointed at a Claude model with no
// provider code in Baka. One shim serves one model for one run and keeps a
// ledger of what each call cost, so a run's price is the sum of its calls.
//
// Not product code: the bench uses it and nothing else does.

import { spawn } from "node:child_process"
import { mkdtempSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"

/** One headless call. `system` replaces Claude Code's own system prompt; no tools, no session files. */
function askClaude({ model, system, prompt, effort, timeoutMs = 240_000 }) {
	const args = [
		"-p",
		"--model",
		model,
		"--tools",
		"",
		"--system-prompt",
		system,
		"--no-session-persistence",
		"--disable-slash-commands",
		"--strict-mcp-config",
		"--output-format",
		"json",
	]
	if (effort) args.push("--effort", effort)
	const started = Date.now()
	return new Promise((resolve, reject) => {
		const child = spawn("claude", args, { cwd: mkdtempSync(join(tmpdir(), "baka-bench-cwd-")) })
		let out = ""
		let err = ""
		const timer = setTimeout(() => {
			child.kill("SIGKILL")
			reject(new Error(`claude timed out after ${timeoutMs}ms`))
		}, timeoutMs)
		child.stdout.on("data", (d) => {
			out += d
		})
		child.stderr.on("data", (d) => {
			err += d
		})
		child.on("error", (e) => {
			clearTimeout(timer)
			reject(e)
		})
		child.on("close", () => {
			clearTimeout(timer)
			let doc
			try {
				doc = JSON.parse(out)
			} catch {
				reject(new Error(`claude gave no JSON: ${(out || err).slice(0, 300)}`))
				return
			}
			if (doc.is_error || typeof doc.result !== "string") {
				reject(new Error(`claude failed: ${String(doc.result ?? err).slice(0, 300)}`))
				return
			}
			const u = doc.usage ?? {}
			resolve({
				text: doc.result,
				costUsd: doc.total_cost_usd ?? 0,
				inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
				outputTokens: u.output_tokens ?? 0,
				ms: Date.now() - started,
			})
		})
		child.stdin.end(prompt)
	})
}

/** The system text and the prompt for a chat request, with the response schema spelled out. */
function toClaudePrompt(body) {
	const messages = body.messages ?? []
	const schema = body.response_format?.json_schema?.schema
	const system = [
		...messages.filter((m) => m.role === "system").map((m) => m.content),
		"Return ONLY one JSON object, with no markdown fences and no commentary." +
			(schema ? `\nIt must validate against this JSON Schema:\n${JSON.stringify(schema)}` : ""),
	].join("\n\n")
	const rest = messages.filter((m) => m.role !== "system")
	const prompt =
		rest.length === 1 && rest[0].role === "user"
			? rest[0].content
			: rest.map((m) => `[${m.role}]\n${m.content}`).join("\n\n")
	return { system, prompt }
}

/** The slot a chat request asks for and the value the model gave, or null when it is not a slot call. */
function slotFill(body, text) {
	const schema = JSON.stringify(body.response_format?.json_schema?.schema ?? {})
	if (!schema.includes('"value"')) return null
	const user = (body.messages ?? [])
		.filter((m) => m.role === "user")
		.map((m) => m.content)
		.join("\n")
	const id = /^id: (.+)$/m.exec(user)?.[1]
	try {
		const value = JSON.parse(text)?.value
		return id && typeof value === "string" ? { id, value } : null
	} catch {
		return null
	}
}

/**
 * Answers a chat request from an OpenAI-compatible server (llama.cpp, vLLM, Ollama) instead of `claude -p`: the
 * request goes on as Baka made it, so the server's own constrained decoding applies. With `constrain: false` the
 * schema is put into the prompt and `response_format` is dropped, which is how the Claude models are asked.
 * Nothing is billed: a local model costs nothing per call.
 */
export function endpointResponder({ baseUrl, model, constrain = true, timeoutMs = 600_000 }) {
	return async (body) => {
		const sent = { ...body, model, stream: false }
		if (!constrain) {
			const { system, prompt } = toClaudePrompt(body)
			sent.messages = [
				{ role: "system", content: system },
				{ role: "user", content: prompt },
			]
			delete sent.response_format
		}
		const started = Date.now()
		const res = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(sent),
			signal: AbortSignal.timeout(timeoutMs),
		})
		const doc = await res.json().catch(() => null)
		const text = doc?.choices?.[0]?.message?.content
		if (!res.ok || typeof text !== "string") {
			throw new Error(`endpoint ${res.status}: ${JSON.stringify(doc).slice(0, 300)}`)
		}
		return {
			text,
			costUsd: 0,
			inputTokens: doc.usage?.prompt_tokens ?? 0,
			outputTokens: doc.usage?.completion_tokens ?? 0,
			ms: Date.now() - started,
		}
	}
}

export async function startShim({ model, effort, respond }) {
	const ledger = []
	const server = createServer((req, res) => {
		const chunks = []
		req.on("data", (c) => chunks.push(c))
		req.on("end", async () => {
			const send = (status, doc) => {
				res.writeHead(status, { "content-type": "application/json" })
				res.end(JSON.stringify(doc))
			}
			if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
				send(404, { error: { message: "not found" } })
				return
			}
			try {
				const body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
				const { system, prompt } = toClaudePrompt(body)
				const r = respond ? await respond(body) : await askClaude({ model, system, prompt, effort })
				ledger.push({
					costUsd: r.costUsd,
					inputTokens: r.inputTokens,
					outputTokens: r.outputTokens,
					ms: r.ms,
					slot: slotFill(body, r.text),
				})
				send(200, {
					choices: [{ message: { role: "assistant", content: r.text } }],
					usage: { prompt_tokens: r.inputTokens, completion_tokens: r.outputTokens },
				})
			} catch (e) {
				send(500, { error: { message: e instanceof Error ? e.message : String(e) } })
			}
		})
	})
	await new Promise((ok) => server.listen(0, "127.0.0.1", ok))
	const { port } = server.address()
	return {
		baseUrl: `http://127.0.0.1:${port}/v1`,
		ledger,
		/** The last value the model gave each slot: the one a repair left standing. */
		fills: () => [...new Map(ledger.flatMap((c) => (c.slot ? [[c.slot.id, c.slot]] : []))).values()],
		close: () => new Promise((ok) => server.close(ok)),
	}
}
