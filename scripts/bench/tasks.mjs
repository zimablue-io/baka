// The bench's tasks. Each one is an intent a person would type, the plan a
// correct planner must make from the catalog, and what the finished project
// must contain. Values are spelled out in the intent so a plan is right or
// wrong; no task asks the model to choose a name or a colour.

/** The slots each recipe declares, so the gold tree can fill them with a fixed marker. */
export const SLOTS = {
	"bench-web/add-hero": ["headline", "blurb"],
	"bench-web/add-page": ["body"],
}

const THEME = { accent: "#38d9a9", background: "#102a43", ink: "#f0f4f8", font: "Inter" }
const THEME_WORDS =
	"accent #38d9a9, background #102a43, text #f0f4f8, font family exactly Inter, with no fallback fonts"
const themeChecks = [{ file: /^src\/styles\.css$/, includes: ["#38d9a9", "#102a43", "#f0f4f8", "Inter"] }]

export const TASKS = [
	{
		id: "license",
		intent: "Add an MIT license for Acme Ltd for the year 2026.",
		gold: [{ pack: "starter", recipe: "add-mit-license", params: { holder: "Acme Ltd", year: "2026" } }],
		checks: [{ file: /^LICENSE(\.md|\.txt)?$/i, includes: ["MIT License", "Acme Ltd", "2026"] }],
	},
	{
		id: "readme",
		intent: "Write a README for the project orbit. Its description is: A small job queue for Node.",
		gold: [
			{ pack: "starter", recipe: "add-readme", params: { name: "orbit", description: "A small job queue for Node." } },
		],
		checks: [{ file: /^README\.md$/i, includes: ["orbit", "A small job queue for Node."] }],
	},
	{
		id: "ignore-and-editorconfig",
		intent: "Add a .gitignore and an .editorconfig.",
		gold: [
			{ pack: "starter", recipe: "add-gitignore", params: {} },
			{ pack: "starter", recipe: "add-editorconfig", params: {} },
		],
		checks: [
			{ file: /^\.gitignore$/, includes: ["node_modules"] },
			{ file: /^\.editorconfig$/, includes: ["root = true"] },
		],
	},
	{
		id: "node-ci",
		intent: "Set up GitHub Actions CI for Node 22 using pnpm.",
		gold: [{ pack: "starter", recipe: "add-node-ci", params: { nodeVersion: "22", pnpm: true } }],
		checks: [{ file: /^\.github\/workflows\/[^/]+\.ya?ml$/, includes: ["22", "pnpm"] }],
	},
	{
		id: "security-policy",
		intent: "Add a security policy. Reports go to security@acme.test.",
		gold: [{ pack: "starter", recipe: "add-security-policy", params: { contact: "security@acme.test" } }],
		checks: [{ file: /^SECURITY\.md$/i, includes: ["security@acme.test"] }],
	},
	{
		id: "ts-lib",
		intent: "Create a TypeScript library called tiny-parse. Its description is: A tiny parser.",
		gold: [{ pack: "starter", recipe: "ts-lib", params: { name: "tiny-parse", description: "A tiny parser." } }],
		checks: [{ file: /^package\.json$/, includes: ['"tiny-parse"', "A tiny parser."] }],
	},
	{
		id: "about-page",
		intent: "Add an About page. The slug is about and the page title is About us.",
		gold: [{ pack: "bench-web", recipe: "add-page", params: { slug: "about", title: "About us" } }],
		checks: [
			{ file: /^about\.html$/, includes: ["About us", "/src/about.ts"] },
			{ file: /^src\/about\.ts$/, includes: ["About us"] },
		],
	},
	{
		id: "theme",
		intent: `Set the theme: ${THEME_WORDS}.`,
		gold: [{ pack: "bench-web", recipe: "set-theme", params: THEME }],
		checks: themeChecks,
	},
	{
		id: "hero-theme-page",
		intent: `For the app salt-dock add a hero, set the theme (${THEME_WORDS}) and add an About page titled About us at the slug about.`,
		gold: [
			{ pack: "bench-web", recipe: "add-hero", params: { name: "salt-dock" } },
			{ pack: "bench-web", recipe: "set-theme", params: THEME },
			{ pack: "bench-web", recipe: "add-page", params: { slug: "about", title: "About us" } },
		],
		checks: [{ file: /./, includes: ["salt-dock"] }, ...themeChecks, { file: /^about\.html$/, includes: ["About us"] }],
	},
]

/** The catalog every arm sees, relative to the repo root. */
export const CATALOG_DIRS = ["scripts/bench/catalog", "packs"]

/**
 * What the free arm is told about the project, so path guessing is not what it is graded on.
 * Everything else is the model's own choice, which is the point of the arm.
 */
export const FREE_CONTEXT =
	"The project is a Vite + TypeScript app or library. HTML entry pages sit in the project root and their modules in src/; " +
	"styles are src/styles.css; README.md, LICENSE, CONTRIBUTING.md, SECURITY.md and .gitignore sit in the root; CI is .github/workflows/ci.yml."
