import { createTestRenderer } from "@opentui/core/testing"
import type { ProgramStatus } from "@opentui/core"
import { expect, test } from "bun:test"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"

const session = {
  id: "ses_program_status",
  title: "Fix build",
  projectID: "proj_test",
  location: { directory },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

async function start(input: { running: boolean; permissions?: unknown[] }) {
  const setup = await createTestRenderer({ width: 100, height: 30, kittyKeyboard: true })
  await setup.renderer.setupTerminal()
  const root: ProgramStatus[] = []
  setup.renderer.setProgramStatus = (status) => {
    if (status.state === "clear" || status.id === undefined) root.push(status)
    return true
  }
  const app = await createAppFixture({
    setup,
    args: { sessionID: session.id },
    fetch: async (url) => {
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === "/api/session/active")
        return json({ data: input.running ? { [session.id]: { type: "running" } } : {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: [] })
      if (url.pathname === `/api/session/${session.id}/permission`) return json({ data: input.permissions ?? [] })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [], cursor: {} })
    },
  })
  let seq = 0
  const execution = (type: "started" | "succeeded") =>
    app.events.emit({
      id: `evt_${++seq}`,
      created: seq,
      type: `session.execution.${type}`,
      durable: { aggregateID: session.id, seq, version: 1 },
      data: { sessionID: session.id },
    })
  const reaches = (state: ProgramStatus["state"]) => app.waitForFrame(() => root.at(-1)?.state === state)
  return { app, root, execution, reaches }
}

test("reports the viewed session as working, then as done only when its turn ends out of sight", async () => {
  const { app, root, execution, reaches } = await start({ running: true })
  await using _app = app
  await reaches("working")
  expect(root.at(-1)).toEqual({ state: "working", app: "redsun", title: "Fix build" })

  // Nothing says the terminal is out of sight, so a finished turn is not news.
  execution("succeeded")
  await reaches("idle")

  app.renderer.emit("blur")
  execution("started")
  await reaches("working")
  execution("succeeded")
  await reaches("done")
  expect(root.at(-1)).toEqual({ state: "done", app: "redsun", title: "Fix build" })

  app.renderer.emit("focus")
  await reaches("idle")
}, 30000)

test("reports a pending permission as blocked", async () => {
  const { app, root, reaches } = await start({
    running: true,
    permissions: [
      {
        id: "per_program_status",
        sessionID: session.id,
        action: "shell",
        resources: ["ls"],
      },
    ],
  })
  await using _app = app
  await reaches("blocked")
  expect(root.at(-1)).toEqual({
    state: "blocked",
    kind: "permission",
    app: "redsun",
    title: "Fix build",
    message: "Permission needs input",
  })
}, 30000)
