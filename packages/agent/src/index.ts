import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import {
	AgentRole,
	BAKA_EXIT_CODE,
	BAKA_PROJECT_PATHS,
	bakaHomeDir,
	normalizeParams as checkRecipeParams,
	type LLMMessage,
	type LLMProvider,
	type LLMRequest,
	type LlmCall,
	type OrchestrationState,
	type PackManifest,
	type ResolvedLLMConfig,
	type ResolvedPlan,
	type StepResponse,
	type WorkflowStep,
} from "@baka/protocol"
import { z } from "zod"
import { isRoleName, type RoleName, readRoleConfig } from "./config/store.js"

// ---------------------------------------------------------------------------
// Public surface
// ---------------------------------------------------------------------------

export interface PlanningInput {
	intent: string
	availablePacks: PackManifest[]
}

export type PlanningOutput = ResolvedPlan

// ---------------------------------------------------------------------------
// Config resolution
//
// Precedence (highest first):
//   1. CLI overrides (the `overrides` arg)
//   2. User config (${BAKA_HOME:-$HOME/.baka}/config.json) — the role's block
//
// The role block in the user config is the source of truth. There is
// NO project-tree merge, NO provider alias, NO active marker. apiKey is
// inline in the role block.
//
// Throws `missing LLM config: <role> role not configured` when the role
// block is absent, or names every missing required field (baseUrl, model,
// apiKey — architecture decision 13) when the block is incomplete. Both
// errors carry `code: BAKA_CONFIG_MISSING`.
// ---------------------------------------------------------------------------

export interface RoleConfigOverrides {
	baseUrl?: string
	apiKey?: string
	model?: string
	temperature?: number
	maxTokens?: number
	timeoutMs?: number
	seed?: number
}

export interface LoadConfigOptions {
	role: RoleName
	cwd: string
	overrides?: RoleConfigOverrides
}

/**
 * Resolves the LLM config for one role from
 * `${BAKA_HOME:-$HOME/.baka}/config.json`.
 *
 * Hard-fails when the role block is absent or missing required fields.
 * Callers should treat `role: "worker"` for plan/apply/pack-design and
 * `role: "validator"` for any pack validator that needs the
 * validator-role LLM.
 */
export async function loadLLMConfig(opts: LoadConfigOptions): Promise<ResolvedLLMConfig> {
	if (!isRoleName(opts.role)) {
		const err = new Error(`missing LLM config: unknown role "${opts.role}". Run \`baka init\` to configure.`)
		;(err as Error & { code?: string }).code = "BAKA_CONFIG_MISSING"
		throw err
	}

	const roleBlock = readRoleConfig(opts.role)
	if (!roleBlock) {
		const err = new Error(`missing LLM config: ${opts.role} role not configured. Run \`baka init\` to configure.`)
		;(err as Error & { code?: string }).code = "BAKA_CONFIG_MISSING"
		throw err
	}

	const overrides = opts.overrides ?? {}
	const baseUrl = overrides.baseUrl ?? roleBlock.baseUrl ?? ""
	const model = overrides.model ?? roleBlock.model ?? ""
	const apiKey = overrides.apiKey ?? roleBlock.apiKey ?? ""
	const temperature = overrides.temperature ?? roleBlock.temperature ?? 0.0
	const maxTokens = overrides.maxTokens ?? roleBlock.maxTokens ?? 8192
	const timeoutMs = overrides.timeoutMs ?? roleBlock.timeoutMs ?? 120_000
	const seed = overrides.seed ?? roleBlock.seed

	// Required fields fail fast naming the role and every missing field
	// (architecture decision 13). No silent defaults: a hand-edited block
	// missing apiKey is a config error, not an empty credential.
	const missing: string[] = []
	if (!baseUrl) missing.push("baseUrl")
	if (!model) missing.push("model")
	if (!apiKey) missing.push("apiKey")
	if (missing.length > 0) {
		const err = new Error(
			`missing LLM config: ${opts.role} role is missing ${missing.join(", ")}. Run \`baka role ${opts.role}\` to set the field.`,
		)
		;(err as Error & { code?: string }).code = "BAKA_CONFIG_MISSING"
		throw err
	}

	return {
		baseUrl,
		apiKey,
		model,
		temperature,
		maxTokens,
		timeoutMs,
		...(seed !== undefined ? { seed } : {}),
		providerOptions: { role: opts.role },
	}
}

