import { createTestRenderer, type TestRendererSetup } from "@opentui/core/testing"
import { Effect, FileSystem } from "effect"
import path from "node:path"
import { Global } from "@opencode/util/global"
import type { TuiInput } from "../../src/app"
import { takeDraft } from "../../src/component/prompt/draft-stash"
import type { Config } from "../../src/config"
import { tmpdir } from "./fixture"
import { createEventStream, createFetch, type FetchHandler } from "./tui-client"

export async function createAppFixture(
  input: {
    width?: number
    height?: number
    targetFps?: number
    maxFps?: number
    reconnectDelay?: number
    state?: string
    config?: Config.Info
    configDirectory?: string
    configService?: Config.Interface
    args?: TuiInput["args"]
    plugins?: TuiInput["plugins"]
    fetch?: FetchHandler
    service?: TuiInput["server"]["service"]
    // A renderer whose owner already set up its terminal, such as the simulation renderer.
    setup?: TestRendererSetup
  } = {},
) {
  const { run } = await import("../../src/app")
  // An unmounting prompt stashes its draft process-wide, and tests may read it after their app ends, so it
  // is dropped here: a new app's home prompt must not start with the text a previous test left behind.
  takeDraft(undefined)
  const root = await tmpdir()
  const setup =
    input.setup ??
    (await createTestRenderer({
      width: input.width ?? 100,
      height: input.height ?? 30,
      kittyKeyboard: true,
      targetFps: input.targetFps ?? 60,
      ...(input.maxFps === undefined ? {} : { maxFps: input.maxFps }),
    }))
  if (!input.setup) await setup.renderer.setupTerminal()
  setup.renderer.start()
  const ready = Promise.withResolvers<void>()
  const events = createEventStream()
  const calls = createFetch(input.fetch, events)
  // Updates apply to a copy, as a config file would, so preference writes persist for the rest of the test.
  // Redsun's tests run on its own default theme and the current designs; the experimental
  // new-designs flag is off unless a test turns it on.
  let config: Config.Info = structuredClone(input.config ?? { animations: false })
  const server = Bun.serve({ port: 0, fetch: (request) => calls.fetch(request) })
  const task = Effect.runPromise(
    run({
      app: { name: "test", version: "test", channel: "test" },
      server: { endpoint: { url: server.url.toString() }, service: input.service },
      config: input.configService ?? {
        get: async () => config,
        update: async (mutate) => {
          const next = structuredClone(config)
          mutate(next)
          config = next
          return next
        },
      },
      packages: { prepare: async () => ({ directory: "" }) },
      plugins: input.plugins,
      terminalHandoff: async () => ({ renderer: setup.renderer, mode: "dark", complete: ready.resolve }),
      args: input.args ?? {},
      reconnectDelay: input.reconnectDelay,
      log: () => {},
    }).pipe(
      Effect.provide(
        Global.layerWith({
          home: path.join(root.path, "home"),
          data: path.join(root.path, "data"),
          cache: path.join(root.path, "cache"),
          config: input.configDirectory ?? path.join(root.path, "config"),
          state: input.state ?? path.join(root.path, "state"),
          bin: path.join(root.path, "cache", "bin"),
          log: path.join(root.path, "data", "log"),
          repos: path.join(root.path, "data", "repos"),
          tmp: path.join(root.path, "tmp"),
        }),
      ),
      Effect.provide(FileSystem.layerNoop({})),
    ),
  )
  const dispose = async () => {
    try {
      if (!setup.renderer.isDestroyed) setup.renderer.destroy()
      await task
    } finally {
      await server.stop()
      await root[Symbol.asyncDispose]()
    }
  }
  // Frame waits count passes, and the renderer already ticks. Before the app's first frame, run() is still fetching the
  // location and scanning plugins, which can outlast a whole wait on a loaded runner.
  await Promise.race([ready.promise, task]).catch(async (error) => {
    await dispose().catch(() => {})
    throw error
  })
  return {
    ...setup,
    events,
    config: () => config,
    ready: ready.promise,
    [Symbol.asyncDispose]: dispose,
  }
}
