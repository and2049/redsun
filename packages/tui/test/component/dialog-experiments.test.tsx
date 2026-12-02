/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { experiments } from "../../src/component/dialog-experiments"
import { ConfigProvider, useNewDesigns, useSessionFindExperiment } from "../../src/config"
import { tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

// The dialog reads an unset experiment from the registry's default; the feature reads its accessor.
test("an unset experiment shows in the dialog as the state its accessor reports", async () => {
  await using temporary = await tmpdir()
  const accessors: Record<string, () => boolean> = {}
  function Probe() {
    accessors["new-designs"] = useNewDesigns()
    accessors["session-find"] = useSessionFindExperiment()
    return null
  }
  const app = await testRender(() => (
    <TestTuiContexts paths={{ state: temporary.path }}>
      <ConfigProvider config={createTuiResolvedConfig({})}>
        <Probe />
      </ConfigProvider>
    </TestTuiContexts>
  ))
  try {
    for (const [id, enabled] of Object.entries(accessors)) {
      const entry = experiments.find((experiment) => experiment.id === id)
      expect(entry, id).toBeDefined()
      expect(entry?.default ?? false, id).toBe(enabled())
    }
  } finally {
    app.renderer.destroy()
  }
})