/** The variables a host sets to choose a model for the processes it spawns, with no config file. */
export const LLM_ENV = {
	BASE_URL: "BAKA_LLM_BASE_URL",
	MODEL: "BAKA_LLM_MODEL",
	API_KEY: "BAKA_LLM_API_KEY",
} as const

/** The model named by `BAKA_LLM_*` in `env`, if any of them is set. */
export function llmCallFromEnv(env: NodeJS.ProcessEnv): LlmCall | undefined {
	const call: LlmCall = {
		...(env[LLM_ENV.BASE_URL] ? { baseUrl: env[LLM_ENV.BASE_URL] } : {}),
		...(env[LLM_ENV.MODEL] ? { model: env[LLM_ENV.MODEL] } : {}),
		...(env[LLM_ENV.API_KEY] ? { apiKey: env[LLM_ENV.API_KEY] } : {}),
	}
	return Object.keys(call).length > 0 ? call : undefined
}

/** `BAKA_ISOLATED=1` (or `true`): the host asks for a call that reads nothing from the user directory. */
export function isolatedFromEnv(env: NodeJS.ProcessEnv): boolean {
	return env.BAKA_ISOLATED === "1" || env.BAKA_ISOLATED === "true"
}

/** A per-call model that cannot be used as asked (an `apiKeyEnv` that names nothing, a half-specified model). */
export class LlmCallError extends Error {
	constructor(message: string) {
		super(message)
		this.name = "LlmCallError"
	}
}

/**
 * The worker model for one call, or null when there is none.
 *
 * The call's own `llm` wins field by field. A call that names a base URL and a
 * model is complete on its own (the key may be absent: local servers need none).
 * Otherwise, unless `isolated`, the missing fields come from the user's stored
 * worker role; when that is absent too there is no model (null), which is not
 * an error: a run then reports its open slots. `isolated` never reads the user
 * directory, so a host controls everything a call does by what it passes.
 */
export async function resolveCallLLM(opts: {
	call?: LlmCall
	cwd: string
	isolated?: boolean
	env?: NodeJS.ProcessEnv
}): Promise<ResolvedLLMConfig | null> {
	const call = opts.call ?? {}
	let apiKey = call.apiKey
	if (call.apiKeyEnv !== undefined) {
		const fromEnv = (opts.env ?? process.env)[call.apiKeyEnv]
		if (!fromEnv) throw new LlmCallError(`llm.apiKeyEnv names ${call.apiKeyEnv}, which is not set in the environment`)
		apiKey = fromEnv
	}
	const overrides: RoleConfigOverrides = {
		...(call.baseUrl ? { baseUrl: call.baseUrl } : {}),
		...(call.model ? { model: call.model } : {}),
		...(apiKey ? { apiKey } : {}),
		...(call.temperature !== undefined ? { temperature: call.temperature } : {}),
		...(call.maxTokens !== undefined ? { maxTokens: call.maxTokens } : {}),
		...(call.timeoutMs !== undefined ? { timeoutMs: call.timeoutMs } : {}),
		...(call.seed !== undefined ? { seed: call.seed } : {}),
	}
	if (overrides.baseUrl && overrides.model) {
		return {
			baseUrl: overrides.baseUrl,
			model: overrides.model,
			apiKey: overrides.apiKey ?? "none",
			temperature: overrides.temperature ?? 0,
			maxTokens: overrides.maxTokens ?? 8192,
			timeoutMs: overrides.timeoutMs ?? 120_000,
			...(overrides.seed !== undefined ? { seed: overrides.seed } : {}),
			providerOptions: { role: "worker" },
		}
	}
	if (opts.isolated) {
		if (overrides.baseUrl || overrides.model) {
			throw new LlmCallError(
				"llm needs both baseUrl and model when isolated: there is no stored config to fill the rest",
			)
		}
		return null
	}
	try {
		const config = await loadLLMConfig({ role: "worker", cwd: opts.cwd, overrides })
		validateLLMConfig(config)
		return config
	} catch (err) {
		if ((err as Error & { code?: string }).code === "BAKA_CONFIG_MISSING") return null
		throw err
	}
}

