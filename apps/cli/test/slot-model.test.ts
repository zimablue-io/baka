// `baka run` against a stand-in model server: the model is shown the file around its slot, and a reply that was
// cut off or says nothing is neither written nor cached.

import { spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"

const DIST_INDEX = join(__dirname, "..", "dist", "index.js")

let project: string
let home: string
let server: Server
let url: string
let prompts: string[]
let reply: { content: string; finish_reason: string }

beforeEach(async () => {
	project = mkdtempSync(join(tmpdir(), "baka-slotmodel-"))
	home = mkdtempSync(join(tmpdir(), "baka-slotmodel-home-"))
	const root = join(project, "packs", "code")
	mkdirSync(join(root, "write", "templates"), { recursive: true })
	writeFileSync(
		join(root, "manifest.ts"),
		`export const Manifest = { name: "code", version: "0.0.0", description: "x", dependencies: [], conflictsWith: [],
  recipes: [{ id: "write", description: "x", requiresReasoning: true, filePatterns: [], validators: [], params: [
    { name: "name", type: "string", required: true, description: "function name" },
  ] }], packValidators: [] }
`,
	)
	writeFileSync(
		join(root, "write", "templates", "{{name}}.ts.hbs"),
		`export function {{name}}(input: string): string {\n\t{{#slot "body" kind="prose" max=60}}Lower-case the input of {{name}}.{{/slot}}\n}\n`,
	)
	prompts = []
	server = createServer((req, res) => {
		let raw = ""
		req.on("data", (c) => {
			raw += c
		})
		req.on("end", () => {
			const body = JSON.parse(raw) as { messages: Array<{ role: string; content: string }> }
			prompts.push(body.messages.find((m) => m.role === "user")?.content ?? "")
			res.setHeader("Content-Type", "application/json")
			const { content, finish_reason } = reply
			res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason }], usage: {} }))
		})
	})
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
	url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
})

afterEach(() => {
	server.close()
	rmSync(project, { recursive: true, force: true })
	rmSync(home, { recursive: true, force: true })
})

function run(): Promise<{ code: number | null; stdout: string }> {
	return new Promise((resolve) => {
		const child = spawn("node", [DIST_INDEX, "run", "code/write", "--name", "slug", "--json"], {
			cwd: project,
			env: {
				...process.env,
				HOME: home,
				BAKA_HOME: home,
				BAKA_PACK_DIRS: "",
				BAKA_LLM_BASE_URL: url,
				BAKA_LLM_MODEL: "stand-in",
			},
		})
		let stdout = ""
		child.stdout.on("data", (b: Buffer) => {
			stdout += b.toString()
		})
		child.on("close", (code) => resolve({ code, stdout }))
	})
}

const cached = (): string[] => {
	const dir = join(project, ".baka", "slots")
	return existsSync(dir) ? readdirSync(dir) : []
}

it("shows the model the signature around its slot and caches a whole reply", async () => {
	reply = { content: JSON.stringify({ value: "return input.toLowerCase()" }), finish_reason: "stop" }
	expect((await run()).code).toBe(0)
	expect(prompts[0]).toContain("file: slug.ts")
	expect(prompts[0]).toContain("export function slug(input: string): string {\n\t<<<FILL>>>\n}")
	expect(prompts[0]).toContain("hint: Lower-case the input of slug.")
	expect(readFileSync(join(project, "slug.ts"), "utf-8")).toBe(
		"export function slug(input: string): string {\n\treturn input.toLowerCase()\n}\n",
	)
	expect(cached()).toHaveLength(1)
})

it.each([
	["ran out of tokens", JSON.stringify({ value: "return input.to" }), "length"],
	["is longer than the cap", JSON.stringify({ value: "x".repeat(61) }), "stop"],
	["says nothing", JSON.stringify({ value: "  " }), "stop"],
	["is empty", "", "stop"],
])("writes and caches nothing when the reply %s", async (_why, content, finish_reason) => {
	reply = { content, finish_reason }
	const result = await run()
	expect(result.code).not.toBe(0)
	expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, changeset: [] })
	expect(existsSync(join(project, "slug.ts"))).toBe(false)
	expect(cached()).toEqual([])
})
