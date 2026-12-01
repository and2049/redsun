import { $ } from "bun"
import fs from "fs/promises"
import path from "path"
import { ROOT, convert, excluded } from "./convert"

const ref = process.argv[2] ?? "upstream/beta"
const out = path.join(import.meta.dir, "../../src/plugin/skill/docs")
const root = path.join(import.meta.dir, "../../../..")
const sha = (await $`git rev-parse ${ref}`.cwd(root).text()).trim()
const ids = (await $`git ls-tree -r --name-only ${ref} -- ${ROOT}`.cwd(root).text())
  .trim()
  .split("\n")
  .filter((file) => file.endsWith(".mdx"))
  .map((file) => file.slice(ROOT.length + 1, -".mdx".length))
// REDSUN: the content folder also carries translations beside English under `content/<locale>/`. The vendored set
// stays English-only: read the site's language list from the same ref, so a locale added upstream never lands
// here as pages and a missing list fails the sync instead of vendoring every translation.
const localeSource = await $`git show ${ref}:packages/locale/src/index.ts`.cwd(root).text()
const localeArray = /export const LOCALES = \[([\s\S]*?)\]/.exec(localeSource)
if (!localeArray) throw new Error(`${ref}: packages/locale names no LOCALES array`)
const locales = new Set(
  [...localeArray[1]!.matchAll(/"([a-z-]+)"/g)].map((match) => match[1]).filter((code) => code !== "en"),
)
const english = (id: string) => !locales.has(id.split("/")[0])
// Links to excluded pages point at the online docs instead of a missing local file.
const pages = new Set(ids.filter((id) => english(id) && !excluded(id)))
const kept: string[] = []

await fs.rm(out, { recursive: true, force: true })
for (const id of [...pages].toSorted()) {
  const text = await $`git show ${ref}:${ROOT}/${id}.mdx`.cwd(root).text()
  const content = convert({ id, text, pages })
  if (!content.trim().includes("\n")) continue
  const target = path.join(out, `${id}.md`)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, content)
  kept.push(id)
}
await fs.writeFile(path.join(out, "SOURCE"), `${sha}\n`)

const imports = kept.map((id, index) => `import p${index} from "./${id}.md" with { type: "text" }`)
const entries = kept.map((id, index) => `  { path: "${id}.md", content: p${index} },`)
await fs.writeFile(
  path.join(out, "index.ts"),
  [
    '/// <reference path="../../../markdown.d.ts" />',
    "",
    ...imports,
    "",
    `export const source = "${sha}"`,
    "",
    "export const pages: ReadonlyArray<{ readonly path: string; readonly content: string }> = [",
    ...entries,
    "]",
    "",
  ].join("\n"),
)
await $`bun run prettier --write ${out}`.cwd(root)
console.log(`synced ${kept.length} pages from ${ref} (${sha.slice(0, 8)}) to ${out}`)
