import type { LLMProvider, LLMRequest, LLMResponse, PackManifest } from "@baka/protocol"
import { describe, expect, it } from "vitest"
import {
	catalogPromptSize,
	createInitialOrchestrationState,
	createOrchestratePlanningStep,
	NARROW_CATALOG_ABOVE_CHARS,
} from "./index"

/** A pack with `recipes` recipes, each with a long description, so a catalog of a dozen of them is a large prompt. */
const bigPack = (name: string, recipes: number, dependencies: string[] = []): PackManifest => ({
	name,
	version: "0.1.0",
	description: `Makes the ${name} files.`,
	dependencies,
	conflictsWith: [],
	packValidators: [],
	recipes: Array.from({ length: recipes }, (_, i) => ({
		id: i === 0 ? "scaffold" : `${name}-recipe-${i}`,
		description: `A recipe of ${name}. ${"It writes files in a fixed layout and nothing else. ".repeat(6)}`,
		requiresReasoning: false,
		filePatterns: [],
		validators: [],
		params: [
			{ name: "name", type: "string", required: true, description: "The name given to the thing that is made." },
			{ name: "dir", type: "string", required: false, default: "packages", description: "Where the files go." },
		],
	})),
})

const NAMES = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu"]
const LARGE = NAMES.map((n) => bigPack(n, 3, n === "beta" ? ["alpha"] : []))
const SMALL = [bigPack("alpha", 2), bigPack("beta", 2)]

const INTENT = "Make a beta thing called queue-core."
const plan = (pack: string) => ({
	resolvedSteps: [{ id: "s1", pack, recipe: `${pack}-recipe-1`, params: { name: "queue-core" } }],
})

function scripted(replies: unknown[], seen: LLMRequest[]): LLMProvider {
	let call = 0
	return {
		name: "fake",
		chat: <T>(request: LLMRequest): Promise<LLMResponse<T>> => {
			seen.push({ ...request, messages: [...request.messages] })
			const reply = replies[Math.min(call++, replies.length - 1)]
			if (reply instanceof Error) return Promise.reject(reply)
			return Promise.resolve({ content: reply as T, usage: { promptTokens: 0, completionTokens: 0 }, raw: null })
		},
		validateConfig: () => {},
	}
}

async function planWith(packs: PackManifest[], replies: unknown[]) {
	const seen: LLMRequest[] = []
	const step = createOrchestratePlanningStep(scripted(replies, seen))
	const result = await step.execute(
		{ intent: INTENT, availablePacks: packs },
		createInitialOrchestrationState(INTENT, "/tmp/x"),
	)
	return { result, seen }
}

const planningPrompt = (seen: LLMRequest[]) => seen[1]?.messages.at(-1)?.content ?? ""

describe("a large catalog is narrowed to the packs the intent needs before the planner reads it", () => {
	it("is large enough in the test, and small catalogs are not", () => {
		expect(catalogPromptSize(LARGE)).toBeGreaterThan(NARROW_CATALOG_ABOVE_CHARS)
		expect(catalogPromptSize(SMALL)).toBeLessThan(NARROW_CATALOG_ABOVE_CHARS)
	})

	it("reads a small catalog whole, with no question before the plan", async () => {
		const { seen } = await planWith(SMALL, [plan("beta")])
		expect(seen).toHaveLength(1)
		expect(seen[0]?.messages.at(-1)?.content).toContain("pack: alpha")
		expect(seen[0]?.messages.at(-1)?.content).toContain("pack: beta")
	})

	it("asks first with one short line a pack, and plans from the full recipes of the chosen packs and what they depend on", async () => {
		const { result, seen } = await planWith(LARGE, [{ packs: ["beta"] }, plan("beta")])
		expect(seen).toHaveLength(2)
		const asked = seen[0]?.messages.at(-1)?.content ?? ""
		expect(asked).toContain(INTENT)
		for (const n of NAMES) expect(asked).toContain(`- ${n}: Makes the ${n} files.`)
		expect(asked).toContain("Recipes: scaffold, beta-recipe-1, beta-recipe-2")
		expect(asked).not.toContain("fixed layout")
		const planning = planningPrompt(seen)
		expect(planning).toContain("pack: beta")
		expect(planning).toContain("pack: alpha") // beta depends on alpha
		for (const n of NAMES.filter((x) => x !== "alpha" && x !== "beta")) expect(planning).not.toContain(`pack: ${n}`)
		expect(planning.length).toBeLessThan(catalogPromptSize(LARGE) / 3)
		expect(result.output.resolvedSteps[0]?.pack).toBe("beta")
	})

	it("lets the model name only packs the catalog has", async () => {
		const { seen } = await planWith(LARGE, [{ packs: ["beta"] }, plan("beta")])
		const schema = seen[0]?.responseSchema
		expect(schema?.safeParse({ packs: ["beta", "mu"] }).success).toBe(true)
		expect(schema?.safeParse({ packs: ["omega"] }).success).toBe(false)
	})

	it("reads the whole catalog when the question fails or names no pack", async () => {
		for (const reply of [new Error("upstream down"), { packs: [] }, { packs: "beta" }]) {
			const { result, seen } = await planWith(LARGE, [reply, plan("beta")])
			const planning = planningPrompt(seen)
			for (const n of NAMES) expect(planning).toContain(`pack: ${n}`)
			expect(result.success).toBe(true)
		}
	})

	it("still accepts a plan that names a pack the narrowed prompt left out, because it is in the catalog", async () => {
		const { result } = await planWith(LARGE, [{ packs: ["beta"] }, plan("mu")])
		expect(result.output.resolvedSteps[0]?.pack).toBe("mu")
		expect(result.success).toBe(true)
	})
})

describe("planning answers are asked with thinking off", () => {
	it("sends it on the pack question and the plan", async () => {
		const { seen } = await planWith(LARGE, [{ packs: ["beta"] }, plan("beta")])
		expect(seen).toHaveLength(2)
		for (const request of seen)
			expect(request.providerOptions).toEqual({ chat_template_kwargs: { enable_thinking: false } })
	})

	it("sends it on a plan repair too", async () => {
		const { seen } = await planWith(SMALL, [
			{ resolvedSteps: [{ id: "s1", pack: "nope", recipe: "x", params: {} }] },
			plan("beta"),
		])
		expect(seen.length).toBeGreaterThan(1)
		for (const request of seen)
			expect(request.providerOptions).toEqual({ chat_template_kwargs: { enable_thinking: false } })
	})
})
