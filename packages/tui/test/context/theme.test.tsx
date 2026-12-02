/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { resolveThemeDocument } from "@opencode/theme/tui"
import { ConfigProvider, useConfig, type Info } from "../../src/config"
import { ThemeProvider, useTheme, useThemes } from "../../src/context/theme"
import { allThemes, getOpenCode2Theme, parseTheme } from "../../src/theme"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("offers opencode2 only while the new designs experiment is enabled", async () => {
  await using temporary = await tmpdir()
  const settings: Info = {}
  let config!: ReturnType<typeof useConfig>
  let themes!: ReturnType<typeof useThemes>
  let theme!: ReturnType<typeof useTheme>
  function Probe() {
    config = useConfig()
    themes = useThemes()
    theme = useTheme()
    return null
  }
  const app = await testRender(() => (
    <TestTuiContexts paths={{ state: temporary.path }}>
      <ConfigProvider
        config={createTuiResolvedConfig(settings)}
        service={{
          get: async () => settings,
          update: async (update) => {
            update(settings)
            return settings
          },
        }}
      >
        <ThemeProvider source={emptyThemeSource}>
          <Probe />
        </ThemeProvider>
      </ConfigProvider>
    </TestTuiContexts>
  ))

  try {
    app.renderer.start()
    await app.waitForFrame(() => themes !== undefined)
    expect(themes.has("opencode2")).toBeFalse()
    expect(Object.keys(themes.all())).not.toContain("opencode2")
    expect(themes.set("opencode2")).toBeFalse()

    await config.update((draft) => {
      draft.experimental = { "new-designs": true }
    })
    expect(themes.has("opencode2")).toBeTrue()
    expect(themes.set("opencode2")).toBeTrue()
    expect(
      theme.background.base.equals(
        resolveThemeDocument(parseTheme(getOpenCode2Theme(), "opencode2"), "dark").background.base,
      ),
    ).toBeTrue()

    await config.update((draft) => {
      draft.experimental = { "new-designs": false }
    })
    expect(themes.has("opencode2")).toBeFalse()
    expect(
      theme.background.base.equals(resolveThemeDocument(parseTheme(allThemes().dusk!, "dusk"), "dark").background.base),
    ).toBeTrue()
    expect(themes.selected).toBe("opencode2")
    expect(settings.theme?.name).toBe("opencode2")
  } finally {
    app.renderer.destroy()
  }
})

test("removing theme or theme.name from config reverts to the default theme", async () => {
  await using temporary = await tmpdir()
  let settings: Info = { theme: { name: "gruvbox" } }
  let config!: ReturnType<typeof useConfig>
  let themes!: ReturnType<typeof useThemes>
  let theme!: ReturnType<typeof useTheme>
  function Probe() {
    config = useConfig()
    themes = useThemes()
    theme = useTheme()
    return null
  }
  const app = await testRender(
    () => (
      <TestTuiContexts paths={{ state: temporary.path }}>
        <ConfigProvider
          config={createTuiResolvedConfig(settings)}
          service={{
            get: async () => structuredClone(settings),
            update: async (update) => {
              const next = structuredClone(settings)
              update(next)
              settings = next
              return structuredClone(settings)
            },
          }}
        >
          <ThemeProvider source={emptyThemeSource}>
            <Probe />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 20, height: 2 },
  )

  try {
    await app.renderOnce()
    const duskDark = resolveThemeDocument(parseTheme(allThemes().dusk!, "dusk"), "dark").background.base
    expect(themes.selected).toBe("gruvbox")
    expect(themes.mode()).toBe("dark")
    expect(theme.background.base.equals(duskDark)).toBeFalse()

    // Removing theme.name reverts to the default theme, whose own mode applies.
    await config.update((draft) => {
      delete draft.theme?.name
    })
    await app.renderOnce()
    expect(themes.selected).toBe("dusk")
    expect(themes.mode()).toBe("dark")
    expect(theme.background.base.equals(duskDark)).toBeTrue()

    // Re-applying a theme and removing the entire theme block also reverts to the default.
    await config.update((draft) => {
      draft.theme = { name: "gruvbox" }
    })
    await app.renderOnce()
    expect(themes.selected).toBe("gruvbox")
    expect(theme.background.base.equals(duskDark)).toBeFalse()

    await config.update((draft) => {
      delete draft.theme
    })
    await app.renderOnce()
    expect(themes.selected).toBe("dusk")
    expect(theme.background.base.equals(duskDark)).toBeTrue()
  } finally {
    app.renderer.destroy()
  }
})

test("draws text selections in the active theme's selection colours", async () => {
  await using temporary = await tmpdir()
  const settings: Info = {}
  let themes!: ReturnType<typeof useThemes>
  function Probe() {
    themes = useThemes()
    return null
  }
  const app = await testRender(() => (
    <TestTuiContexts paths={{ state: temporary.path }}>
      <ConfigProvider
        config={createTuiResolvedConfig(settings)}
        service={{
          get: async () => settings,
          update: async (update) => {
            update(settings)
            return settings
          },
        }}
      >
        <ThemeProvider source={emptyThemeSource}>
          <Probe />
        </ThemeProvider>
      </ConfigProvider>
    </TestTuiContexts>
  ))

  try {
    app.renderer.start()
    await app.waitForFrame(() => themes !== undefined)
    const applied: unknown[][] = []
    const original = app.renderer.setSelectionColors.bind(app.renderer)
    app.renderer.setSelectionColors = (bg, fg) => {
      applied.push([bg, fg])
      original(bg, fg)
    }
    expect(themes.select("gruvbox")).toBeTrue()
    await app.renderOnce()
    const tokens = themes.currentTokens()
    expect(applied.at(-1)).toEqual([tokens.background.selection, tokens.text.selection])
  } finally {
    app.renderer.destroy()
  }
})
