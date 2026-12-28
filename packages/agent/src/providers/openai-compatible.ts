import {
	BAKA_EXIT_CODE,
	type LLMMessage,
	type LLMProvider,
	type LLMRequest,
	type LLMResponse,
	type ResolvedLLMConfig,
} from "@baka/protocol"
import { z } from "zod"

// ---------------------------------------------------------------------------
// OpenAI-compatible chat completions provider
//
// Covers llama.cpp's server, vLLM, ollama's /v1 endpoint, LM Studio, etc.
// The wire format is the OpenAI /v1/chat/completions schema; llama.cpp and
// its peers speak the same shape. The `response_format: json_schema` field
// is sent when the schema is an object so constrained decoding kicks in.
// ---------------------------------------------------------------------------

export class OpenAICompatibleProvider implements LLMProvider {
	readonly name = "openai-compatible"
	private readonly config: ResolvedLLMConfig
	/** Set once this endpoint answered 400/422 to a request carrying `chat_template_kwargs`: it is not sent again. */
	private rejectsTemplateKwargs = false

	constructor(config: ResolvedLLMConfig) {
		this.config = config
	}

	validateConfig(): void {
		if (!this.config.baseUrl) {
			throw makeError(
				BAKA_EXIT_CODE.UNAVAILABLE,
				"openai-compatible: baseUrl is required. Run `baka init` to configure.",
			)
		}
		if (!this.config.model) {
			throw makeError(BAKA_EXIT_CODE.UNAVAILABLE, "openai-compatible: model is required. Run `baka init` to configure.")
		}
	}

	async chat<T = unknown>(request: LLMRequest): Promise<LLMResponse<T>> {
		this.validateConfig()

		const url = joinUrl(this.config.baseUrl, "/chat/completions")
		const body: Record<string, unknown> = {
			model: request.model || this.config.model,
			messages: request.messages.map(toWireMessage),
			temperature: request.temperature ?? this.config.temperature,
			max_tokens: request.maxTokens ?? this.config.maxTokens,
			stream: false,
		}
		if (this.config.seed !== undefined) {
			body.seed = this.config.seed
		}
		const kwargs = request.providerOptions?.chat_template_kwargs
		if (kwargs && typeof kwargs === "object" && !Array.isArray(kwargs)) {
			body.chat_template_kwargs = kwargs
		}

		// Constrained decoding: only attach json_schema when the schema is an object.
		const schema = request.responseSchema
		if (schema && schema instanceof z.ZodType) {
			body.response_format = {
				type: "json_schema",
				json_schema: {
					name: "baka_response",
					strict: true,
					schema: toJsonSchema(schema),
				},
			}
		}

		const first = await this.ask(url, body, request)

		let answer = first.text
		// Parse and validate. A response that fails is sent back with what exactly was wrong, up to MAX_REPAIRS times.
		for (let repairs = 0; ; repairs++) {
			let problem: string
			try {
				const parsed: unknown = JSON.parse(answer)
				const validation = schema.safeParse(parsed)
				if (validation.success) {
					return { content: validation.data as T, usage: toUsage(first.response.usage), raw: first.response }
				}
				problem = describeSchemaFailure(validation.error, parsed)
			} catch (err) {
				if (err instanceof SyntaxError) problem = `the response is not valid JSON: ${err.message}`
				else throw err
			}
			if (repairs === MAX_REPAIRS) {
				throw makeError(
					BAKA_EXIT_CODE.UNAVAILABLE,
					`openai-compatible: response did not match schema after ${MAX_REPAIRS} repair attempts: ${problem}`,
				)
			}
			const messages = repairMessages(request, answer, problem).map(toWireMessage)
			answer = (await this.ask(url, { ...body, messages }, request)).text
		}
	}