export function validateLLMConfig(config: ResolvedLLMConfig): void {
	const missing: string[] = []
	if (!config.baseUrl) missing.push("baseUrl")
	if (!config.model) missing.push("model")
	if (!config.apiKey) missing.push("apiKey")
	if (missing.length > 0) {
		const err = new Error(`missing LLM config: ${missing.join(", ")}. Run \`baka init\` to configure.`)
		;(err as Error & { code?: string }).code = "BAKA_CONFIG_MISSING"
		throw err
	}
}

// ---------------------------------------------------------------------------
// Provider factory
// ---------------------------------------------------------------------------

import { OpenAICompatibleProvider } from "./providers/openai-compatible.js"

export { OpenAICompatibleProvider }

export function createLLMProvider(config: ResolvedLLMConfig): LLMProvider {
	// The wire format is what matters, and right now we only ship the
	// OpenAI-compatible adapter (llama.cpp, Ollama, vLLM, LM Studio, OpenAI,
	// etc. all speak the same /v1/chat shape). If we ever ship a non-OpenAI
	// adapter (Anthropic, Gemini), the dispatch lives here.
	return new OpenAICompatibleProvider(config)
}

// ---------------------------------------------------------------------------
// Config store re-exports (so consumers don't need to dig into ./config/store)
// ---------------------------------------------------------------------------

export type { RoleConfig, RoleName } from "./config/store.js"
export {
	isRoleName,
	listRoles,
	readRoleConfig,
	SUPPORTED_ROLES,
	userConfigPath,
	writeRoleConfig,
} from "./config/store.js"

// ---------------------------------------------------------------------------
// Orchestrator step (factory — provider is injected, never globally resolved)
// ---------------------------------------------------------------------------

const PLANNING_OUTPUT_SCHEMA: z.ZodType<ResolvedPlan> = z.object({
	resolvedSteps: z.array(
		z.object({
			id: z.string(),
			pack: z.string(),
			recipe: z.string(),
			params: z.record(z.string(), z.any()),
		}),
	),
})

/**
 * Builds the Orchestrator WorkflowStep. The provider is injected; no global
 * state is read. The same factory can be called multiple times with different
 * providers (useful for tests and for switching between named providers).
 */
