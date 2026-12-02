import { expect, test } from "bun:test"
import { createAppFixture } from "./fixture/app"

// The prompt stashes its draft in a process-wide map when it unmounts. An app that ends must not
// leave it for the next one, or a test's home prompt starts with another test's text.
test("an app's home draft does not reach the next app in the process", async () => {
  {
    await using first = await createAppFixture()
    await first.ready
    await first.waitForFrame((frame) => frame.includes("commands"))
    await first.mockInput.typeText("left behind")
    await first.waitFor(() => first.renderer.currentFocusedEditor?.plainText === "left behind")
  }
  await using second = await createAppFixture()
  await second.ready
  await second.waitForFrame((frame) => frame.includes("commands"))
  expect(second.renderer.currentFocusedEditor?.plainText).toBe("")
})
