import { createInitialOrchestrationState, createOrchestratePlanningStep } from "@baka/agent"
import { ENGINE_STATUS, type LLMProvider, type OrchestrationState } from "@baka/protocol"
import { PackRegistry } from "@baka/recipes"

export async function featurePlanningWorkflow(
	intent: string,
	rootDir: string,
	provider: LLMProvider,
	packDirs?: readonly string[],
): Promise<OrchestrationState> {
	const state: OrchestrationState = {
		...createInitialOrchestrationState(intent, rootDir),
		logs: ["Starting baka orchestration flow."],
	}

	// PLANNING — the Orchestrator LLM picks a sequence of {pack, recipe, params}.
	// Planning never mutates the project tree; execution is handled by `baka apply`.
	// Discovery goes through the engine's single PackRegistry so plan sees
	// exactly the packs apply/validate see (tree, project marketplace,
	// user marketplace, bundled).
	const registry = new PackRegistry(rootDir, { packDirs })
	const { packs } = registry.discover(false)
	state.logs.push(`[plan] discovered ${packs.length} pack(s)`)
	if (packs.length === 0) {
		state.status = ENGINE_STATUS.FAILED
		state.logs.push("[plan] no packs were discovered; cannot plan")
		return state
	}

	const orchestratorStep = createOrchestratePlanningStep(provider)
	const planningResult = await orchestratorStep.execute({ intent, availablePacks: packs }, state, {
		llmProvider: provider,
	})
	if (!planningResult.success) {
		state.status = ENGINE_STATUS.FAILED
		state.logs.push(`[plan] orchestrator failed: ${planningResult.error}`)
		return state
	}

	const plan = planningResult.output

	state.executionPlan.steps = plan.resolvedSteps
	state.logs.push(`[plan] resolved ${plan.resolvedSteps.length} step(s)`)
	state.status = ENGINE_STATUS.SUCCESS

	return state
}