export function createOrchestratePlanningStep(
	provider: LLMProvider,
): WorkflowStep<PlanningInput, PlanningOutput, null> {
	return {
		name: "orchestrate-planning-step",
		role: AgentRole.ORCHESTRATOR,

		execute: async (input, state): Promise<StepResponse<PlanningOutput, null>> => {
			try {
				const modelFromState = typeof state.artifacts?.model === "string" ? (state.artifacts.model as string) : ""
				// A large catalog is narrowed to the packs the intent needs before the planner reads it (see narrowCatalog).
				const planningPacks = await narrowCatalog(provider, modelFromState, input.intent, input.availablePacks)
				const messages: LLMMessage[] = [
					{
						role: "system",
						content:
							"You are the baka Orchestrator. You decompose a user intent into a sequence of steps. " +
							"You may only use packs and recipes that appear in the provided pack catalog. " +
							"Copy values from the intent exactly as written, including punctuation. " +
							"Give a param only when the intent states its value or the recipe requires it; leave every other param out; where a default is listed it is applied for you. Never make up a value the intent does not give, such as a description. " +
							(hasSharedRecipeIds(input.availablePacks)
								? "The same recipe id can exist in several packs and the pack decides what it makes: choose the pack whose description fits the intent. "
								: "") +
							"Plan exactly what the intent asks for and nothing more: add a step only for something the intent names or clearly requires, " +
							"and never add steps for good practice the intent did not ask for. One recipe already covers its own files, so do not add a second recipe for them. " +
							"Each step is {id, pack, recipe, params} where params is a flat object whose keys are the exact param names declared in the catalog. " +
							"Param values are JSON primitives (string, number, boolean) or arrays of strings. " +
							'Do not wrap values in extra objects (e.g. {"name": {"value": "x"}} is wrong; {"name": "x"} is right). ' +
							"Respond with a single JSON object matching the schema; do not include any prose, markdown fences, or commentary.",
					},
					{
						role: "user",
						content: buildPlanningPrompt(input.intent, planningPacks),
					},
				]

				const request: LLMRequest = {
					model: modelFromState,
					messages,
					responseSchema: PLANNING_OUTPUT_SCHEMA,
					temperature: 0.0,
					providerOptions: NO_THINKING,
				}

				let response = await provider.chat<ResolvedPlan>(request)
				let normalized = normalizePlan(response.content)
				// A plan that names a pack, recipe or param the catalog does not have is sent back with what is wrong,
				// before anything runs; a small model that copied a type ("string") in place of a param name fixes it
				// from that one line. A plan still wrong after two tries goes on as it is and is refused where it runs.
				for (let tries = 0; tries < MAX_PLAN_REPAIRS; tries++) {
					const problems = planProblems(normalized, input.availablePacks)
					if (problems.length === 0) break
					messages.push(
						{ role: "assistant", content: JSON.stringify(response.content) },
						{
							role: "user",
							content:
								`That plan has problems:\n${problems.map((p) => `- ${p}`).join("\n")}\n` +
								"Respond with the corrected full plan as a single JSON object. Param keys are the declared param names.",
						},
					)
					try {
						response = await provider.chat<ResolvedPlan>({ ...request, messages: [...messages] })
					} catch {
						break // the first plan stands; a failed repair must not lose it
					}
					normalized = normalizePlan(response.content)
				}
				normalized = await choosePacksForSharedRecipes(
					provider,
					modelFromState,
					input.intent,
					normalized,
					input.availablePacks,
				)
				return {
					success: true,
					output: normalized,
					compensationData: null,
				}
			} catch (err) {
				const message = err instanceof Error ? err.message : "Orchestrator execution failure."
				return {
					success: false,
					output: { resolvedSteps: [] },
					compensationData: null,
					error: message,
				}
			}
		},

		compensate: async (_data, _state): Promise<void> => {
			// The Orchestrator is read-only: it does not mutate the file tree, so
			// there is nothing to compensate. A real WorkflowEngine will still
			// call this on rollback, but the body is a no-op by design.
		},
	}
}

/**
 * The size, in characters of the pack catalog as the planner reads it, above which the catalog is narrowed first.
 * The real baka-modules catalog (13 packs, 29 recipes) is about 8.8k tokens; a catalog under this size is read whole.
 */
export const NARROW_CATALOG_ABOVE_CHARS = 12_000

/** What the planner would read for these packs; the size that decides whether the catalog is narrowed. */
export function catalogPromptSize(packs: PackManifest[]): number {
	return buildPlanningPrompt("", packs).length
}

/**
 * A large catalog is the reason a small model plans slowly (an 8.8k-token prompt took 12 to 105 s a task on a local
 * model). Above NARROW_CATALOG_ABOVE_CHARS the model is first shown one short line per pack (name, description, recipe ids)
 * and names the packs the intent needs; the planner then reads the full recipes of those packs, and of the packs they
 * depend on, only. An empty answer, an unknown name or a failed call leaves the whole catalog, so narrowing can only
 * shrink the prompt, never lose the plan. A plan step may still name a pack that was left out: the catalog it is checked
 * against, and the shared-recipe question, stay the whole one.
 */
