#!/usr/bin/env node
// VENDORED. Generated from zimablue-io/moralo (scripts/docs-drift.mjs with packages/documents and packages/runner/src/docs-check.ts). Never edit this file: change it in moralo and run `pnpm vendor:docs-drift <this repository>` there.
// body-sha256: b5064cd886daaf773186d5a588eeb9a630fcfde1b7516c5a4fecdf278b2a3fac


// scripts/docs-drift.mjs
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// packages/documents/src/drift-references.ts
var PLANNED_MARK = /\s*\**\(\s*(?:planned|not built yet)\s*\)\**[.,;:]?\s*$/i;
var PLANNED_ANYWHERE = /\(\s*(?:planned|not built yet)\s*\)/i;
var LINK = /\[[^\]]*\]\(([^)\s]+)\)/g;
var CODE = /`([^`\n]+)`/g;
var COMMENT = /<!--[\s\S]*?-->/g;
var IGNORE_MARK = "drift-ignore";
var PLACEHOLDER = /[<>*{}$|\s[\]()'"\\]/;
var SCHEME = /^(?:[a-z][a-z0-9+.-]*:|#|\/\/|\/|~)/i;
var FILE_ENDING = /\.(?:[cm]?[jt]sx?|json|jsonc|md|mdx|css|scss|html|sql|rs|py|go|sh|ya?ml|toml|svg|png|jpe?g|gif|webp|ico|pdf|txt|vue|lock|env|prisma|graphql|xml|csv)$/i;
var OUTPUT_FOLDERS = /* @__PURE__ */ new Set([
  "node_modules",
  "dist",
  "build",
  "target",
  "coverage",
  ".next",
  ".turbo",
  ".git",
  ".baka"
]);
var dirOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
function normalise(path) {
  const out = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.pop() === void 0) return null;
    } else out.push(part);
  }
  return out.join("/");
}
var holdable = (path) => FILE_ENDING.test(path) && !path.split("/").some((part) => OUTPUT_FOLDERS.has(part));
function linkedPath(doc, target, has) {
  const bare = target.replace(/[#?].*$/, "");
  if (bare === "" || SCHEME.test(bare) || PLACEHOLDER.test(bare) || !FILE_ENDING.test(bare)) return null;
  const own = normalise(`${dirOf(doc)}/${bare}`);
  if (bare.startsWith("./") || bare.startsWith("../")) return own;
  const root = normalise(bare);
  return own !== null && (has(own) || root === null) ? own : root;
}
function spannedPath(span, roots) {
  if (PLACEHOLDER.test(span) || span.startsWith("/") || span.startsWith("~") || !span.includes("/")) return null;
  const bare = span.replace(/(?::{1,2}[\w$.-]+|#[\w$.-]+)+$/, "").replace(/\/+$/, "");
  const normal = normalise(bare);
  return normal === null || !roots.has(normal.split("/")[0] ?? "") ? null : normal;
}
var isPlannedLine = (text) => PLANNED_ANYWHERE.test(text);
var withoutComment = (comment) => (comment.includes(IGNORE_MARK) ? IGNORE_MARK : "") + comment.replace(/[^\n]/g, "");
var fenceOf = (text) => {
  const found = /^\s*(`{3,}|~{3,})(.*)$/.exec(text);
  return found?.[1] === void 0 ? null : { marker: found[1], info: (found[2] ?? "").trim() !== "" };
};
function readableLines(content) {
  const out = [];
  let fence = null;
  content.replace(COMMENT, withoutComment).split(/\r?\n/).forEach((text, index) => {
    const marker = fenceOf(text);
    if (fence !== null) {
      if (marker !== null && !marker.info && marker.marker[0] === fence[0] && marker.marker.length >= fence.length)
        fence = null;
      return;
    }
    if (marker !== null) {
      fence = marker.marker;
      return;
    }
    if (!text.includes(IGNORE_MARK)) out.push({ text, line: index + 1 });
  });
  return out;
}
function referencesOf(doc, roots, has) {
  const found = /* @__PURE__ */ new Map();
  for (const { text, line } of readableLines(doc.content)) {
    const planned = isPlannedLine(text);
    const add = (path, named, linked) => {
      if (path !== null && !found.has(`${line}:${path}`))
        found.set(`${line}:${path}`, { path, line, text: named, planned, held: linked || holdable(path) });
    };
    for (const link of text.replace(CODE, "").matchAll(LINK))
      add(linkedPath(doc.path, link[1] ?? "", has), link[1] ?? "", true);
    for (const span of text.matchAll(CODE)) add(spannedPath(span[1] ?? "", roots), span[1] ?? "", false);
  }
  return [...found.values()];
}
var withoutPlannedMark = (text) => text.replace(PLANNED_MARK, "");
var codeSpans = (content) => [...content.matchAll(CODE)].map((span) => span[1] ?? "");

