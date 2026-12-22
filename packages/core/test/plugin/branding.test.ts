import { describe, expect, test } from "bun:test"
import fs from "fs"
import path from "path"

// Every string in here is shipped to a model verbatim. Upstream owns these files
// and rewords them often, so a merge can silently reintroduce OpenCode's identity,
// its documentation URLs, or its config paths -- a user following a path spelled
// `.opencode/` finds nothing. This suite fails the merge instead of the user.
//
// Deliberate upstream references are still allowed: redsun keeps OpenCode's config
// schema and plugin API, so pointing at the upstream docs is correct. What is not
// allowed is presenting upstream's *identity* or upstream's *paths* as this
// product's own.

const SYSTEM_PROMPTS = path.join(import.meta.dir, "../../src/plugin/system-prompt")
const RUNNER_PROMPTS = path.join(import.meta.dir, "../../src/session/runner/prompt")
const SKILLS = path.join(import.meta.dir, "../../src/plugin/skill")

const read = (directory: string, extension: string) =>
  fs
    .readdirSync(directory)
    .filter((name) => name.endsWith(extension))
    .map((name) => ({ name, text: fs.readFileSync(path.join(directory, name), "utf8") }))

// Read from disk rather than from an import list: a prompt file upstream adds in
// the next merge is covered the moment it lands.
const prompts = [...read(SYSTEM_PROMPTS, ".txt"), ...read(RUNNER_PROMPTS, ".txt")]
const skills = read(SKILLS, ".md")
const API = path.join(SKILLS, "opencode")
const api = fs
  .readdirSync(API, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".md"))
  .map((name) => ({ name, text: fs.readFileSync(path.join(API, name), "utf8") }))

// Vendored upstream docs are rewritten by script/docs/convert.ts. A page that
// arrives with an upstream path means a rewrite rule is missing there, not here.
const DOCS = path.join(SKILLS, "docs")
const docs = fs
  .readdirSync(DOCS, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".md"))
  .map((name) => ({ name, text: fs.readFileSync(path.join(DOCS, name), "utf8") }))

const IDENTITY = /\b(?:You are|powered by|running in)\s+(?:opencode|OpenCode)\b/
// `metadata.opencode/autoinvoke` is a skill frontmatter key, not a directory.
const UPSTREAM_PATH = /opencode\.jsonc?|(?<![\w-])\.opencode\/|~\/\.config\/opencode|\.local\/share\/opencode/
const UPSTREAM_REPO = /github\.com\/anomalyco\/opencode/

// Upstream spellings belong in one place only: the translation table in the redsun
// skill, whose rows are markdown table lines. Anywhere else they read as this
// product's own paths.
const isTranslationRow = (line: string) => line.trimStart().startsWith("|")

const offending = (text: string, pattern: RegExp, allow: (line: string) => boolean = () => false) =>
  text
    .split("\n")
    .filter((line) => pattern.test(line) && !allow(line))
    .map((line) => line.trim())