async function narrowCatalog(
	provider: LLMProvider,
	model: string,
	intent: string,
	packs: PackManifest[],
): Promise<PackManifest[]> {
	const [first, ...rest] = packs.map((m) => m.name)
	if (first === undefined || catalogPromptSize(packs) <= NARROW_CATALOG_ABOVE_CHARS) return packs
	const lines = packs
		.map(
			(m) =>
				`- ${m.name}: ${m.description || "(no description)"} Recipes: ${m.recipes.map((r) => r.id).join(", ") || "(none)"}`,
		)
		.join("\n")
	let chosen: string[] = []
	try {
		const answer = await provider.chat<{ packs: string[] }>({
			model,
			temperature: 0.0,
			providerOptions: NO_THINKING,
			responseSchema: z.object({ packs: z.array(z.enum([first, ...rest])) }),
			messages: [
				{
					role: "system",
					content:
						"You are the baka Orchestrator. Pick the packs a plan for the intent will use. Name every pack the intent needs, and no others; " +
						"a recipe id such as scaffold can exist in several packs, so choose by what the pack makes. Respond with a single JSON object; no prose.",
				},
				{
					role: "user",
					content: `Intent: ${intent}\n\nPacks:\n${lines}\n\nRespond with {"packs": ["<pack name>", ...]}`,
				},
			],
		})
		chosen = Array.isArray(answer.content.packs) ? answer.content.packs : []
	} catch {
		return packs // the whole catalog stands; a failed question must not lose the plan
	}
	const wanted = new Set(chosen)
	for (const m of packs) if (wanted.has(m.name)) for (const dep of m.dependencies) wanted.add(dep)
	const narrowed = packs.filter((m) => wanted.has(m.name))
	return narrowed.length > 0 ? narrowed : packs
}

/**
 * Planning answers are short JSON choices, so the model is not left to think first: with thinking on, a 12B model took
 * about two minutes a task on the real catalog; with it off, about 25 s, with the same trees. Slot filling already does this.
 */
const NO_THINKING = { chat_template_kwargs: { enable_thinking: false } } as const

/** How many times a plan with an unknown pack, recipe or param is sent back to the model. */
const MAX_PLAN_REPAIRS = 2

/** What is wrong with a plan against the catalog, one line per step; empty when every step fits. */
function planProblems(plan: ResolvedPlan, packs: readonly PackManifest[]): string[] {
	const problems: string[] = []
	for (const step of plan.resolvedSteps) {
		const pack = packs.find((m) => m.name === step.pack)
		if (!pack) {
			problems.push(
				`step ${step.id}: pack "${step.pack}" is not in the catalog; the packs are ${packs.map((m) => m.name).join(", ")}`,
			)
			continue
		}
		const recipe = pack.recipes.find((r) => r.id === step.recipe)
		if (!recipe) {
			problems.push(
				`step ${step.id}: pack ${pack.name} has no recipe "${step.recipe}"; its recipes are ${pack.recipes.map((r) => r.id).join(", ")}`,
			)
			continue
		}
		const checked = checkRecipeParams(recipe.params, step.params as Record<string, unknown>)
		if (!checked.ok) {
			const declared = recipe.params.map((p) => p.name).join(", ") || "(none)"
			problems.push(
				`step ${step.id} (${pack.name}/${recipe.id}): ${checked.message}; the declared params are ${declared}`,
			)
		}
	}
	return problems
}

/** The packs that declare a recipe id; more than one means the id alone does not say what is made. */
export function packsSharingRecipe(recipeId: string, packs: readonly PackManifest[]): PackManifest[] {
	const holders = packs.filter((m) => m.recipes.some((r) => r.id === recipeId))
	return holders.length > 1 ? holders : []
}

