import { expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { RGBA, type TerminalColors } from "@opentui/core"
import {
  addTheme,
  allThemes,
  hasTheme,
  parseTheme,
  removeTheme,
  resolveTheme,
  setCustomThemes,
  upsertTheme,
} from "../src/theme"
import { discoverThemes } from "../src/theme/discovery"
import { configDirectories } from "../src/util/config-directories"
import { systemTheme, terminalMode } from "../src/theme/system"
import { tmpdir, v1Theme } from "./fixture/fixture"
import { getOpenCodeTheme } from "./fixture/opencode-v2-theme"
import { resolveThemeDocument } from "@opencode/theme/tui"
import { DEFAULT_THEMES } from "../src/theme"

test("addTheme writes into module theme store", () => {
  const name = `plugin-theme-${Date.now()}`
  const theme = v1Theme()
  expect(addTheme(name, theme)).toBe(true)
  expect(allThemes()[name]).toBe(theme)
})

test("addTheme keeps first theme for duplicate names", () => {
  const name = `plugin-theme-keep-${Date.now()}`
  const one = v1Theme()
  const two = v1Theme()
  one.theme.primary = "#101010"
  two.theme.primary = "#fefefe"

  expect(addTheme(name, one)).toBe(true)
  expect(addTheme(name, two)).toBe(false)
  expect(allThemes()[name]).toBe(one)
})

test("addTheme ignores values without a V1 theme or V2 base", () => {
  const name = `plugin-theme-invalid-${Date.now()}`
  expect(addTheme(name, { defs: { a: "#ffffff" } })).toBe(false)
  expect(addTheme(name, { light: {} })).toBe(false)
  expect(addTheme(name, { version: 2, light: {} })).toBe(false)
  expect(allThemes()[name]).toBeUndefined()
})

test("addTheme defers validation of V2 sources", () => {
  const name = `plugin-theme-v2-deferred-${Date.now()}`
  expect(addTheme(name, { base: {} })).toBe(true)
  expect(() => parseTheme(allThemes()[name]!, name)).toThrow(`Invalid theme: ${name}`)
  // Leaves the store clean for suites that resolve every registered theme.
  removeTheme(name)
})

test("parseTheme rejects sources that are neither V1 palettes nor V2 documents", () => {
  expect(() => parseTheme({})).toThrow()
  expect(() => parseTheme({ version: 2, light: {} })).toThrow("Invalid theme")
})

test("keeps the experimental opencode2 theme out of the global theme list", () => {
  expect(allThemes().opencode2).toBeUndefined()
  expect(hasTheme("opencode2")).toBe(false)
})

test("parses unversioned and explicit V1 themes lazily once", () => {
  const unversioned = v1Theme()
  const explicit = { ...v1Theme(), version: 1 }
  const first = parseTheme(unversioned, "unversioned")
  const second = parseTheme(explicit, "explicit")

  expect(first.base).toBeDefined()
  expect(second.base).toBeDefined()
  expect(parseTheme(unversioned, "unversioned")).toBe(first)
  expect(parseTheme(explicit, "explicit")).toBe(second)
})

test("decodes native V2 themes lazily once", () => {
  const name = `plugin-theme-v2-${Date.now()}`
  const source = {
    base: getOpenCodeTheme().base,
    light: { hue: getOpenCodeTheme().light.hue, categorical: ["red"] },
  } as const

  expect(addTheme(name, source)).toBe(true)
  expect(allThemes()[name]).toBe(source)
  const document = parseTheme(allThemes()[name]!, name)
  expect(document.light?.categorical).toEqual(["red"])
  expect(parseTheme(allThemes()[name]!, name)).toBe(document)
})

test("defers invalid V2 errors until parsing", () => {
  const name = `plugin-theme-invalid-v2-${Date.now()}`
  expect(addTheme(name, { base: {}, light: {} })).toBe(true)
  expect(() => parseTheme(allThemes()[name]!, name)).toThrow(`Invalid theme: ${name}`)
  // Leaves the store clean for suites that resolve every registered theme.
  removeTheme(name)
})

test("defers invalid V1 errors until parsing", () => {
  const name = `plugin-theme-invalid-v1-${Date.now()}`
  const source = v1Theme()
  source.defs = { ...source.defs, one: "two", two: "one" }
  source.theme.primary = "one"

  expect(addTheme(name, source)).toBe(true)
  expect(() => parseTheme(allThemes()[name]!, name)).toThrow("Circular color reference")
  // Leaves the store clean for suites that resolve every registered theme.
  removeTheme(name)
})

test("replacement sources receive independent parse caches", () => {
  const name = `plugin-theme-replace-${Date.now()}`
  const first = v1Theme()
  const second = v1Theme()
  second.theme.primary = "#123456"

  expect(addTheme(name, first)).toBe(true)
  const previous = parseTheme(allThemes()[name]!, name)
  expect(upsertTheme(name, second)).toBe(true)
  const next = parseTheme(allThemes()[name]!, name)
  expect(next).not.toBe(previous)
  expect(parseTheme(allThemes()[name]!, name)).toBe(next)
})

test("custom themes retain precedence over plugin themes", () => {
  const name = `plugin-theme-precedence-${Date.now()}`
  const plugin = v1Theme()
  const custom = v1Theme()

  expect(addTheme(name, plugin)).toBe(true)
  setCustomThemes({ [name]: custom })
  expect(allThemes()[name]).toBe(custom)
  setCustomThemes({})
  expect(allThemes()[name]).toBe(plugin)
})

test("hasTheme checks theme presence", () => {
  const name = `plugin-theme-has-${Date.now()}`
  expect(hasTheme(name)).toBe(false)
  expect(addTheme(name, v1Theme())).toBe(true)
  expect(hasTheme(name)).toBe(true)
})

test("resolveTheme rejects circular color refs", () => {
  const item = v1Theme()
  item.defs = { ...item.defs, one: "two", two: "one" }
  item.theme.primary = "one"
  expect(() => resolveTheme(item, "dark")).toThrow("Circular color reference")
})

test("resolveTheme preserves full theme numeric color and marker semantics", () => {
  const item = v1Theme()
  item.theme.primary = 6
  delete item.theme.selectedListItemText

  const theme = resolveTheme(item, "dark")
  expect(theme.primary.intent).toBe("rgb")
  expect(theme.selectedListItemText).toBe(theme.background)
  expect(theme._hasSelectedListItemText).toBe(false)
})

function terminalColors(defaultBackground: string | null, palette: Array<string | null> = []): TerminalColors {
  return {
    palette,
    defaultForeground: null,
    defaultBackground,
    cursorColor: null,
    mouseForeground: null,
    mouseBackground: null,
    tekForeground: null,
    tekBackground: null,
    highlightBackground: null,
    highlightForeground: null,
  }
}

test("terminalMode derives mode from refreshed background", () => {
  expect(terminalMode(terminalColors("#fbf1c7"))).toBe("light")
  expect(terminalMode(terminalColors("#1a1b26"))).toBe("dark")
})

test("terminalMode does not derive mode from ANSI slot zero", () => {
  expect(terminalMode(terminalColors(null, ["#000000"]))).toBeUndefined()
})

test("systemTheme needs the terminal's default colours", () => {
  expect(systemTheme(terminalColors("#1d1f21"))).toBeUndefined()
  expect(systemTheme({ ...terminalColors(null), defaultForeground: "#c5c8c6" })).toBeUndefined()
})

test("systemTheme takes its colours from the terminal and its mode from the background", () => {
  const palette = ["#1d1f21", "#cc6666", "#b5bd68", "#f0c674", "#81a2be", "#b294bb"]
  const dark = systemTheme({ ...terminalColors("#1d1f21", palette), defaultForeground: "#c5c8c6" })!
  expect(dark.mode).toBe("dark")
  expect(dark.theme.background).toBe("#1d1f21")
  expect(dark.theme.text).toBe("#c5c8c6")
  expect(dark.theme.error).toBe("#cc6666")
  expect(dark.theme.agentBuild).toBe("#81a2be")
  // A slot the terminal did not report falls back to the standard ANSI colour.
  expect(dark.theme.primary).toBe("#008080")
  expect(systemTheme({ ...terminalColors("#fbf1c7", palette), defaultForeground: "#3c3836" })!.mode).toBe("light")

  // Surfaces sit between the terminal's background and foreground, and the document resolves.
  const resolved = resolveThemeDocument(parseTheme(dark, "system"), "dark")
  expect(resolved.background.base.toInts()).toEqual([0x1d, 0x1f, 0x21, 255])
  expect(resolved.background.raised.base.equals(resolved.background.base)).toBe(false)
  expect(resolved.text.base.toInts()).toEqual([0xc5, 0xc8, 0xc6, 255])
})

test("custom theme precedence follows directory order", async () => {
  await using tmp = await tmpdir()
  const global = path.join(tmp.path, "global")
  const project = path.join(tmp.path, "project")
  await mkdir(path.join(global, "themes"), { recursive: true })
  await mkdir(path.join(project, "themes"), { recursive: true })
  await writeFile(path.join(global, "themes", "custom.json"), JSON.stringify({ source: "global" }))
  await writeFile(path.join(project, "themes", "custom.json"), JSON.stringify({ source: "project" }))

  await expect(discoverThemes([global, project])).resolves.toEqual({ custom: { source: "project" } })
})

test("theme directories include global config before project directories", async () => {
  await using tmp = await tmpdir()
  const global = path.join(tmp.path, "global")
  const project = path.join(tmp.path, "repo", "package")
  await mkdir(path.join(global, "themes"), { recursive: true })
  await mkdir(path.join(project, ".redsun", "themes"), { recursive: true })
  await writeFile(path.join(global, "themes", "global.json"), JSON.stringify({ source: "global" }))
  await writeFile(path.join(project, ".redsun", "themes", "project.json"), JSON.stringify({ source: "project" }))

  await expect(discoverThemes(configDirectories(global, project))).resolves.toEqual({
    global: { source: "global" },
    project: { source: "project" },
  })
})

test("ships the fourteen redsun themes, each resolving in the mode it declares", () => {
  // v0.3.0 split dark/light pairs into single-mode themes rather
  // than pairing modes inside one document, and the picker is built around
  // that. Each is a flat v1 document run through migrateV1, so this also
  // catches a malformed one.
  expect(Object.keys(DEFAULT_THEMES).toSorted()).toEqual([
    "cloud",
    "dawn",
    "dusk",
    "everforest",
    "glade",
    "gruvbox",
    "kanagawa",
    "lotus",
    "nimbus",
    "parchment",
    "petal",
    "rosepine",
    "tide",
    "wave",
  ])

  for (const [name, source] of Object.entries(DEFAULT_THEMES)) {
    const document = parseTheme(source, name)
    expect(document.base, name).toBeDefined()
    const modes = [document.light ? "light" : undefined, document.dark ? "dark" : undefined].filter(Boolean)
    expect(modes.length, name).toBe(1)
    const resolved = resolveThemeDocument(document, modes[0] as "light" | "dark")
    expect(resolved.text.base, name).toBeDefined()
    // Every theme names its own wordmark gradient; without it the home screen
    // falls back to the generic default and the theme reads as unfinished.
    expect(resolved.logo.gradient.start, name).toBeDefined()
    expect(resolved.logo.gradient.end, name).toBeDefined()
    // Every theme names the three primary agent modes so their colours are
    // customizable individually instead of assigned positionally.
    expect(Object.keys(resolved.agents).toSorted(), name).toEqual(["build", "compose", "plan"])
  }
})

test("shipped themes resolve only to colours they declare", () => {
  // The TUI must never paint a shade a theme file did not name. Migration snaps
  // every hue step to a declared anchor rather than interpolating between them,
  // so this covers the whole hue block and every semantic slot in the base
  // view (the dialog surface reuses those slots). It is an invariant of the shipped fourteen, not
  // of the format: `selectedForeground` still falls back to pure black or white
  // for a theme that declares a transparent background and no
  // `selectedListItemText`, and none of these do.
  const hex = (color: RGBA) => {
    const [r, g, b, a] = color.toInts()
    const byte = (value: number) => value.toString(16).padStart(2, "0")
    return `#${byte(r)}${byte(g)}${byte(b)}${a === 255 ? "" : byte(a)}`
  }

  function* colors(value: unknown, path = ""): Generator<[string, RGBA]> {
    if (value instanceof RGBA) {
      yield [path, value]
      return
    }
    if (!value || typeof value !== "object") return
    for (const [key, entry] of Object.entries(value)) {
      yield* colors(entry, path ? `${path}.${key}` : key)
    }
  }

  for (const [name, source] of Object.entries(DEFAULT_THEMES)) {
    const document = parseTheme(source, name)
    const mode = document.light ? "light" : "dark"
    // resolveTheme answers with exactly the colours the file names, having
    // already walked `defs`, mode forks and ANSI codes.
    const declared = new Set([...colors(resolveTheme(source as never, mode))].map(([, color]) => hex(color)))
    expect(declared.size, name).toBeGreaterThan(0)

    for (const [path, color] of colors(resolveThemeDocument(document, mode))) {
      // A token may opt out of painting entirely.
      if (color.toInts()[3] === 0) continue
      expect(declared, `${name}.${path}`).toContain(hex(color))
    }
  }
})

test("the terminal background replaces only the base background and keeps hue steps", async () => {
  const { loadTheme, withTerminalBackground } = await import("../src/context/theme")
  const { theme } = loadTheme(DEFAULT_THEMES.dusk, "dusk")
  const swapped = withTerminalBackground(theme)
  const base = swapped.background.base
  // Emitted as the terminal's default background, yet opaque and still the theme colour for blends.
  expect(base.intent).toBe("default")
  expect(base.toInts()).toEqual(theme.background.base.toInts())
  expect(swapped.background.raised.base).toBe(theme.background.raised.base)
  expect(swapped.decrease(base)).toBe(theme.decrease(theme.background.base))
  expect(swapped.source(base)).toEqual(theme.source(theme.background.base))
  // Raised surfaces keep their own colours.
  expect(swapped.surface("dialog").background.base.intent).toBe("rgb")
})