// packages/documents/src/outline.ts
var ATX = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
var FENCE = /^ {0,3}(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}(?=[^`]*$)|~{3,})/;
var SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
function plainTitle(title) {
  return title.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*~]/g, "").replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, "").replace(/\s+/g, " ").trim();
}
var slugOf = (title) => title.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-");
var closesFence = (line, fence, closing) => closing.charAt(0) === fence.charAt(0) && closing.length >= fence.length && line.trim() === closing;
var isParagraphLine = (line) => line.trim() !== "" && !/^\s*([-*+]|\d+[.)])\s/.test(line) && !line.startsWith(">");
function withSlugs(found) {
  const seen = /* @__PURE__ */ new Map();
  return found.map((heading) => {
    const base = slugOf(heading.title);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { ...heading, slug: count === 0 ? base : `${base}-${count}` };
  });
}
function outlineOf(text) {
  const lines = text.split(/\r?\n/);
  const found = [];
  let fence = null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    const opened = FENCE.exec(line);
    if (fence !== null) {
      if (closesFence(line, fence, opened?.[1] ?? "")) fence = null;
      continue;
    }
    if (opened) {
      fence = opened[1] ?? "```";
      continue;
    }
    const atx = ATX.exec(line);
    if (atx) {
      found.push({ level: (atx[1] ?? "").length, title: plainTitle(atx[2] ?? ""), line: index + 1 });
      continue;
    }
    const underline = SETEXT.exec(lines[index + 1] ?? "");
    if (underline && isParagraphLine(line)) {
      const level = underline[1]?.startsWith("=") ? 1 : 2;
      found.push({ level, title: plainTitle(line), line: index + 1, underlined: true });
      index++;
    }
  }
  return withSlugs(found);
}

// packages/documents/src/feature.ts
var FEATURE_PATH = /^docs\/features\/([a-z0-9][a-z0-9-]*)\.md$/;
var isFeaturePath = (path) => FEATURE_PATH.test(path);
var featureSlug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
function idSlug(name) {
  if (!new RegExp("(?![a-z])\\p{L}", "iu").test(name)) return featureSlug(name);
  return name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
}
var LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(.*\S)\s*$/;
function bodyRange(headings, at, lineCount) {
  const heading = headings[at];
  if (heading === void 0) return [0, 0];
  const next = headings.slice(at + 1).find((other) => other.level <= heading.level);
  return [heading.line + (heading.underlined ? 1 : 0), next === void 0 ? lineCount : next.line - 1];
}

