import { expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Agent } from "@opencode/core/agent"
import { Config } from "@opencode/core/config"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Location } from "@opencode/core/location"
import { Mcp } from "@opencode/core/mcp/index"
import { ModelsDev } from "@opencode/core/models-dev"
import { Plugin } from "@opencode/core/plugin"
import { PluginInternal } from "@opencode/core/plugin/internal"
import { RedsunMultiedit } from "@opencode/core/plugin/redsun/multiedit"
import { Session } from "@opencode/core/session"
import { SessionMessage } from "@opencode/core/session/message"
import { Tool } from "@opencode/core/tool"
import { tempLocationLayer } from "./fixture/location"
import { emptyMcpLayer } from "./fixture/mcp"
import { testEffect } from "./lib/effect"

// Hooks run in registration order, so the order of `PluginInternal`'s lists is behavior. These
// cases activate the real plugins in that order and drive the real `snapshot.execute`.

const PLAN = "opencode.plan"
const FOLD = "redsun.tool.multiedit.legacy-fold"
const REPAIR = "opencode.tool.input.repair"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([PluginInternal.requirements, Plugin.node]), [
    Location.node.replace(tempLocationLayer),
    ModelsDev.node.replace(
      Layer.succeed(
        ModelsDev.Service,
        ModelsDev.Service.of({
          get: () => Effect.succeed([]),
          refresh: () => Effect.void,
        }),
      ),
    ),
    Mcp.node.replace(emptyMcpLayer),
    Config.node.replace(Config.testLayer()),
  ]),
)

const call = (agent: string, name: string, input: unknown) => ({
  sessionID: Session.ID.make("ses_order"),
  agent: Agent.ID.make(agent),
  messageID: SessionMessage.ID.make("msg_order"),
  call: { type: "tool-call" as const, id: "call-order", name, input },
})

const production = Effect.gen(function* () {
  const internal = yield* PluginInternal.list()
  return [...internal.pre, ...internal.post]
})

const activate = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
  const plugins = yield* Plugin.Service
  const selected = (yield* production).filter((plugin) => ids.includes(plugin.id))
  expect(selected.map((plugin) => plugin.id).toSorted()).toEqual([...ids].toSorted())
  yield* plugins.activate(selected)
})

const fixture = Effect.fnUntraced(function* (name: string, input: Schema.Codec<any, any>, seen: unknown[]) {
  const registry = yield* Tool.Service
  yield* registry.transform((draft) =>
    draft.add({
      name,
      description: "Order fixture",
      options: { codemode: false },
      input,
      execute: (received: unknown) => Effect.sync(() => (seen.push(received), { content: "ran" })),
    }),
  )
  return yield* registry.snapshot()
})

it.live("plan mode refuses shell under every name the repair hook resolves to it", () =>
  Effect.gen(function* () {
    yield* activate([PLAN, FOLD, REPAIR])
    const seen: unknown[] = []
    const snapshot = yield* fixture("shell", Schema.Struct({ command: Schema.String }), seen)

    for (const name of ["shell", "bash", "Bash"]) {
      const exit = yield* snapshot.execute(call("plan", name, { command: "touch plan-mode" })).pipe(Effect.exit)
      expect(exit._tag, name).toBe("Failure")
      expect(JSON.stringify(exit), name).toContain("Cannot use shell in Plan mode")
    }
    expect(seen).toEqual([])

    yield* snapshot.execute(call("build", "bash", { command: "true" }))
    expect(seen).toEqual([{ command: "true" }])
  }),
)

it.live("the legacy multiedit fold still runs before the repair prunes its keys", () =>
  Effect.gen(function* () {
    yield* activate([PLAN, FOLD, REPAIR])
    const seen: unknown[] = []
    const snapshot = yield* fixture("multiedit", RedsunMultiedit.Input, seen)
    yield* snapshot.execute(call("build", "multiedit", { path: "a.ts", oldString: "a", newString: "b" }))
    expect(seen).toEqual([{ path: "a.ts", edits: [{ oldString: "a", newString: "b" }] }])
  }),
)

it.live("registers the fold, then the repair, ahead of every other hook, and Claude instructions last", () =>
  Effect.gen(function* () {
    const ids = (yield* production).map((plugin) => plugin.id)
    expect(ids.slice(0, 2)).toEqual([FOLD, REPAIR])
    expect(ids.at(-1)).toBe("redsun.claude-agent.instructions")
  }),
)