	/**
	 * One whole answer, or an error: an empty or cut-off reply is never returned.
	 *
	 * Gemma 4 (and similar) can spend the whole budget on `reasoning_content` and leave `content` empty, so an empty
	 * reply is asked for once more with thinking off. A reply that ran out of `max_tokens` is asked for again with
	 * twice the budget, up to MAX_REGROWS times, even when what arrived happens to parse.
	 */
	private async ask(
		url: string,
		body: Record<string, unknown>,
		request: LLMRequest,
	): Promise<{ text: string; response: WireResponse }> {
		let sent = body
		let retriedEmpty = false
		let regrows = 0
		for (;;) {
			const response = await this.post(url, sent, request)
			const choice = response.choices?.[0]
			const text = choice?.message?.content
			const finish = choice?.finish_reason
			const empty = typeof text !== "string" || text.trim() === ""
			if (empty && !retriedEmpty) {
				retriedEmpty = true
				sent = {
					...sent,
					max_tokens: Math.max(Number(sent.max_tokens) || 0, 1024),
					chat_template_kwargs: { enable_thinking: false },
				}
				continue
			}
			if (finish === "length") {
				if (regrows === MAX_REGROWS) {
					throw makeError(
						BAKA_EXIT_CODE.UNAVAILABLE,
						`openai-compatible: the reply was cut off at max_tokens=${String(sent.max_tokens)}`,
					)
				}
				regrows++
				sent = { ...sent, max_tokens: (Number(sent.max_tokens) || 1024) * 2 }
				continue
			}
			if (finish === "content_filter") {
				throw makeError(BAKA_EXIT_CODE.UNAVAILABLE, "openai-compatible: the server's content filter cut the reply")
			}
			if (typeof text !== "string" || empty) {
				throw makeError(BAKA_EXIT_CODE.UNAVAILABLE, "openai-compatible: empty or non-string content in response")
			}
			return { text, response }
		}
	}

	/**
	 * `chat_template_kwargs` is a llama.cpp / vLLM extension. A strict OpenAI-compatible endpoint refuses the unknown
	 * field with a 400 (or 422). Such an endpoint gets the same request once more without it, and is not sent it again.
	 */
	private async post(url: string, body: Record<string, unknown>, request: LLMRequest): Promise<WireResponse> {
		if (!("chat_template_kwargs" in body)) return fetchWithTimeout(url, body, this.config, request)
		const { chat_template_kwargs: _kwargs, ...withoutKwargs } = body
		if (this.rejectsTemplateKwargs) return fetchWithTimeout(url, withoutKwargs, this.config, request)
		try {
			return await fetchWithTimeout(url, body, this.config, request)
		} catch (err) {
			const status = (err as { httpStatus?: number }).httpStatus
			if (status !== 400 && status !== 422) throw err
			this.rejectsTemplateKwargs = true
			return fetchWithTimeout(url, withoutKwargs, this.config, request)
		}
	}
}

/** How many times a response that fails the schema is sent back to the model with the failure spelled out. */
const MAX_REPAIRS = 2
/** How many times a reply that ran out of `max_tokens` is asked for again with twice the budget. */
const MAX_REGROWS = 2

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

interface WireResponse {
	choices?: Array<{ message?: { content?: unknown }; finish_reason?: string | null }>
	usage?: { prompt_tokens?: number; completion_tokens?: number }
}

async function fetchWithTimeout(
	url: string,
	body: Record<string, unknown>,
	config: ResolvedLLMConfig,
	request: LLMRequest,
): Promise<WireResponse> {
	const controller = new AbortController()
	const timeout = request.timeoutMs ?? config.timeoutMs ?? 120_000
	const timer = setTimeout(() => controller.abort(), timeout)

	try {
		const res = await fetch(url, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: config.apiKey ? `Bearer ${config.apiKey}` : "",
			},
			body: JSON.stringify(body),
			signal: controller.signal,
		})
		if (!res.ok) {
			const text = await res.text().catch(() => "")
			throw Object.assign(
				makeError(
					BAKA_EXIT_CODE.UNAVAILABLE,
					`openai-compatible: ${res.status} ${res.statusText} from ${url}: ${text.slice(0, 500)}`,
				),
				{ httpStatus: res.status },
			)
		}
		return (await res.json()) as WireResponse
	} catch (err) {
		if ((err as Error).name === "AbortError") {
			throw makeError(BAKA_EXIT_CODE.UNAVAILABLE, `openai-compatible: request to ${url} timed out after ${timeout}ms`)
		}
		if ((err as { httpStatus?: number }).httpStatus !== undefined) throw err
		const message = err instanceof Error ? err.message : String(err)
		throw makeError(BAKA_EXIT_CODE.UNAVAILABLE, `openai-compatible: request to ${url} failed: ${message}`)
	} finally {
		clearTimeout(timer)
	}
}

function repairMessages(request: LLMRequest, previousText: string, problem: string): LLMMessage[] {
	return [
		...request.messages,
		{ role: "assistant", content: previousText },
		{
			role: "user",
			content:
				`The previous response did not match the required JSON schema.\n${problem}\n` +
				`Respond with a single valid JSON object that satisfies the schema. No prose, no markdown fences.`,
		},
	]
}

/**
 * What a model needs to fix its answer: every failing field by path, what was found there, and what the schema
 * wants. A length that is too long is stated with the measured length, the limit and a target below the limit,
 * because "expected at most 400 characters" alone does not stop a small model from writing 550.
 */
