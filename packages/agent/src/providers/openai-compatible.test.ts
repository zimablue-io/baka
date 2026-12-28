import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { OpenAICompatibleProvider } from "./openai-compatible"

const originalFetch = globalThis.fetch
afterEach(() => {
	globalThis.fetch = originalFetch
	vi.restoreAllMocks()
})

function mockFetchOnce(body: unknown, init?: { status?: number; statusText?: string }): ReturnType<typeof vi.fn> {
	const fn = vi.fn().mockResolvedValue({
		ok: (init?.status ?? 200) < 400,
		status: init?.status ?? 200,
		statusText: init?.statusText ?? "OK",
		json: async () => body,
		text: async () => JSON.stringify(body),
	} as unknown as Response)
	globalThis.fetch = fn as unknown as typeof fetch
	return fn
}

const baseConfig = {
	baseUrl: "http://localhost:8080",
	apiKey: "sk-test",
	model: "test-model",
	temperature: 0,
	maxTokens: 1024,
	timeoutMs: 5000,
	providerOptions: {},
}

describe("OpenAICompatibleProvider", () => {
	it("throws if baseUrl is missing", () => {
		const p = new OpenAICompatibleProvider({ ...baseConfig, baseUrl: "" })
		expect(() => p.validateConfig()).toThrow(/baseUrl/)
	})

	it("throws if model is missing", () => {
		const p = new OpenAICompatibleProvider({ ...baseConfig, model: "" })
		expect(() => p.validateConfig()).toThrow(/model/)
	})

	it("posts to /chat/completions and parses the response", async () => {
		const fetch = mockFetchOnce({
			choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
			usage: { prompt_tokens: 10, completion_tokens: 5 },
		})
		const p = new OpenAICompatibleProvider(baseConfig)
		const schema = z.object({ ok: z.boolean() })
		const result = await p.chat<{ ok: boolean }>({
			model: "",
			messages: [{ role: "user", content: "hi" }],
			responseSchema: schema,
		})
		expect(result.content).toEqual({ ok: true })
		expect(result.usage.promptTokens).toBe(10)
		expect(fetch).toHaveBeenCalledOnce()
		const [url, init] = fetch.mock.calls[0] as [string, RequestInit]
		expect(url).toBe("http://localhost:8080/chat/completions")
		const body = JSON.parse(init.body as string) as Record<string, unknown>
		expect(body.model).toBe("test-model")
		expect(body.stream).toBe(false)
		expect(body.response_format).toBeDefined()
	})

	it("sends the configured seed in the request body", async () => {
		const fetch = mockFetchOnce({
			choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
			usage: { prompt_tokens: 10, completion_tokens: 5 },
		})
		const p = new OpenAICompatibleProvider({ ...baseConfig, seed: 42 })
		const result = await p.chat<{ ok: boolean }>({
			model: "",
			messages: [{ role: "user", content: "hi" }],
			responseSchema: z.object({ ok: z.boolean() }),
		})
		expect(result.content).toEqual({ ok: true })
		const [, init] = fetch.mock.calls[0] as [string, RequestInit]
		const body = JSON.parse(init.body as string) as Record<string, unknown>
		expect(body.seed).toBe(42)
	})

	it("omits seed from the request body when not configured", async () => {
		const fetch = mockFetchOnce({
			choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
			usage: { prompt_tokens: 10, completion_tokens: 5 },
		})
		const p = new OpenAICompatibleProvider(baseConfig)
		await p.chat<{ ok: boolean }>({
			model: "",
			messages: [{ role: "user", content: "hi" }],
			responseSchema: z.object({ ok: z.boolean() }),
		})
		const [, init] = fetch.mock.calls[0] as [string, RequestInit]
		const body = JSON.parse(init.body as string) as Record<string, unknown>
		expect("seed" in body).toBe(false)
	})

	it("repairs malformed JSON via a follow-up call", async () => {
		const fetch = vi
			.fn()
			.mockResolvedValueOnce({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "not valid json" } }],
					usage: { prompt_tokens: 1, completion_tokens: 1 },
				}),
				text: async () => "",
			} as unknown as Response)
			.mockResolvedValueOnce({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
					usage: { prompt_tokens: 1, completion_tokens: 1 },
				}),
				text: async () => "",
			} as unknown as Response)
		globalThis.fetch = fetch as unknown as typeof fetch

		const p = new OpenAICompatibleProvider(baseConfig)
		const schema = z.object({ ok: z.boolean() })
		const result = await p.chat<{ ok: boolean }>({
			model: "",
			messages: [{ role: "user", content: "hi" }],
			responseSchema: schema,
		})
		expect(result.content).toEqual({ ok: true })
		expect(fetch).toHaveBeenCalledTimes(2)
	})

	it("forwards chat_template_kwargs and string maxLength into the JSON schema", async () => {
		const fetch = mockFetchOnce({
			choices: [{ message: { content: JSON.stringify({ value: "ok" }) } }],
			usage: { prompt_tokens: 1, completion_tokens: 1 },
		})
		const p = new OpenAICompatibleProvider(baseConfig)
		await p.chat({
			model: "",
			messages: [{ role: "user", content: "hi" }],
			responseSchema: z.object({ value: z.string().min(1).max(40) }),
			providerOptions: { chat_template_kwargs: { enable_thinking: false } },
		})
		const [, init] = fetch.mock.calls[0] as [string, RequestInit]
		const body = JSON.parse(init.body as string) as {
			chat_template_kwargs?: { enable_thinking?: boolean }
			response_format?: { json_schema?: { schema?: { properties?: { value?: { maxLength?: number } } } } }
		}
		expect(body.chat_template_kwargs).toEqual({ enable_thinking: false })
		// One character of room over the cap of 40, so a reply the server cut is recognisable.
		expect(body.response_format?.json_schema?.schema?.properties?.value?.maxLength).toBe(41)
	})

	it("retries empty content with thinking disabled", async () => {
		const fetch = vi
			.fn()
			.mockResolvedValueOnce({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: "", reasoning_content: "thinking..." } }],
					usage: { prompt_tokens: 1, completion_tokens: 128 },
				}),
				text: async () => "",
			} as unknown as Response)
			.mockResolvedValueOnce({
				ok: true,
				status: 200,
				statusText: "OK",
				json: async () => ({
					choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
					usage: { prompt_tokens: 1, completion_tokens: 8 },
				}),
				text: async () => "",
			} as unknown as Response)
		globalThis.fetch = fetch as unknown as typeof fetch
		const p = new OpenAICompatibleProvider(baseConfig)
		const result = await p.chat<{ ok: boolean }>({
			model: "",
			messages: [{ role: "user", content: "hi" }],
			responseSchema: z.object({ ok: z.boolean() }),
		})
		expect(result.content).toEqual({ ok: true })
		expect(fetch).toHaveBeenCalledTimes(2)
		const [, retryInit] = fetch.mock.calls[1] as [string, RequestInit]
		const retryBody = JSON.parse(retryInit.body as string) as { chat_template_kwargs?: { enable_thinking?: boolean } }
		expect(retryBody.chat_template_kwargs).toEqual({ enable_thinking: false })
	})

	it("throws on 5xx upstream errors", async () => {
		mockFetchOnce({ error: "boom" }, { status: 500, statusText: "Internal Server Error" })
		const p = new OpenAICompatibleProvider(baseConfig)
		await expect(
			p.chat({
				model: "",
				messages: [{ role: "user", content: "hi" }],
				responseSchema: z.object({ ok: z.boolean() }),
			}),
		).rejects.toThrow(/500/)
	})
})

