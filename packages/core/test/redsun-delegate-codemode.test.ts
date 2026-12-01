import { describe, expect } from "bun:test"
import { Agent } from "@opencode/core/agent"
import { App } from "@opencode/core/app"
import { Flag } from "@opencode/core/flag"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { Tool } from "@opencode/core/tool"
import { Effect, Schema } from "effect"
import { testEffect } from "./lib/effect"
import { codeModeListings } from "./lib/tool"
import { makePluginTestLayer } from "./plugin/fixture"

const it = testEffect(makePluginTestLayer(undefined, undefined, [App.node.replace(App.layer({ channel: "dev" }))]))

describe("delegated Code Mode tools", () => {
  it.effect("keeps builtins direct without pulling namespaced custom tools out of execute", () =>
    Effect.gen(function* () {
      expect(yield* Flag.enabled("full_codemode")).toBe(true)
      const tools = yield* Tool.Service
      const builtins = ["read", "edit", "write", "patch", "shell", "websearch"]
      // Model the full_codemode registrations without invoking filesystem, shell or search services.
      yield* tools.transform((editor) => {
        for (const name of [...builtins, "glob", "grep", "webfetch"])
          editor.add({
            name,
            description: `Run ${name}`,
            options: { codemode: builtins.includes(name) ? { pinned: true } : false },
            input: Schema.Struct({}),
            output: Schema.String,
            execute: () => Effect.succeed({ output: name }),
          })
        editor.add({
          name: "read",
          description: "Read from a custom service",
          options: { namespace: "custom", codemode: true },
          input: Schema.Struct({}),
          output: Schema.String,
          execute: () => Effect.succeed({ output: "custom read" }),
        })
      })

      const native = yield* tools.snapshot()
      expect(native.definitions.map((tool) => tool.name).sort()).toEqual(["execute", "glob", "grep", "webfetch"])
      expect(
        codeModeListings(native.codeModeCatalog!)
          .map((tool) => tool.path)
          .sort(),
      ).toEqual([...builtins, "custom.read"].sort())

      const host = yield* PluginHost.make(yield* Plugin.Service, "test")
      const agents = yield* Agent.Service
      yield* agents.transform((editor) =>
        editor.update(Agent.ID.make("delegate-test"), (agent) => {
          agent.mode = "primary"
        }),
      )
      const session = yield* host.session.create({ title: "delegated Code Mode" })
      const binding = yield* host.delegate.tools.bind({
        sessionID: session.id,
        agent: "delegate-test",
        messageID: "msg_delegate_codemode",
      })
      expect(binding.definitions.map((tool) => tool.name).sort()).toEqual(
        [...builtins, "glob", "grep", "webfetch", "execute"].sort(),
      )
      expect(binding.codeMode?.summary).toMatchObject({
        total: 1,
        namespaces: [{ name: "custom", tools: ["custom.read"] }],
      })
      for (const name of builtins)
        expect(
          yield* Effect.promise(() =>
            binding.execute({ name, args: {}, callID: `call_${name}`, signal: new AbortController().signal }),
          ),
        ).toMatchObject({
          output: name,
        })
      const executed = yield* Effect.promise(() =>
        binding.execute({
          name: "execute",
          args: { code: "return await tools.custom.read({})" },
          callID: "call_custom",
          signal: new AbortController().signal,
        }),
      )
      expect(executed.output).toMatchObject({
        output: "custom read",
        toolCalls: [{ tool: "custom.read", status: "completed" }],
      })
    }),
  )
})
