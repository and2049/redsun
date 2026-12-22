import { describe, expect, it } from "bun:test"
import { AI } from "@opencode/ai/effect"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { CodeModeAgents } from "@opencode/core/codemode/agents"
import { CodeModeRepl } from "@opencode/core/codemode/repl"
import { Config } from "@opencode/core/config"
import { Flag } from "@opencode/core/flag"
import { Form } from "@opencode/core/form"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { Model } from "@opencode/core/model"
import { Permission } from "@opencode/core/permission"
import { RedsunWorkerModel } from "@opencode/core/plugin/redsun/worker-model"
import { Session } from "@opencode/core/session"
import { SessionContext } from "@opencode/core/session/context"
import { Skill } from "@opencode/core/skill"
import { CodeModeAgentsPlugin } from "@opencode/core/tool/plugin/codemode-agents"
import { Effect, Layer, Ref } from "effect"
import { host } from "./plugin/host"

const ref = Model.Ref.parse
const parentID = Session.ID.create()
const configured = ref("openai/configured")
const override = ref("anthropic/session#high")
const explicit = ref("openai/explicit")
const parentModel = ref("openai/parent")

const run = (input: { stored?: string; agentModel?: Model.Ref; agent?: string; model?: string }) => {
  const created: Parameters<Session.Interface["create"]>[0][] = []
  const reads: string[] = []
  const catalog = [configured, override, explicit, parentModel].map((model) => ({
    ...model,
    variants: [{ id: "high" }],
  })) as unknown as Model.Info[]
  const kv = new Map<string, unknown>()
  if (input.stored !== undefined) kv.set(RedsunWorkerModel.key(parentID), { model: input.stored })
  const services = Layer.mergeAll(
    Layer.effect(
      CodeModeAgents.Service,
      Effect.map(Ref.make<CodeModeAgents.Implementation | undefined>(undefined), (current) =>
        CodeModeAgents.Service.of({
          register: (implementation) => Ref.set(current, implementation),
          current: Ref.get(current),
        }),
      ),
    ),
    Layer.succeed(Job.Service, {} as unknown as Job.Interface),
    Layer.succeed(CodeModeRepl.Service, {} as unknown as CodeModeRepl.Interface),
    Config.testLayer(),
    Layer.succeed(Flag.Service, {
      enabled: () => Effect.succeed(true),
      current: () => ({ subagent_join: { enabled: false } }),
    } as unknown as Flag.Interface),
    Layer.succeed(Agent.Service, {
      resolve: (id) => Effect.succeed({ id, mode: "subagent", model: input.agentModel }),
    } as Agent.Interface),
    Layer.succeed(Session.Service, {
      get: () => Effect.succeed({ id: parentID, model: parentModel }),
      create: (request: Parameters<Session.Interface["create"]>[0]) =>
        Effect.sync(() => {
          created.push(request)
          return { id: request.id }
        }),
      prompt: () => Effect.void,
      resume: () => Effect.void,
      interrupt: () => Effect.void,
      messages: () => Effect.succeed([]),
    } as unknown as Session.Interface),
    Layer.succeed(Permission.Service, { assert: () => Effect.void } as unknown as Permission.Interface),
    Layer.succeed(Model.Service, {
      get: (providerID, modelID) =>
        Effect.succeed(catalog.find((model) => model.providerID === providerID && model.id === modelID)),
      available: () => Effect.succeed(catalog),
    } satisfies Partial<Model.Interface> as unknown as Model.Interface),
    Layer.succeed(KV.Service, {
      get: (key) =>
        Effect.sync(() => {
          reads.push(key)
          return kv.get(key) as never
        }),
      set: (key, value) => Effect.sync(() => void kv.set(key, value)),
      remove: (key) => Effect.sync(() => void kv.delete(key)),
      scan: () => Effect.succeed({ entries: [] }),
    }),
    Layer.succeed(Form.Service, {
      ask: () => Effect.die("A configured worker must not open the model picker"),
    } as unknown as Form.Interface),
    Layer.succeed(Skill.Service, { transform: () => Effect.void } as unknown as Skill.Interface),
    Layer.succeed(SessionContext.Service, {} as unknown as SessionContext.Interface),
    Layer.succeed(AI.Service, {} as unknown as AI.Interface),
    Layer.succeed(Bus.Service, {} as unknown as Bus.Interface),
  )
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* CodeModeAgentsPlugin.Plugin.effect(
        host({
          tool: {
            transform: () => Effect.succeed({ dispose: Effect.void }),
            reload: () => Effect.void,
            list: () => Effect.succeed([]),
            hook: () => Effect.succeed({ dispose: Effect.void }),
          },
          session: { hook: () => Effect.succeed({ dispose: Effect.void }) },
        }),
      )
      const registry = yield* CodeModeAgents.Service
      const adapter = yield* registry.current
      if (adapter === undefined) throw new Error("Code Mode agent adapter was not registered")
      yield* adapter.agent.start({ prompt: "Do the task", agent: input.agent ?? "worker", model: input.model }, {
        sessionID: parentID,
      } as Parameters<CodeModeAgents.Implementation["agent"]["start"]>[1])
      return { created, reads }
    }).pipe(Effect.provide(services), Effect.scoped),
  )
}

describe("Code Mode worker model routing", () => {
  it("uses the parent session's worker override, including its variant, instead of the configured model", async () => {
    const result = await run({ stored: "anthropic/session#high", agentModel: configured })
    expect(result.created).toHaveLength(1)
    expect(result.created[0]).toMatchObject({ parentID, agent: "worker", model: override })
    expect(result.reads).toContain(RedsunWorkerModel.key(parentID))
  })

  it("lets an explicit agent() model override the session choice without reading it", async () => {
    const result = await run({
      stored: "anthropic/session#high",
      agentModel: configured,
      model: "openai/explicit",
    })
    expect(result.created).toHaveLength(1)
    expect(result.created[0]?.model).toEqual(explicit)
    expect(result.reads).toEqual([])
  })

  it("runs a worker with only a session choice without opening the model picker", async () => {
    const result = await run({ stored: "anthropic/session#high" })
    expect(result.created).toHaveLength(1)
    expect(result.created[0]?.model).toEqual(override)
  })

  it("uses a configured worker model when the stored override is unavailable", async () => {
    const result = await run({ stored: "anthropic/removed", agentModel: configured })
    expect(result.created).toHaveLength(1)
    expect(result.created[0]?.model).toEqual(configured)
  })

  it("preserves parent model inheritance for an unconfigured general subagent", async () => {
    const result = await run({ agent: "general" })
    expect(result.created).toHaveLength(1)
    expect(result.created[0]?.model).toEqual(parentModel)
  })
})