// packages/documents/src/flows.ts
var PLANNED = /\s*\((?:planned|not built yet)\)\s*$/i;
var SYMBOL = /`([^`]+)`/;
function stepOfItem(item) {
  if (/^(?:`{3,}(?=[^`]*$)|~{3,})/.test(item)) return null;
  const name = item.replace(PLANNED, "").replace(/`[^`]*`/g, "").replace(/\s+/g, " ").trim();
  if (idSlug(name) === "") return null;
  return { name, planned: PLANNED.test(item), symbol: SYMBOL.exec(item)?.[1] ?? null };
}
var FENCE2 = /^\s*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}(?=[^`]*$)|~{3,})/;
var INDENTED = /^\s+\S/;
var OWN_BLOCK = /^(?:#|>|\||(?:[-*_]\s*){3,}$)/;
function belongsTo(step, line, after) {
  if (INDENTED.test(line)) return true;
  if (line.trim() === "") return INDENTED.test(after.find((next) => next.trim() !== "") ?? "");
  const wraps = (step.at(-1) ?? "").trim() !== "";
  return wraps && !OWN_BLOCK.test(line) && !LIST_ITEM.test(line) && !FENCE2.test(line);
}
var closes = (line, fence) => line.trim().startsWith(fence) && line.trim().replaceAll(fence.charAt(0), "") === "";
var indentOf = (line) => line.length - line.trimStart().length;
var fenceOn = (line, step) => {
  const mark = FENCE2.exec(line)?.[1];
  return mark === void 0 ? null : { mark, step };
};
var inFence = (line, fence) => fence !== null && (line.trim() === "" || indentOf(line) > fence.step);
function flowParts(lines) {
  const steps = [];
  let gap = [];
  const gaps = [gap];
  let step = null;
  let fence = null;
  for (const [at, line] of lines.entries()) {
    if (inFence(line, fence)) {
      ;
      (step ?? gap).push(line);
      if (closes(line, fence.mark)) fence = null;
      continue;
    }
    const item = LIST_ITEM.exec(line)?.[1];
    if (item !== void 0 && stepOfItem(item) !== null) {
      step = [line];
      gap = [];
      steps.push(step);
      gaps.push(gap);
      fence = fenceOn(line, indentOf(line));
      continue;
    }
    if (step !== null && !belongsTo(step, line, lines.slice(at + 1))) step = null;
    (step ?? gap).push(line);
    const holder = step?.[0] ?? (LIST_ITEM.test(line) ? line : null);
    fence = fenceOn(line, holder === null ? -1 : indentOf(holder));
  }
  return { steps, gaps };
}
function flowSections(content) {
  const lines = content.split(/\r?\n/);
  const headings = outlineOf(content);
  const at = headings.findIndex((heading) => heading.level === 2 && heading.title.toLowerCase() === "flows");
  if (at === -1) return null;
  const [from, to] = bodyRange(headings, at, lines.length);
  const own = headings.filter((heading) => heading.level === 3 && heading.line > from && heading.line <= to);
  const sections = own.map((heading, index) => ({
    title: heading.title,
    lines: lines.slice(heading.line - 1, (own[index + 1]?.line ?? to + 1) - 1)
  }));
  const preamble = lines.slice(from, (own[0]?.line ?? to + 1) - 1);
  return { lines, from, to, preamble, sections };
}
function featureFlows(content) {
  return (flowSections(content)?.sections ?? []).flatMap((section) => {
    const id = idSlug(section.title);
    if (id === "") return [];
    const seen = /* @__PURE__ */ new Map();
    const steps = flowParts(section.lines.slice(1)).steps.flatMap(([first = ""]) => {
      const step = stepOfItem(LIST_ITEM.exec(first)?.[1] ?? "");
      if (step === null) return [];
      const base = idSlug(step.name);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      return [{ id: `${id}/${count === 0 ? base : `${base}-${count}`}`, ...step }];
    });
    return [{ id, name: section.title, steps }];
  });
}

// packages/documents/src/drift.ts
var PURPOSE_PATH = "docs/purpose.md";
var isDriftDocument = (path) => path === PURPOSE_PATH || isFeaturePath(path);
var IDENTIFIER = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;
var folders = (files) => {
  const out = /* @__PURE__ */ new Set();
  for (const file of files) {
    for (let at = file.indexOf("/"); at !== -1; at = file.indexOf("/", at + 1)) out.add(file.slice(0, at));
  }
  return out;
};
var unitsOf = (files) => files.flatMap((file) => {
  const parts = file.split("/");
  return parts.length === 3 && parts[2] === "package.json" ? [`${parts[0]}/${parts[1]}`] : [];
});
var stepLine = (content, needle) => {
  const at = content.split(/\r?\n/).findIndex((line) => /^\s*(?:[-*+]|\d+[.)])\s/.test(line) && line.includes(needle));
  return at === -1 ? null : at + 1;
};
var countOf = (content, needle) => content.split(needle).length - 1;
function unplanned(content, line) {
  const text = line === null ? null : content.split(/\r?\n/)[line - 1] ?? null;
  const replace = text === null ? null : withoutPlannedMark(text);
  const unbalanced = (replace?.match(/\*\*/g)?.length ?? 0) % 2 === 1;
  return text === null || replace === null || replace === text || unbalanced || countOf(content, text) !== 1 ? null : { find: text, replace };
}
var TYPED_STATUS = /^Status:\s*(?:built|partly|not built)\.?\s*$/i;
function typedStatusFindings(doc) {
  if (!isFeaturePath(doc.path)) return [];
  const eol = doc.content.includes("\r\n") ? "\r\n" : "\n";
  const lines = doc.content.split(/\r?\n/);
  return readableLines(doc.content).flatMap(({ text, line }) => {
    if (!TYPED_STATUS.test(text)) return [];
    const next = lines[line] ?? "";
    const find = `${text}${eol}${next.trim() === "" && line < lines.length - 1 ? `${next}${eol}` : ""}`;
    return [
      {
        kind: "typed-status",
        severity: "hard",
        path: doc.path,
        line,
        message: `${doc.path}:${line} types a status, which is counted from the feature's specs and kept nowhere else`,
        evidence: [text.trim()],
        edit: countOf(doc.content, find) === 1 ? { find, replace: "" } : null
      }
    ];
  });
}
function pathFindings(docs, has, roots) {
  return docs.flatMap(
    (doc) => referencesOf(doc, roots, has).filter((ref) => ref.held && !ref.planned && !has(ref.path)).map(
      (ref) => ({
        kind: "missing-path",
        severity: "hard",
        path: doc.path,
        line: ref.line,
        message: `${doc.path}:${ref.line} names ${ref.path}, which is not in the repository`,
        evidence: [ref.text],
        edit: null
      })
    )
  );
}
var symbolParts = (symbol) => {
  if (!IDENTIFIER.test(symbol)) return [];
  const parts = symbol.split(".");
  return parts.length > 1 && FILE_ENDING.test(`.${parts.at(-1) ?? ""}`) ? [] : parts;
};
function unboundPlannedStep(doc, name) {
  const line = stepLine(doc.content, name);
  const message = `${doc.path}:${line} plans "${name}" but names no code symbol in backticks, so the check cannot tell when it is built`;
  return line === null ? [] : [{ kind: "unbound-planned-step", severity: "soft", path: doc.path, line, message, evidence: [name], edit: null }];
}
function symbolFindings(doc, hasSymbol) {
  if (!isFeaturePath(doc.path)) return [];
  const lines = doc.content.split(/\r?\n/);
  return featureFlows(doc.content).flatMap(
    (flow) => flow.steps.flatMap((step) => {
      if (step.symbol === null && step.planned) return unboundPlannedStep(doc, step.name);
      const parts = step.symbol === null ? [] : symbolParts(step.symbol);
      const line = step.symbol === null ? null : stepLine(doc.content, `\`${step.symbol}\``);
      if (step.symbol === null || parts.length === 0 || line === null) return [];
      const planned = step.planned || isPlannedLine(lines[line - 1] ?? "");
      const present = parts.every(hasSymbol);
      const where = `${doc.path}:${line}`;
      if (!planned && !present)
        return [
          {
            kind: "missing-symbol",
            severity: "hard",
            path: doc.path,
            line,
            message: `${where} says "${step.name}" is built in \`${step.symbol}\`, which the code no longer has`,
            evidence: [step.symbol],
            edit: null
          }
        ];
      if (!planned || !present) return [];
      return [
        {
          kind: "built-planned-step",
          severity: "soft",
          path: doc.path,
          line,
          message: `${where} plans "${step.name}", but \`${step.symbol}\` is in the code now`,
          evidence: [step.symbol],
          edit: unplanned(doc.content, line)
        }
      ];
    })
  );
}
var mentions = (unit, paths, spans) => {
  if ([...paths].some((path) => path === unit || path.startsWith(`${unit}/`))) return true;
  const name = unit.slice(unit.lastIndexOf("/") + 1);
  return spans.has(name) || [...spans].some((span) => /^@[\w-]+\//.test(span) && span.endsWith(`/${name}`));
};
function unclaimedAreas(docs, files, has, roots) {
  const features = docs.filter((doc) => isFeaturePath(doc.path));
  if (features.length === 0) return [];
  const paths = new Set(docs.flatMap((doc) => referencesOf(doc, roots, has).map((ref) => ref.path)));
  const spans = new Set(docs.flatMap((doc) => codeSpans(doc.content)));
  const left = unitsOf(files).filter((unit) => !mentions(unit, paths, spans));
  if (left.length === 0) return [];
  return [
    {
      kind: "unclaimed-area",
      severity: "soft",
      path: null,
      line: null,
      message: `${left.length} of ${unitsOf(files).length} workspace units are in no feature document`,
      evidence: left,
      edit: null
    }
  ];
}
function movedAreas(docs, changed, has, roots) {
  if (changed === void 0) return [];
  return docs.flatMap((doc) => {
    const since = changed[doc.path];
    if (since === void 0) return [];
    const named = [...new Set(referencesOf(doc, roots, has).map((ref) => ref.path))].filter(has);
    const moved = since.filter((file) => named.some((path) => file === path || file.startsWith(`${path}/`)));
    if (moved.length === 0) return [];
    return [
      {
        kind: "area-moved",
        severity: "soft",
        path: doc.path,
        line: null,
        message: `${moved.length} file${moved.length === 1 ? "" : "s"} under what ${doc.path} names changed since it was last edited`,
        evidence: moved.slice(0, 10),
        edit: null
      }
    ];
  });
}
function driftFindings(input) {
  const docs = input.documents.filter((doc) => isDriftDocument(doc.path));
  const known = /* @__PURE__ */ new Set([...input.files, ...folders(input.files)]);
  const has = (path) => known.has(path) || input.ignored?.(path) === true;
  const roots = new Set(input.files.map((file) => file.split("/")[0] ?? ""));
  const hasSymbol = input.hasSymbol;
  return [
    ...docs.flatMap(typedStatusFindings),
    ...pathFindings(docs, has, roots),
    ...hasSymbol === void 0 ? [] : docs.flatMap((doc) => symbolFindings(doc, hasSymbol)),
    ...unclaimedAreas(docs, input.files, has, roots),
    ...movedAreas(docs, input.changedSince, has, roots)
  ];
}
var hardDrift = (findings) => findings.filter((finding) => finding.severity === "hard");

// packages/runner/src/docs-check.ts
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
var GIT_TIMEOUT_MS = 6e4;
function git(root, args) {
  try {
    return execFileSync("git", [...args], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
      timeout: GIT_TIMEOUT_MS
    });
  } catch {
    return null;
  }
}
var symbolAsker = (root) => (name) => {
  try {
    execFileSync("git", ["grep", "-qwF", "--untracked", "-e", name, "--", ".", ":(exclude)*.md"], {
      cwd: root,
      stdio: "ignore",
      timeout: GIT_TIMEOUT_MS
    });
    return true;
  } catch (error) {
    return error.status !== 1;
  }
};
var ignoredAsker = (root) => (path) => git(root, ["check-ignore", "-q", "--", path]) !== null;
function changedSince(root, documents) {
  const out = {};
  const bySha = /* @__PURE__ */ new Map();
  for (const doc of documents) {
    if (git(root, ["status", "--porcelain", "--", doc])?.trim()) continue;
    const sha = git(root, ["log", "-1", "--format=%H", "--", doc])?.trim();
    if (!sha) continue;
    if (!bySha.has(sha))
      bySha.set(sha, (git(root, ["diff", "-z", "--name-only", sha, "HEAD"]) ?? "").split("\0").filter(Boolean));
    out[doc] = bySha.get(sha) ?? [];
  }
  return out;
}
function checkDocs(root) {
  const listed = git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  if (listed === null) throw new Error(`${root} is not a git checkout`);
  const files = [...new Set(listed.split("\0").filter(Boolean))].filter((file) => existsSync(join(root, file)));
  const paths = files.filter((file) => isDriftDocument(file) && !lstatSync(join(root, file)).isSymbolicLink());
  if (paths.length === 0) return [];
  const documents = paths.map((path) => ({ path, content: readFileSync(join(root, path), "utf8") }));
  return driftFindings({
    documents,
    files,
    hasSymbol: symbolAsker(root),
    ignored: ignoredAsker(root),
    changedSince: changedSince(root, paths)
  });
}