// A strict OpenAI-compatible stand-in: it refuses any field the OpenAI chat schema does not have, like a hosted endpoint.
const OPENAI_FIELDS = new Set(["model", "messages", "temperature", "max_tokens", "stream", "seed", "response_format"])

async function strictEndpoint(): Promise<{ server: Server; url: string; bodies: Array<Record<string, unknown>> }> {
	const bodies: Array<Record<string, unknown>> = []
	const server = createServer((req, res) => {
		let raw = ""
		req.on("data", (c) => {
			raw += c
		})
		req.on("end", () => {
			const body = JSON.parse(raw) as Record<string, unknown>
			bodies.push(body)
			const unknown = Object.keys(body).filter((k) => !OPENAI_FIELDS.has(k))
			res.setHeader("Content-Type", "application/json")
			if (unknown.length > 0) {
				res.statusCode = 400
				res.end(JSON.stringify({ error: { message: `Unrecognized request argument supplied: ${unknown.join(", ")}` } }))
				return
			}
			res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ok: true }) } }], usage: {} }))
		})
	})
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
	return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, bodies }
}

describe("OpenAICompatibleProvider against a strict endpoint", () => {
	const ask = (p: OpenAICompatibleProvider) =>
		p.chat<{ ok: boolean }>({
			model: "",
			messages: [{ role: "user", content: "hi" }],
			responseSchema: z.object({ ok: z.boolean() }),
			providerOptions: { chat_template_kwargs: { enable_thinking: false } },
		})

	it("retries once without chat_template_kwargs on a 400, then stops sending it", async () => {
		const { server, url, bodies } = await strictEndpoint()
		try {
			const p = new OpenAICompatibleProvider({ ...baseConfig, baseUrl: url })
			expect((await ask(p)).content).toEqual({ ok: true })
			expect(bodies.map((b) => "chat_template_kwargs" in b)).toEqual([true, false])
			expect((await ask(p)).content).toEqual({ ok: true })
			expect(bodies.map((b) => "chat_template_kwargs" in b)).toEqual([true, false, false])
		} finally {
			server.close()
		}
	})

	it("still sends chat_template_kwargs to an endpoint that accepts it", async () => {
		const fetch = mockFetchOnce({ choices: [{ message: { content: JSON.stringify({ ok: true }) } }], usage: {} })
		await ask(new OpenAICompatibleProvider(baseConfig))
		const [, init] = fetch.mock.calls[0] as [string, RequestInit]
		expect(JSON.parse(init.body as string)).toHaveProperty("chat_template_kwargs")
		expect(fetch).toHaveBeenCalledOnce()
	})

	it("does not retry a 400 on a request that carried no chat_template_kwargs", async () => {
		const fetch = mockFetchOnce({ error: "bad" }, { status: 400, statusText: "Bad Request" })
		const p = new OpenAICompatibleProvider(baseConfig)
		await expect(
			p.chat({ model: "", messages: [{ role: "user", content: "hi" }], responseSchema: z.object({ ok: z.boolean() }) }),
		).rejects.toThrow(/400/)
		expect(fetch).toHaveBeenCalledOnce()
	})
})