function hasSharedRecipeIds(packs: readonly PackManifest[]): boolean {
	const seen = new Set<string>()
	for (const m of packs) {
		for (const r of m.recipes) {
			if (seen.has(r.id)) return true
			seen.add(r.id)
		}
	}
	return false
}

/**
 * A step whose recipe id several packs declare (nine packs have a `scaffold`) is the one place a small model reads a
 * large catalog and picks the wrong pack without anything noticing. Each such step is asked once, on its own: the
 * intent and only the packs that share the recipe, with what each says. The answer can only be one of those packs, and it
 * is taken only when that pack's recipe accepts the params the step already has. A failed question leaves the plan as it is.
 */
async function choosePacksForSharedRecipes(
	provider: LLMProvider,
	model: string,
	intent: string,
	plan: ResolvedPlan,
	packs: readonly PackManifest[],
): Promise<ResolvedPlan> {
	const steps = []
	for (const step of plan.resolvedSteps) {
		const holders = packsSharingRecipe(step.recipe, packs)
		const names = holders.map((m) => m.name)
		const [first, ...rest] = names
		if (first === undefined || !names.includes(step.pack)) {
			steps.push(step)
			continue
		}
		const candidates = holders
			.map((m) => {
				const recipe = m.recipes.find((r) => r.id === step.recipe)
				const params = recipe?.params.map((p) => `${p.name}${p.required ? " (required)" : ""}`).join(", ") || "(none)"
				return `pack: ${m.name}\n  description: ${m.description || "(no description)"}\n  recipe description: ${recipe?.description ?? ""}\n  params: ${params}`
			})
			.join("\n\n")
		const request: LLMRequest = {
			model,
			temperature: 0.0,
			providerOptions: NO_THINKING,
			responseSchema: z.object({ pack: z.enum([first, ...rest]) }),
			messages: [
				{
					role: "system",
					content:
						"You are the baka Orchestrator. Several packs have a recipe with the same id, and each makes something different. " +
						"Choose the one pack whose recipe makes what the intent asks for. Respond with a single JSON object; no prose.",
				},
				{
					role: "user",
					content:
						`Intent: ${intent}\n\nThe plan runs the recipe "${step.recipe}" in step ${step.id}; it is now set to the pack ${step.pack}. ` +
						`These ${holders.length} packs have that recipe:\n\n${candidates}\n\n` +
						`Respond with {"pack": "<one of: ${names.join(", ")}>"}`,
				},
			],
		}
		let answered: string | null = null
		try {
			answered = (await provider.chat<{ pack: string }>(request)).content.pack
		} catch {
			// The first plan stands; a failed question must not lose it.
		}
		const pack = holders.find((m) => m.name === answered)
		const recipe = pack?.recipes.find((r) => r.id === step.recipe)
		const fits = recipe !== undefined && checkRecipeParams(recipe.params, step.params as Record<string, unknown>).ok
		steps.push({ ...step, pack: pack && fits ? pack.name : step.pack })
	}
	return { resolvedSteps: steps }
}

function buildPlanningPrompt(intent: string, packs: PackManifest[]): string {
	const catalog = packs
		.map((m) => {
			const recipes = m.recipes
				.map((a) => {
					const paramList = a.params
						.map((p) => {
							const req = p.required
								? " (required)"
								: p.default !== undefined
									? ` (optional, default ${JSON.stringify(p.default)})`
									: " (optional)"
							const enumHint = p.enumValues ? ` one of [${p.enumValues.join(", ")}]` : ""
							return `        - ${p.name}: ${p.type}${enumHint}${req} -- ${p.description}`
						})
						.join("\n")
					const paramsBlock = a.params.length > 0 ? `\n      params:\n${paramList}` : "\n      params: (none)"
					return (
						`    - recipe: ${a.id}` +
						`\n      description: ${a.description}` +
						(a.requiresReasoning ? "\n      requiresReasoning: true" : "") +
						(a.compensatesWith ? `\n      compensatesWith: ${a.compensatesWith}` : "") +
						paramsBlock
					)
				})
				.join("\n")
			return `  pack: ${m.name}\n    version: ${m.version}\n    description: ${m.description || "(no description)"}\n    recipes:\n${recipes}`
		})
		.join("\n\n")

	const prefs = loadPackPreferences(packs)
	return `Intent: ${intent}\n\nPack catalog (use only these packs and recipes):\n\n${catalog || "  (empty - no packs are installed)"}\n\n${prefs}`
}

