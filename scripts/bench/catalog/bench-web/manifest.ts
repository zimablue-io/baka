import type { PackManifest } from "@baka/sdk"

/**
 * The bench's own catalog: three recipes with distinct ids (a plan refuses
 * ambiguous ones), two of them with model-filled slots, one params-only.
 */
export const Manifest: PackManifest = {
	name: "bench-web",
	version: "0.1.0",
	description: "Pieces of a small Vite page: a hero, an extra page and a theme.",
	dependencies: [],
	conflictsWith: [],
	recipes: [
		{
			id: "add-hero",
			description: "Write src/hero.ts: the app name, a headline and a blurb. The headline and blurb are slots.",
			requiresReasoning: true,
			filePatterns: ["src/hero.ts"],
			validators: [],
			params: [{ name: "name", type: "string", required: true, description: "The app name, kebab-case." }],
		},
		{
			id: "add-page",
			description: "Write one extra Vite HTML entry and its TypeScript module. The body copy is a slot.",
			requiresReasoning: true,
			filePatterns: ["{{slug}}.html", "src/{{slug}}.ts"],
			validators: [],
			params: [
				{ name: "slug", type: "string", required: true, description: "URL slug, e.g. about." },
				{ name: "title", type: "string", required: true, description: "The page heading." },
			],
		},
		{
			id: "set-theme",
			description: "Write src/styles.css from colour and type params.",
			requiresReasoning: false,
			filePatterns: ["src/styles.css"],
			validators: [],
			params: [
				{ name: "accent", type: "string", required: true, description: "Hex colour for links." },
				{ name: "background", type: "string", required: true, description: "Hex colour of the page background." },
				{ name: "ink", type: "string", required: true, description: "Hex colour of the body text." },
				{ name: "font", type: "string", required: true, description: "CSS font-family stack." },
			],
		},
	],
	packValidators: [],
}
