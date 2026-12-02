/** @jsxImportSource @opentui/solid */
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { PromptMetadataRow, type WorkerDisplay } from "../../src/component/prompt/metadata"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

async function frame(worker?: WorkerDisplay | null) {
  await using temporary = await tmpdir()
  const app = await testRender(
    () => (
      <TestTuiContexts paths={{ state: temporary.path }}>
        <ConfigProvider config={createTuiResolvedConfig({})}>
          <ThemeProvider source={emptyThemeSource}>
            <PromptMetadataRow
              mode="normal"
              agent="Build"
              model="Sonnet"
              provider="Anthropic"
              variant="high"
              speed="fast"
              worker={worker}
              muted={false}
              highlight={RGBA.fromInts(255, 255, 255)}
              agentAlpha={1}
              modelAlpha={1}
              variantAlpha={1}
            />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 120, height: 3 },
  )
  try {
    await app.renderOnce()
    return app.captureCharFrame()
  } finally {
    app.renderer.destroy()
  }
}

test("shows the model's speed without a compose worker readout", async () => {
  expect(await frame()).toContain("Sonnet Anthropic · high · fast")
})

test("keeps the speed with the session model, ahead of the worker readout", async () => {
  expect(await frame({ model: "Haiku", provider: "Anthropic" })).toContain(
    "Sonnet Anthropic · high · fast · Haiku Anthropic",
  )
})