// scripts/docs-drift.mjs
var lineOf = (finding) => `${finding.severity === "hard" ? "error" : "note "}  ${finding.message}${finding.edit ? "  (fix: drop the mark)" : ""}`;
function print(findings, all) {
  const hard = hardDrift(findings);
  for (const finding of all ? findings : hard) {
    console.log(lineOf(finding));
    if (all && (finding.path === null || finding.kind === "area-moved"))
      for (const item of finding.evidence) console.log(`        ${item}`);
  }
  const soft = findings.length - hard.length;
  const looks = soft > 0 && !all ? `; ${soft} more to look at (pnpm check:docs --all)` : "";
  console.log(
    hard.length > 0 ? `docs: ${hard.length} thing${hard.length === 1 ? "" : "s"} a document says that the code no longer matches. Change the document in the same change as the code${looks}` : `docs: the purpose and feature documents match the code${looks}`
  );
}
function main(argv) {
  const root = resolve(argv.find((arg) => !arg.startsWith("--")) ?? ".");
  const findings = checkDocs(root);
  if (argv.includes("--json")) console.log(JSON.stringify(findings, null, 2));
  else print(findings, argv.includes("--all"));
  process.exit(hardDrift(findings).length > 0 ? 1 : 0);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
export {
  checkDocs
};
