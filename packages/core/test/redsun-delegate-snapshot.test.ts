import { describe, expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { App } from "@opencode/core/app"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Config } from "@opencode/core/config"
import { Flag } from "@opencode/core/flag"
import { Image } from "@opencode/core/image"
import { Permission } from "@opencode/core/permission"
import { PermissionPolicy } from "@opencode/core/permission/policy"
import { Tool } from "@opencode/core/tool"
import type { Context } from "@opencode/plugin/effect/plugin"
import { testEffect } from "./lib/effect"
import { imagePassthrough } from "./lib/image"
import { permissionLayer } from "./lib/permission"
import { registerToolPlugin } from "./lib/tool"

// The delegate host binds this partition: the six built-ins stay direct tools for the runtime
// while everything else the session offers rides the Code Mode catalog (delegate-host.ts).
const delegateDirect = new Set(["read", "edit", "write", "patch", "shell", "websearch"])

/** Registers `read` exactly the way `read.ts` does under `full_codemode`: pinned into the catalog by default. */
const mimicRead = {
  id: "test.mimic-read",
  effect: Effect.fn(function* (ctx: Context) {
    const flags = yield* Flag.Service
    yield* ctx.tool.transform((editor) =>
      editor.add({
        name: "read",
        description: "Mimics read.ts's flag-on registration.",
        options: flags.current().full_codemode.enabled
          ? { codemode: { pinned: true, description: "Read a file from the local filesystem." } }
          : { codemode: false },
        input: Schema.Struct({}),
        output: Schema.Struct({}),
        execute: () => Effect.die("unused"),
      }),
    )
  }),
}

const mimicToolNode = makeLocationNode({
  name: "test/mimic-read-tool",
  layer: Layer.effectDiscard(registerToolPlugin(mimicRead)),
  deps: [Tool.node, Flag.node],
})

const configLayer = Config.testLayer()
const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Tool.node, mimicToolNode, Flag.node]), [
    Config.node.replace(configLayer),
    App.node.replace(App.layer({ channel: "dev" })),
    Image.node.replace(imagePassthrough),
    Permission.node.replace(permissionLayer()),
  ]).pipe(Layer.provideMerge(configLayer)),
)

describe("delegated tool snapshot", () => {
  it.effect("keeps the delegate's direct tools out of the Code Mode catalog under the dev channel", () =>
    Effect.gen(function* () {
      expect(yield* Flag.enabled("full_codemode")).toBe(true)
      const tools = yield* Tool.Service

      const delegated = yield* tools.snapshot(PermissionPolicy.empty, { tools: { direct: delegateDirect } })
      expect(delegated.definitions.map((definition) => definition.name)).toEqual(["read", "execute"])
      expect(delegated.codeModeCatalog).toBeDefined()
      // `read` stays a direct tool, so the catalog does not carry it.
      expect(delegated.codeModeCatalog?.tools.some((item) => item.type === "tool" && item.name === "read")).toBe(
        false,
      )

      // Without the delegate partition, the same registration rides the catalog instead.
      const native = yield* tools.snapshot(PermissionPolicy.empty)
      expect(native.definitions.map((definition) => definition.name)).toEqual(["execute"])
      expect(native.codeModeCatalog?.tools.some((item) => item.type === "tool" && item.name === "read")).toBe(true)
    }),
  )
})
