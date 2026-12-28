import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BAKA_DEFAULT_WORKER_MODEL, type LLMProvider, type LLMRequest, type SlotDecl } from "@baka/protocol"
import { afterEach, describe, expect, it } from "vitest"
import { applyPlan, fillSlot, planTemplates, slotPrompt } from "./materialize.js"
import { createDiskSlotStore, createMemorySlotStore, writeSlotCache } from "./slot-cache.js"
import { canonicalJson, hashBytes, slotCacheKey } from "./slots.js"

const cleanup: string[] = []
afterEach(() => {
	for (const d of cleanup.splice(0)) {
		try {
			rmSync(d, { recursive: true, force: true })
		} catch {
			/* best effort */
		}
	}
})

const NOTE = '# {{title}}\n{{#slot "blurb" kind="prose" max=40}}one line{{/slot}}\n'

function project(): { dir: string; templates: string } {
	const dir = mkdtempSync(join(tmpdir(), "baka-materialize-"))
	cleanup.push(dir)
	const templates = join(dir, "templates")
	mkdirSync(templates, { recursive: true })
	writeFileSync(join(templates, "note.md.hbs"), NOTE)
	return { dir, templates }
}

function pin(dir: string, params: Record<string, unknown>, value: string): void {
	const templateHash = hashBytes(NOTE)
	const paramsHash = hashBytes(canonicalJson(params))
	writeSlotCache(dir, {
		key: slotCacheKey({ templateHash, slotId: "blurb", paramsHash, model: "manual" }),
		slotId: "blurb",
		kind: "prose",
		value,
		model: "manual",
		templateHash,
		paramsHash,
	})
}

describe("planTemplates", () => {
	it("reads a recorded .baka/slots cache and plans the same bytes with provider=null", async () => {
		const { dir, templates } = project()
		const params = { title: "Hi" }
		pin(dir, params, "Pinned from disk.")
		const plan = await planTemplates({
			root: dir,
			templatesDir: templates,
			data: {},
			params,
			provider: null,
			model: BAKA_DEFAULT_WORKER_MODEL,
			store: createDiskSlotStore(dir),
			persist: true,
			slotMode: "live",
			records: [],
			onExisting: "skip",
		})
		expect(plan.slots).toHaveLength(1)
		expect(plan.slots[0]).toMatchObject({ id: "blurb", source: "cache", value: "Pinned from disk." })
		expect(plan.files).toHaveLength(1)
		expect(plan.files[0]).toMatchObject({ path: "note.md", op: "create", content: "# Hi\nPinned from disk.\n" })
		// Planning alone never writes the project files.
		expect(existsSync(join(dir, "note.md"))).toBe(false)
	})

	it("plans identical hashes in two separate projects that share the same recorded fill", async () => {
		const params = { title: "Hi" }
		const hashes: Array<string | null> = []
		for (let i = 0; i < 2; i++) {
			const { dir, templates } = project()
			pin(dir, params, "Pinned.")
			const plan = await planTemplates({
				root: dir,
				templatesDir: templates,
				data: {},
				params,
				provider: null,
				model: BAKA_DEFAULT_WORKER_MODEL,
				store: createDiskSlotStore(dir),
				persist: true,
				slotMode: "live",
				records: [],
				onExisting: "skip",
			})
			hashes.push(plan.files[0]?.contentHash ?? null)
		}
		expect(hashes[0]).toBe(hashes[1])
		expect(hashes[0]).toBe(hashBytes("# Hi\nPinned.\n"))
	})

	it("does not write fresh fills to the store when persist is false", async () => {
		const { dir, templates } = project()
		const { plan, written } = await planWith(dir, templates, [{ value: "Fresh." }], false)
		expect(plan.slots[0]).toMatchObject({ source: "llm", model: "fake-model", value: "Fresh." })
		expect(existsSync(join(dir, ".baka"))).toBe(false)
		expect(written).toEqual([])
	})

	it("asks the model with the rendered file around the slot and the params filled into the hint", async () => {
		const { dir, templates } = project()
		writeFileSync(
			join(templates, "note.md.hbs"),
			`export function {{name}}(input: string): string {\n\t{{#slot "body" kind="prose"}}Body of {{name}}.{{/slot}}\n}\n// {{#slot "after" kind="prose"}}a note{{/slot}}\n`,
		)
		const { prompts } = await planWith(dir, templates, [{ value: "return input" }, { value: "done" }], true, {
			name: "slug",
		})
		expect(prompts[0]).toContain(
			"file: note.md\n--- start of file ---\nexport function slug(input: string): string {\n\t<<<FILL>>>\n}\n// <<<slot after>>>\n\n--- end of file ---",
		)
		expect(prompts[0]).toContain("hint: Body of slug.")
		expect(prompts[1]).toContain("\t<<<slot body>>>\n}\n// <<<FILL>>>")
	})

	it("asks again, rather than reusing the cached fill, when what the model is shown changes", async () => {
		const { dir, templates } = project()
		writeFileSync(join(templates, "note.md.hbs"), `{{data.v}} {{#slot "blurb" kind="prose"}}one line{{/slot}}\n`)
		const store = createMemorySlotStore()
		const run = async (v: number) =>
			(await planWith(dir, templates, [{ value: "Fill." }], true, {}, { v }, store)).plan.slots[0]?.source
		expect(await run(1)).toBe("llm")
		expect(await run(1)).toBe("cache")
		expect(await run(2)).toBe("llm")
	})
})

