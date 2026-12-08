import type { LLMProvider, LLMRequest, LLMResponse, PackManifest } from "@baka/protocol"
import { describe, expect, it } from "vitest"
import { createInitialOrchestrationState, createOrchestratePlanningStep } from "./index"

const pack: PackManifest = {
	name: "web",
	version: "0.1.0",
	description: "Web pieces.",
	dependencies: [],
	conflictsWith: [],
	packValidators: [],
	recipes: [
		{
			id: "add-hero",
			description: "Add a hero.",
			requiresReasoning: false,
			filePatterns: [],
			validators: [],
			params: [{ name: "name", type: "string", required: true, description: "App name." }],
		},
	],
}

/** Answers each call with the next plan and keeps every request, so a test sees what was sent back. */
function scripted(plans: unknown[], seen: LLMRequest[]): LLMProvider {
	let call = 0
	return {
		name: "fake",
		chat: <T>(request: LLMRequest): Promise<LLMResponse<T>> => {
			seen.push({ ...request, messages: [...request.messages] })
			const content = plans[Math.min(call++, plans.length - 1)]
			return Promise.resolve({ content: content as T, usage: { promptTokens: 0, completionTokens: 0 }, raw: null })
		},
		validateConfig: () => {},
	}
}

const plan = (params: Record<string, unknown>, packName = "web") => ({
	resolvedSteps: [{ id: "s1", pack: packName, recipe: "add-hero", params }],
})

async function planWith(plans: unknown[]) {
	const seen: LLMRequest[] = []
	const step = createOrchestratePlanningStep(scripted(plans, seen))
	const state = createInitialOrchestrationState("add a hero for salt-dock", "/tmp/x")
	const result = await step.execute({ intent: "add a hero for salt-dock", availablePacks: [pack] }, state)
	return { result, seen }
}

describe("planning step sends a plan that does not fit the catalog back", () => {
	it("names the declared param when the model wrote the type as the key", async () => {
		const { result, seen } = await planWith([plan({ string: "salt-dock" }), plan({ name: "salt-dock" })])
		expect(result.success).toBe(true)
		expect(result.output.resolvedSteps[0]?.params).toEqual({ name: "salt-dock" })
		expect(seen).toHaveLength(2)
		const asked = seen[1]?.messages.at(-1)?.content ?? ""
		expect(asked).toContain("step s1 (web/add-hero)")
		expect(asked).toContain("the declared params are name")
	})

	it("reads a pack written with its version as the pack, without asking again", async () => {
		const { result, seen } = await planWith([plan({ name: "salt-dock" }, "web v0.1.0")])
		expect(result.output.resolvedSteps[0]?.pack).toBe("web")
		expect(seen).toHaveLength(1)
	})

	it("names the packs when the model wrote a pack the catalog lacks", async () => {
		const { seen } = await planWith([plan({ name: "salt-dock" }, "mobile"), plan({ name: "salt-dock" })])
		expect(seen[1]?.messages.at(-1)?.content).toContain('pack "mobile" is not in the catalog; the packs are web')
	})

	it("keeps the first plan when a repair call fails", async () => {
		const seen: LLMRequest[] = []
		const first = plan({ string: "salt-dock" })
		let call = 0
		const provider: LLMProvider = {
			name: "fake",
			chat: <T>(request: LLMRequest): Promise<LLMResponse<T>> => {
				seen.push(request)
				if (call++ > 0) return Promise.reject(new Error("upstream down"))
				return Promise.resolve({ content: first as T, usage: { promptTokens: 0, completionTokens: 0 }, raw: null })
			},
			validateConfig: () => {},
		}
		const step = createOrchestratePlanningStep(provider)
		const result = await step.execute(
			{ intent: "add a hero", availablePacks: [pack] },
			createInitialOrchestrationState("add a hero", "/tmp/x"),
		)
		expect(result.success).toBe(true)
		expect(result.output.resolvedSteps[0]?.params).toEqual({ string: "salt-dock" })
		expect(seen).toHaveLength(2)
	})

	it("tells the model to leave out params the intent does not give, and shows the defaults it would get", async () => {
		const { seen } = await planWith([plan({ name: "salt-dock" })])
		const messages = seen[0]?.messages ?? []
		expect(messages[0]?.content).toContain("leave every other param out")
		expect(messages[1]?.content).toContain("- name: string (required)")
	})

	it("asks once for a plan that fits and never again", async () => {
		const { seen } = await planWith([plan({ name: "salt-dock" })])
		expect(seen).toHaveLength(1)
	})

	it("gives up after two repairs and returns the plan as it stands", async () => {
		const { result, seen } = await planWith([plan({ string: "salt-dock" })])
		expect(seen).toHaveLength(3)
		expect(result.output.resolvedSteps[0]?.params).toEqual({ string: "salt-dock" })
	})
})
