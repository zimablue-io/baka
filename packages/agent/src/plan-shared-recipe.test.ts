import type { LLMProvider, LLMRequest, LLMResponse, PackManifest } from "@baka/protocol"
import { describe, expect, it } from "vitest"
import { createInitialOrchestrationState, createOrchestratePlanningStep } from "./index"

const scaffold = (
	description: string,
	extra: PackManifest["recipes"][number]["params"] = [],
): PackManifest["recipes"][number] => ({
	id: "scaffold",
	description,
	requiresReasoning: false,
	filePatterns: [],
	validators: [],
	params: [{ name: "name", type: "string", required: true, description: "Name." }, ...extra],
})

const packOf = (name: string, description: string, recipe: PackManifest["recipes"][number]): PackManifest => ({
	name,
	version: "0.1.0",
	description,
	dependencies: [],
	conflictsWith: [],
	packValidators: [],
	recipes: [recipe],
})

const agents = packOf("agents-scaffold", "Agent instruction files.", scaffold("Scaffold AGENTS.md."))
const library = packOf("ts-package", "TypeScript packages.", scaffold("Scaffold a package."))
const api = packOf(
	"hono-api",
	"Hono API apps.",
	scaffold("Scaffold an API app.", [{ name: "port", type: "number", required: false, description: "Port." }]),
)
const unrelated = packOf("starter", "Starter files.", { ...scaffold("x"), id: "add-readme" })
const PACKS = [agents, library, api, unrelated]

/** Answers each call with the next reply and keeps every request. */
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

const planOf = (pack: string, params: Record<string, unknown> = { name: "queue-core" }) => ({
	resolvedSteps: [{ id: "s1", pack, recipe: "scaffold", params }],
})

const INTENT = "Scaffold a library package called queue-core."

async function planWith(replies: unknown[]) {
	const seen: LLMRequest[] = []
	const step = createOrchestratePlanningStep(scripted(replies, seen))
	const result = await step.execute(
		{ intent: INTENT, availablePacks: PACKS },
		createInitialOrchestrationState(INTENT, "/tmp/x"),
	)
	return { result, seen }
}

describe("a recipe id that several packs share is a question of its own", () => {
	it("tells the planner that the pack decides what a shared recipe makes", async () => {
		const { seen } = await planWith([planOf("ts-package"), { pack: "ts-package" }])
		expect(seen[0]?.messages[0]?.content).toContain("The same recipe id can exist in several packs")
	})

	it("asks only the packs that share the recipe, with what each says, and takes the answer", async () => {
		const { result, seen } = await planWith([planOf("agents-scaffold"), { pack: "ts-package" }])
		expect(seen).toHaveLength(2)
		const asked = seen[1]?.messages.at(-1)?.content ?? ""
		expect(asked).toContain(INTENT)
		for (const name of ["agents-scaffold", "ts-package", "hono-api"]) expect(asked).toContain(`pack: ${name}`)
		expect(asked).not.toContain("starter")
		expect(asked).toContain("Scaffold a package.")
		expect(result.output.resolvedSteps[0]?.pack).toBe("ts-package")
		expect(result.output.resolvedSteps[0]?.params).toEqual({ name: "queue-core" })
	})

	it("lets the model answer only with one of those packs", async () => {
		const { seen } = await planWith([planOf("agents-scaffold"), { pack: "ts-package" }])
		const schema = seen[1]?.responseSchema
		expect(schema?.safeParse({ pack: "hono-api" }).success).toBe(true)
		expect(schema?.safeParse({ pack: "starter" }).success).toBe(false)
		expect(schema?.safeParse({ pack: "mobile" }).success).toBe(false)
	})

	it("keeps the pack when the other recipe does not take the params the plan gave", async () => {
		const { result } = await planWith([planOf("hono-api", { name: "x", port: 4010 }), { pack: "ts-package" }])
		expect(result.output.resolvedSteps[0]?.pack).toBe("hono-api")
	})

	it("keeps the plan when the question fails", async () => {
		const { result } = await planWith([planOf("agents-scaffold"), new Error("upstream down")])
		expect(result.success).toBe(true)
		expect(result.output.resolvedSteps[0]?.pack).toBe("agents-scaffold")
	})

	it("asks nothing more for a recipe only one pack has", async () => {
		const seen: LLMRequest[] = []
		const step = createOrchestratePlanningStep(
			scripted([{ resolvedSteps: [{ id: "s1", pack: "starter", recipe: "add-readme", params: { name: "x" } }] }], seen),
		)
		await step.execute(
			{ intent: "add a readme", availablePacks: PACKS },
			createInitialOrchestrationState("add a readme", "/tmp/x"),
		)
		expect(seen).toHaveLength(1)
	})
})