/** A stand-in model server: `reply` answers each request from the body it was sent. */
async function standIn(
	reply: (body: Record<string, unknown>, call: number) => { content: string; finish_reason: string },
): Promise<{ server: Server; url: string; bodies: Array<Record<string, unknown>> }> {
	const bodies: Array<Record<string, unknown>> = []
	const server = createServer((req, res) => {
		let raw = ""
		req.on("data", (c) => {
			raw += c
		})
		req.on("end", () => {
			const body = JSON.parse(raw) as Record<string, unknown>
			bodies.push(body)
			const { content, finish_reason } = reply(body, bodies.length)
			res.setHeader("Content-Type", "application/json")
			res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason }], usage: {} }))
		})
	})
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
	return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, bodies }
}

describe("OpenAICompatibleProvider and cut-off replies", () => {
	const answer = JSON.stringify({ value: "whole" })
	const ask = (url: string, schema: z.ZodType = z.object({ value: z.string() })) =>
		new OpenAICompatibleProvider({ ...baseConfig, baseUrl: url }).chat<{ value: string }>({
			model: "",
			messages: [{ role: "user", content: "hi" }],
			responseSchema: schema,
			maxTokens: 100,
		})

	it("asks again with twice the budget when the reply ran out of max_tokens, even if it parses", async () => {
		const { server, url, bodies } = await standIn((_body, call) =>
			call === 1
				? { content: JSON.stringify({ value: "half" }), finish_reason: "length" }
				: { content: answer, finish_reason: "stop" },
		)
		try {
			expect((await ask(url)).content).toEqual({ value: "whole" })
			expect(bodies.map((b) => b.max_tokens)).toEqual([100, 200])
		} finally {
			server.close()
		}
	})

	it("fails, returning nothing, when every reply is cut off", async () => {
		const { server, url, bodies } = await standIn(() => ({ content: answer, finish_reason: "length" }))
		try {
			await expect(ask(url)).rejects.toThrow(/cut off at max_tokens=400/)
			expect(bodies.map((b) => b.max_tokens)).toEqual([100, 200, 400])
		} finally {
			server.close()
		}
	})

	it("never returns a string the server cut at the schema's maxLength", async () => {
		// What a grammar-constrained server does with a model that wants to write more than the cap.
		const { server, url, bodies } = await standIn((body) => {
			const format = body.response_format as {
				json_schema: { schema: { properties: { value: { maxLength: number } } } }
			}
			const cut = "x".repeat(200).slice(0, format.json_schema.schema.properties.value.maxLength)
			return { content: JSON.stringify({ value: cut }), finish_reason: "stop" }
		})
		try {
			await expect(ask(url, z.object({ value: z.string().max(20) }))).rejects.toThrow(
				/is 21 characters; the limit is 20/,
			)
			expect(bodies).toHaveLength(3)
		} finally {
			server.close()
		}
	})
})