function describeSchemaFailure(error: z.ZodError, answer: unknown): string {
	const lines = error.issues.map((issue) => {
		const where = issue.path.length > 0 ? `"${issue.path.join(".")}"` : "the response"
		const found = valueAt(answer, issue.path)
		if (issue.code === "too_big" && issue.origin === "string" && typeof found === "string") {
			const limit = Number(issue.maximum)
			const target = Math.max(1, Math.floor(limit * 0.8))
			return `- ${where} is ${found.length} characters; the limit is ${limit}. Cut at least ${found.length - target} characters, for example whole sentences that matter least, so it ends up at most ${target} characters long.`
		}
		if (issue.code === "too_big" && issue.origin === "array" && Array.isArray(found)) {
			return `- ${where} has ${found.length} items; the limit is ${Number(issue.maximum)}. Return at most ${Number(issue.maximum)} items.`
		}
		return `- ${where}: ${issue.message}`
	})
	return `Problems:\n${lines.join("\n")}`
}

function valueAt(root: unknown, path: ReadonlyArray<PropertyKey>): unknown {
	let at: unknown = root
	for (const key of path) {
		if (at === null || typeof at !== "object") return undefined
		at = (at as Record<PropertyKey, unknown>)[key]
	}
	return at
}

// ---------------------------------------------------------------------------
// Wire format translation
// ---------------------------------------------------------------------------

function toWireMessage(m: LLMMessage): { role: string; content: string; name?: string } {
	const out: { role: string; content: string; name?: string } = { role: m.role, content: m.content }
	if (m.name) out.name = m.name
	return out
}

function joinUrl(base: string, path: string): string {
	return base.replace(/\/$/, "") + path
}

function makeError(code: number, message: string): Error & { code: number; bakaExit: number } {
	const err = new Error(message) as Error & { code: number; bakaExit: number }
	err.bakaExit = code
	return err
}

// ---------------------------------------------------------------------------
// Zod -> JSON Schema (minimal). We only need objects; arrays of objects and
// enums are handled. Anything zod can describe as JSON Schema works here.
// ---------------------------------------------------------------------------

function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
	if (schema instanceof z.ZodObject) {
		const shape = schema.shape as Record<string, z.ZodType>
		const properties: Record<string, unknown> = {}
		const required: string[] = []
		for (const [k, v] of Object.entries(shape)) {
			properties[k] = toJsonSchema(v)
			if (!(v instanceof z.ZodOptional)) required.push(k)
		}
		return { type: "object", properties, required, additionalProperties: false }
	}
	if (schema instanceof z.ZodString) {
		// Zod generates a string's own constraints (`minLength`, `maxLength`, `pattern`, `format`). This used to read
		// them off `schema._def.checks`, which is Zod 3 internals that Zod 4 no longer keeps in that shape.
		const out = z.toJSONSchema(schema, { target: "draft-07", io: "input" }) as Record<string, unknown>
		delete out.$schema
		// A server that enforces the schema as a grammar (llama.cpp) closes the string at `maxLength`, so a reply that
		// was cut would pass for a finished one. With one character of room, a cut reply arrives too long, fails the
		// check here and is asked for again.
		if (typeof out.maxLength === "number") out.maxLength += 1
		return out
	}
	if (schema instanceof z.ZodNumber) return { type: "number" }
	if (schema instanceof z.ZodBoolean) return { type: "boolean" }
	if (schema instanceof z.ZodArray) return { type: "array", items: toJsonSchema(schema.element as z.ZodType) }
	if (schema instanceof z.ZodEnum) return { type: "string", enum: schema.options }
	if (schema instanceof z.ZodOptional) return toJsonSchema(schema.unwrap() as z.ZodType)
	if (schema instanceof z.ZodRecord) {
		// z.ZodRecord's valueSchema is exposed as .valueSchema in zod v3
		const valueSchema = (schema as unknown as { valueSchema?: z.ZodType }).valueSchema
		const fallback = z.any()
		return { type: "object", additionalProperties: toJsonSchema(valueSchema ?? fallback) }
	}
	if (schema instanceof z.ZodAny) return {}
	return { type: "object" }
}

function toUsage(
	wire: { prompt_tokens?: number; completion_tokens?: number } | undefined,
): import("@baka/protocol").LLMUsage {
	return {
		promptTokens: wire?.prompt_tokens ?? 0,
		completionTokens: wire?.completion_tokens ?? 0,
	}
}