describe("model-facing branding", () => {
  test("prompt files exist and were discovered", () => {
    expect(prompts.length).toBeGreaterThanOrEqual(6)
    expect(skills.map((item) => item.name).sort()).toEqual(["opencode-api.md", "opencode.md", "report.md"])
  })

  test.each(prompts.map((item) => [item.name, item.text] as const))(
    "%s does not introduce the agent as opencode",
    (_name, text) => {
      expect(offending(text, IDENTITY)).toEqual([])
    },
  )

  test.each(prompts.map((item) => [item.name, item.text] as const))(
    "%s does not name upstream config paths",
    (_name, text) => {
      expect(offending(text, UPSTREAM_PATH)).toEqual([])
    },
  )

  test.each(prompts.map((item) => [item.name, item.text] as const))(
    "%s routes feedback to redsun, not upstream",
    (_name, text) => {
      expect(offending(text, UPSTREAM_REPO)).toEqual([])
    },
  )

  test.each(skills.map((item) => [item.name, item.text] as const))(
    "%s does not introduce the agent as opencode",
    (_name, text) => {
      expect(offending(text, IDENTITY)).toEqual([])
    },
  )

  test.each(skills.map((item) => [item.name, item.text] as const))(
    "%s names upstream config paths only in the translation table",
    (_name, text) => {
      expect(offending(text, UPSTREAM_PATH, isTranslationRow)).toEqual([])
    },
  )

  test("only the report skill may point at the upstream issue tracker", () => {
    // report.md sends genuinely-upstream bugs to anomalyco/opencode on purpose.
    const skill = skills.find((item) => item.name === "opencode.md")!
    expect(offending(skill.text, UPSTREAM_REPO)).toEqual([])
  })

  test("generated API skill pages retain redsun branding", () => {
    expect(api.length).toBeGreaterThan(0)
    for (const page of api) {
      expect(offending(page.text, IDENTITY), page.name).toEqual([])
      expect(offending(page.text, UPSTREAM_PATH), page.name).toEqual([])
      expect(offending(page.text, UPSTREAM_REPO), page.name).toEqual([])
    }
    expect(skills.find((item) => item.name === "opencode-api.md")?.text).toContain("skill://redsun/api.md")
  })

  test("vendored docs exist and record their upstream source", () => {
    expect(docs.length).toBeGreaterThanOrEqual(30)
    expect(fs.readFileSync(path.join(DOCS, "SOURCE"), "utf8").trim()).toMatch(/^[0-9a-f]{40}$/)
  })

  test.each(docs.map((item) => [item.name, item.text] as const))(
    "docs/%s does not introduce the agent as opencode",
    (_name, text) => {
      expect(offending(text, IDENTITY)).toEqual([])
    },
  )

  test.each(docs.map((item) => [item.name, item.text] as const))(
    "docs/%s does not name upstream config paths",
    (_name, text) => {
      expect(offending(text, UPSTREAM_PATH)).toEqual([])
    },
  )

  test.each(docs.map((item) => [item.name, item.text] as const))(
    "docs/%s routes feedback to redsun, not upstream",
    (_name, text) => {
      expect(offending(text, UPSTREAM_REPO)).toEqual([])
    },
  )

  // Names a reader has to pick in another vendor's console (Microsoft Entra's platform, Google's OAuth client type).
  const VENDOR_LABELS =
    /\*\*Mobile and desktop\s+applications\*\*|\*\*Desktop app\*\*|isn't secret in a desktop\s+app\b/g

  // convert.ts drops V1 guidance and features redsun does not ship; a hit here means an
  // upstream resync brought one back under a heading or wording no rule covers yet.
  test.each(docs.map((item) => [item.name, item.text] as const))(
    "docs/%s describes only what redsun ships",
    (_name, text) => {
      expect(offending(text.replace(VENDOR_LABELS, ""), /\bV1\b|[Dd]esktop|redsun mini|`mini`|@opencode\/sdk/)).toEqual(
        [],
      )
    },
  )

  test("every docs page the redsun skill names is vendored", () => {
    const skill = skills.find((item) => item.name === "opencode.md")!.text
    const pages = new Set(docs.map((item) => item.name.replaceAll(path.sep, "/")))
    // Sections name pages in full; the page map lists bare names under a directory prefix.
    const named = [...skill.matchAll(/`([\w/-]+\.md)`/g)].map((match) => match[1])
    const map = /## Page map\n([\s\S]*?)\nNot vendored:/.exec(skill)![1]
    const listed = [...map.matchAll(/^- (?:Top level|`([\w/]+\/)`):([\s\S]*?)(?=^- |(?![\s\S]))/gm)].flatMap(
      ([, prefix = "", items]) => [...items.matchAll(/`([\w/-]+)`/g)].map((match) => `${prefix}${match[1]}.md`),
    )
    expect(listed.length).toBeGreaterThanOrEqual(25)
    expect([...named, ...listed].filter((page) => !pages.has(page))).toEqual([])
  })

  test("the redsun issue tracker is the default in the report skill", () => {
    const report = skills.find((item) => item.name === "report.md")!
    expect(report.text).toContain("gh issue create --repo and2049/redsun")
  })
})
