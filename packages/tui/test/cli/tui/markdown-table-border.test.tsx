import { expect, test } from "bun:test"
import { addDefaultParsers, SyntaxStyle } from "@opentui/core"
import { testRender, useRenderer } from "@opentui/solid"
import parsers from "../../../src/parsers-config"
import { ConfigProvider } from "../../../src/config"
import { ThemeProvider, useTheme } from "../../../src/context/theme"
import { emptyThemeSource } from "../../fixture/fixture"
import { waitForHighlightedFrame } from "../../fixture/frame"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

// Mirrors TextPart's markdown call (message-parts.tsx): grid tables whose border colour
// comes from the theme's border.base, not OpenTUI's default.
test("markdown table grid lines use the theme border color", async () => {
  addDefaultParsers(parsers.parsers)
  const config = createTuiResolvedConfig({ animations: false, theme: { name: "everforest" } })
  const theme: { current?: ReturnType<typeof useTheme> } = {}
  let syntax: SyntaxStyle | undefined
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={config}>
          <ThemeProvider source={emptyThemeSource}>
            {(() => {
              theme.current = useTheme()
              return null
            })()}
            {(() => {
              const renderer = useRenderer()
              syntax ??= SyntaxStyle.fromStyles({ default: { fg: "#ffffff" } }, renderer.nativeScene)
              return (
                <markdown
                  syntaxStyle={syntax}
                  streaming={false}
                  content={"| name | value |\n| --- | --- |\n| alpha | 1 |"}
                  tableOptions={{ style: "grid", cellPaddingX: 1, borderColor: theme.current!.border.base }}
                  conceal={true}
                />
              )
            })()}
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 60, height: 20 },
  )
  try {
    app.renderer.start()
    await waitForHighlightedFrame(app, (frame) => frame.includes("┌") && frame.includes("alpha"))
    const corner = app
      .captureSpans()
      .lines.flatMap((line) => line.spans)
      .find((span) => span.text.includes("┌"))
    expect(corner?.fg.toInts()).toEqual(theme.current!.border.base.toInts())
  } finally {
    app.renderer.destroy()
  }
})