async function planWith(
	dir: string,
	templates: string,
	replies: Array<{ value: unknown }>,
	persist: boolean,
	params: Record<string, unknown> = { title: "Hi" },
	data: Record<string, unknown> = {},
	inner = createMemorySlotStore(),
) {
	const prompts: string[] = []
	const written: unknown[] = []
	const provider: LLMProvider = {
		name: "fake",
		validateConfig: () => {},
		chat: async <T>(request: LLMRequest) => {
			prompts.push(request.messages.find((m) => m.role === "user")?.content ?? "")
			return { content: replies.shift() as T, usage: { promptTokens: 0, completionTokens: 0 }, raw: null }
		},
	}
	const plan = await planTemplates({
		root: dir,
		templatesDir: templates,
		data,
		params,
		provider,
		model: "fake-model",
		store: {
			read: inner.read,
			write: (record) => {
				written.push(record)
				inner.write(record)
			},
		},
		persist,
		slotMode: "live",
		records: [],
		onExisting: "skip",
	})
	return { plan, prompts, written }
}

describe("applyPlan", () => {
	it("writes the planned creates and reports what it created", async () => {
		const { dir, templates } = project()
		pin(dir, { title: "Hi" }, "Pinned.")
		const plan = await planTemplates({
			root: dir,
			templatesDir: templates,
			data: {},
			params: { title: "Hi" },
			provider: null,
			model: BAKA_DEFAULT_WORKER_MODEL,
			store: createDiskSlotStore(dir),
			persist: true,
			slotMode: "live",
			records: [],
			onExisting: "skip",
		})
		const done = applyPlan(dir, plan)
		expect(done).toEqual({ created: ["note.md"], createdDirs: [], overwritten: [] })
		expect(existsSync(join(dir, "note.md"))).toBe(true)
	})
})

describe("fillSlot", () => {
	const ask = (slot: SlotDecl): string => {
		return slotPrompt(slot, slot.hint, {}, null)
	}
	const slot = (kind: SlotDecl["kind"], max?: number): SlotDecl => ({ id: "s", kind, hint: "h", file: "f.hbs", max })

	it("states a prose cap in characters with a target below it", () => {
		expect(ask(slot("prose", 400))).toContain(
			"limit: at most 400 characters, spaces included (a longer value is rejected); aim for about 320",
		)
	})

	it("states a list cap in items", () => {
		expect(ask(slot("list", 5))).toContain("limit: at most 5 items")
	})

	it("refuses a reply with nothing in it", async () => {
		const replies = [
			{ kind: "prose" as const, value: "  \n" },
			{ kind: "list" as const, value: [] },
			{ kind: "json" as const, value: {} },
		]
		for (const { kind, value } of replies) {
			const provider: LLMProvider = {
				name: "fake",
				validateConfig: () => {},
				chat: async <T>() => ({
					content: { value } as T,
					usage: { promptTokens: 0, completionTokens: 0 },
					raw: null,
				}),
			}
			await expect(fillSlot(slot(kind), "p", provider, "m")).rejects.toMatchObject({ code: "slot-fill-invalid" })
		}
	})

	it("states no limit for a json slot, which the schema does not cap, or when there is none", () => {
		expect(ask(slot("json", 10))).not.toContain("limit:")
		expect(ask(slot("prose"))).not.toContain("limit:")
	})
})