/**
 * Loads PREFERENCES.md for any pack in the catalog that has one, and
 * returns a section to append to the planning prompt. This is what makes
 * the user's design choices sticky across all agent sessions.
 */
function loadPackPreferences(packs: PackManifest[]): string {
	const lines: string[] = []
	for (const m of packs) {
		// Try the cwd first (caller is responsible for setting it), then the
		// user marketplace. We can't always know the project root from here
		// (the orchestrator step is provider-agnostic), so we look in the
		// current working directory and the baka user dir.
		const candidates = [
			join(process.cwd(), "packs", m.name, "PREFERENCES.md"),
			join(process.cwd(), BAKA_PROJECT_PATHS.ROOT, "packs", m.name, "PREFERENCES.md"),
			join(bakaHomeDir(), "packs", m.name, "PREFERENCES.md"),
		]
		for (const path of candidates) {
			if (existsSync(path)) {
				const body = readFileSync(path, "utf-8")
				lines.push(`### Pack-specific preferences for \`${m.name}\` (from ${path})`)
				lines.push("")
				lines.push(body.trim())
				lines.push("")
				lines.push(
					`When you plan a recipe from pack \`${m.name}\`, you MUST honor these preferences: ` +
						`use the conventions, respect the anti-patterns, and follow the examples. ` +
						`If a plan you produce would violate them, choose a different recipe or param.`,
				)
				lines.push("")
				break
			}
		}
	}
	if (lines.length === 0) return ""
	return `## Pack-specific preferences\n\n${lines.join("\n")}`
}

/**
 * Normalizes a plan returned by a small model that may have wrapped param
 * values in extra objects (e.g. `{"name": {"value": "x"}}` instead of
 * `{"name": "x"}`). We unwrap any object that has a single primitive-valued
 * key, which is the most common form gemma-style models emit when they
 * misread the JSON schema as a key-value pair.
 */
function normalizePlan(plan: ResolvedPlan): ResolvedPlan {
	return {
		resolvedSteps: plan.resolvedSteps.map((step) => ({
			id: step.id,
			// A pack is named without its version; a model that copied "web v0.1.0" from the catalog means "web".
			pack: step.pack.replace(/ v\d\S*$/, ""),
			recipe: step.recipe,
			params: normalizeParams(step.params as Record<string, unknown>),
		})),
	}
}

function normalizeParams(params: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {}
	for (const [k, v] of Object.entries(params ?? {})) {
		if (v !== null && typeof v === "object" && !Array.isArray(v)) {
			const entries = Object.entries(v as Record<string, unknown>)
			// Unwrap {"value": <primitive>} or any single-key wrapper.
			if (entries.length === 1) {
				const [, inner] = entries[0] as [string, unknown]
				if (inner === null || typeof inner !== "object") {
					out[k] = inner
					continue
				}
			}
			// Otherwise recurse.
			out[k] = normalizeParams(v as Record<string, unknown>)
		} else {
			out[k] = v
		}
	}
	return out
}

// ---------------------------------------------------------------------------
// Engine state factory (used by callers to bootstrap OrchestrationState)
// ---------------------------------------------------------------------------

export function createInitialOrchestrationState(intent: string, targetDirectory: string): OrchestrationState {
	return {
		userIntent: intent,
		targetDirectory,
		status: "PLANNING",
		executionPlan: { steps: [], currentStepIndex: 0 },
		logs: [],
		artifacts: {},
	}
}

// Re-export the exit code enum for callers that want to use it
export { BAKA_EXIT_CODE }
