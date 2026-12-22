export * as DelegateHost from "./delegate-host.js"

// REDSUN: the `ctx.delegate` plugin domain. Host capabilities a delegated runtime needs, exposed
// so a runtime plugin never imports core services.

import type {
  DelegateDomain,
  DelegatedCodeMode,
  DelegatedInstructionFile,
  DelegatedSystemPrompt,
  DelegatedToolBinding,
} from "@opencode/plugin/effect/delegate"
import path from "node:path"
import type { LanguageModelV3Usage } from "@ai-sdk/provider"
import type { Entry as ConfigEntry } from "@opencode/schema/config"
import { Cause, Effect, Exit, Option, Schema } from "effect"
import { Usage } from "@opencode/ai/effect"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Agent } from "./agent.js"
import { CodeModeCatalog } from "./codemode/catalog.js"
import { CodeModeInstructions } from "./codemode/instructions.js"
import { Config } from "./config.js"
import { Bus } from "./bus.js"
import { DelegatedRuntime } from "./delegate.js"
import { InstructionBuiltIns } from "./instructions/builtins.js"
import { InstructionDiscovery } from "./instruction-discovery.js"
import { Instructions } from "./instructions/index.js"
import { KV } from "./kv.js"
import { Location } from "./location.js"
import { Mcp } from "./mcp/index.js"
import { Permission } from "./permission.js"
import { PluginHooks } from "./plugin/hooks.js"
import { RedsunContextOptimizer } from "./plugin/redsun/context-optimizer.js"
import { RedsunProjectMemory } from "./plugin/redsun/project-memory.js"
import { Session } from "./session.js"
import { SessionEvent } from "./session/event.js"
import { SessionMessage } from "./session/message.js"
import { SessionSystemPrompt } from "./session/system-prompt.js"
import { SessionUsage } from "./session/usage.js"
import PROMPT_ANTHROPIC from "./plugin/system-prompt/anthropic.txt"
import { SessionSchema } from "./session/schema.js"
import { Skill } from "./skill.js"
import { Tool } from "./tool.js"
import { McpTool } from "./tool/mcp.js"

/** A correction typed into a decline, however deep the rejection wraps it. */
export const correctionFeedback = (error: unknown): string | undefined => {
  for (let node: unknown = error, depth = 0; node !== undefined && node !== null && depth < 4; depth++) {
    const candidate = node as { _tag?: unknown; feedback?: unknown; cause?: unknown; error?: unknown }
    if (candidate._tag === "Permission.CorrectedError" && typeof candidate.feedback === "string")
      return candidate.feedback
    node = candidate.cause ?? candidate.error
  }
  return undefined
}

const decodeCatalog = Schema.decodeUnknownOption(CodeModeCatalog.Catalog)

/** Code Mode's catalog as a delegated runtime consumes it. */
export const codeMode = (inventory: CodeModeCatalog.Inventory): DelegatedCodeMode => {
  const catalog = CodeModeCatalog.build(inventory)
  return {
    summary: catalog,
    render: () => CodeModeInstructions.render(catalog),
    // A runtime may hold a catalog an earlier build stored; one that no longer decodes is restated whole.
    update: (previous) =>
      Option.match(decodeCatalog(previous), {
        onNone: () => CodeModeInstructions.render(catalog),
        onSome: (stored) => CodeModeInstructions.update(stored, catalog),
      }),
  }
}

/** Registered names of connected MCP tools exposed directly rather than through Code Mode. */
export const directNames = (connected: readonly Mcp.Tool[]): ReadonlySet<string> =>
  new Set(connected.filter((tool) => tool.codemode === false).map((tool) => McpTool.name(tool.server, tool.name)))

/** What the model reads for a declined host tool call; the text native steps record for it. */
export const DECLINED = "The user declined this tool call"

// Delegated bindings lack full Code Mode file services; keep host built-ins directly callable even with full_codemode.
const DELEGATE_DIRECT = new Set(["read", "edit", "write", "patch", "shell", "websearch"])

/**
 * Binds a tool snapshot to one turn's attribution. A plain decline arrives as a message-less
 * `DeclinedError` defect (see `Permission.assert`); a runtime relays a rejection's message to its
 * agent, so it rejects with the declined text instead of an empty error.
 */
export const bindSnapshot = (
  snapshot: Tool.Snapshot,
  input: {
    readonly sessionID: SessionSchema.ID
    readonly agent: Agent.ID
    readonly messageID: SessionMessage.ID
    readonly direct: ReadonlySet<string>
  },
): DelegatedToolBinding => ({
  definitions: snapshot.definitions,
  direct: input.direct,
  ...(snapshot.codeModeCatalog ? { codeMode: codeMode(snapshot.codeModeCatalog) } : {}),
  execute: ({ name, args, callID, allowed, signal }) =>
    Effect.runPromise(
      snapshot
        .execute({
          sessionID: input.sessionID,
          agent: input.agent,
          messageID: input.messageID,
          call: { type: "tool-call", id: callID, name, input: args } as never,
          ...(allowed === undefined
            ? {}
            : {
                definitions: new Map(
                  snapshot.definitions.filter((item) => allowed.has(item.name)).map((item) => [item.name, item]),
                ),
              }),
        })
        .pipe(
          Effect.catchDefect((defect) =>
            Effect.die(defect instanceof Permission.DeclinedError ? new Error(DECLINED) : defect),
          ),
        ),
      { signal },
    ),
})

/**
 * Instruction files as a delegated runtime receives them: each bounded to the configured size,
 * and project memory carrying its maintenance policy, which the API path adds as a system part.
 */
export const instructionFiles = (
  files: readonly DelegatedInstructionFile[],
  input: { readonly project: string; readonly maxChars: number },
): DelegatedInstructionFile[] => {
  const memory = path.join(input.project, RedsunProjectMemory.RELATIVE_PATH)
  return files.map((file) => {
    const content = RedsunContextOptimizer.boundInstructionContent(file.path, file.content, input.maxChars)
    return { path: file.path, content: file.path === memory ? `${RedsunProjectMemory.POLICY}\n\n${content}` : content }
  })
}

/**
 * The base prompt of a delegated session as a native agent would get it: the agent's own prompt,
 * or the host's base prompt with guidance for the served tools plus the note native Anthropic
 * requests append (`OptimizePlugin.AnthropicPlugin`, skipped for a custom prompt there too).
 */
export const systemPrompt = (
  agent: { readonly system?: string },
  tools: readonly string[],
): DelegatedSystemPrompt["static"] =>
  agent.system
    ? [agent.system]
    : [`${SessionSystemPrompt.make([...tools])}\n\n${SessionSystemPrompt.render(PROMPT_ANTHROPIC, [...tools])}`]

/** The environment and date builtins rendered as their initial text, in source order. */
export const renderBuiltins = (list: Instructions.List) =>
  Instructions.read(list).pipe(
    Effect.map((observed) =>
      observed.flatMap(({ key, value }) => {
        if (typeof value === "object" && value !== null && "_tag" in value) return []
        const text = list.find((source) => source.key === key)?.initial(value)
        return text === undefined ? [] : [text]
      }),
    ),
  )

/**
 * Services the delegate domain acquires optionally. They are not guaranteed to be in the plugin
 * host's graph otherwise, so `PluginHost.requirements` includes this group; the optional
 * acquisition keeps hand-built harnesses (which lack them) constructible.
 */
/** A runtime's live usage, normalized as its stream's `finish` usage is so the two agree. */
export const liveTokens = (usage: LanguageModelV3Usage) =>
  SessionUsage.tokens(
    Usage.make({
      nonCachedInputTokens: usage.inputTokens.noCache,
      cacheReadInputTokens: usage.inputTokens.cacheRead,
      cacheWriteInputTokens: usage.inputTokens.cacheWrite,
      outputTokens: usage.outputTokens.total,
      reasoningTokens: usage.outputTokens.reasoning,
    }),
  )

/** The highest-priority document's value at `key` (a top-level key, or a path to a nested field). */
export const configValue = (entries: readonly ConfigEntry[], key: string | readonly string[]): unknown => {
  const path = typeof key === "string" ? [key] : key
  const at = (entry: ConfigEntry) =>
    entry.type !== "document"
      ? undefined
      : path.reduce<unknown>(
          (value, part) =>
            value !== null && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined,
          entry.info,
        )
  for (let index = entries.length - 1; index >= 0; index--) {
    const value = at(entries[index]!)
    if (value !== undefined) return value
  }
  return undefined
}

export const requirements = LayerNode.group([
  Global.node,
  Config.node,
  InstructionDiscovery.node,
  InstructionBuiltIns.node,
])

export const make = Effect.gen(function* () {
  const delegates = yield* DelegatedRuntime.Service
  const hooks = yield* PluginHooks.Service
  const kv = yield* KV.Service
  const permission = yield* Permission.Service
  const agents = yield* Agent.Service
  const sessions = yield* Session.Service
  const tools = yield* Tool.Service
  const mcp = yield* Mcp.Service
  // Optional so every PluginHost stays constructible without them (standalone harnesses); the
  // instance graph always provides both.
  const config = Option.getOrUndefined(yield* Effect.serviceOption(Config.Service))
  const discovery = Option.getOrUndefined(yield* Effect.serviceOption(InstructionDiscovery.Service))
  const builtins = Option.getOrUndefined(yield* Effect.serviceOption(InstructionBuiltIns.Service))
  const location = yield* Location.Service
  const skills = yield* Skill.Service
  const bus = yield* Bus.Service
  // A runtime calls back from its own process boundary (an MCP request), on a fiber that carries
  // no ambient Location. A form a host tool raises there must still be enveloped with this location,
  // as it is when a native tool asks inside the turn: the client keeps it only then.
  const located = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideService(effect, Location.Service, location)
  const missing = (name: string) => Effect.die(new Error(`${name} is not available to this plugin host.`))

  const check = (input: Parameters<DelegateDomain["permission"]["assert"]>[0]) => ({
    action: input.action,
    resources: [...input.resources],
    sessionID: SessionSchema.ID.make(input.sessionID),
    ...(input.agent ? { agent: Agent.ID.make(input.agent) } : {}),
    ...(input.metadata ? { metadata: input.metadata } : {}),
  })

  const domain: DelegateDomain = {
    register: (runtime) =>
      Effect.gen(function* () {
        const registered = yield* delegates.transform((editor) => editor.add(runtime))
        const tagged = yield* hooks.register("session", "model.request", DelegatedRuntime.tagRequest, {
          providerID: runtime.providerID,
        })
        return { dispose: Effect.andThen(tagged.dispose, registered.dispose) }
      }),
    owns: delegates.owns,
    config: (key) =>
      config ? config.entries().pipe(Effect.map((entries) => configValue(entries, key))) : missing("Config"),
    storage: (runtimeID) => {
      const prefix = `redsun.${runtimeID}`
      return {
        get: (key) => kv.get(prefix + key),
        set: (key, value) => kv.set(prefix + key, value),
        remove: (key) => kv.remove(prefix + key),
      }
    },
    permission: {
      assert: (input) =>
        Effect.gen(function* () {
          const exit = yield* Effect.exit(
            permission.assert({ ...check(input), ...(input.save ? { save: [...input.save] } : {}) }),
          )
          if (Exit.isSuccess(exit)) return { ok: true as const }
          if (Cause.hasInterruptsOnly(exit.cause)) return yield* Effect.interrupt
          const feedback = correctionFeedback(Cause.squash(exit.cause))
          return feedback === undefined ? { ok: false as const } : { ok: false as const, feedback }
        }),
      mode: permission.mode,
    },
    tools: {
      bind: (input) =>
        Effect.gen(function* () {
          const sessionID = SessionSchema.ID.make(input.sessionID)
          const agent = Agent.ID.make(input.agent)
          const session = yield* sessions
            .get(sessionID)
            .pipe(Effect.mapError(() => new Error(`Session not found: ${sessionID}`)))
          const info = yield* agents.get(agent)
          if (!info) return yield* Effect.fail(new Error(`Agent is no longer available: ${agent}`))
          const snapshot = yield* tools.snapshot(
            Permission.Policy.fromRules(info.permissions, session.permissions ?? []),
            { tools: { direct: DELEGATE_DIRECT } },
          )
          return bindSnapshot(
            { ...snapshot, execute: (input) => located(snapshot.execute(input)) },
            {
              sessionID,
              agent,
              messageID: SessionMessage.ID.make(input.messageID),
              direct: directNames(yield* mcp.tools()),
            },
          )
        }),
    },
    context: {
      instructions: () =>
        Effect.gen(function* () {
          if (!discovery) return yield* missing("InstructionDiscovery")
          const listed = yield* discovery.list()
          if (!Array.isArray(listed)) return undefined
          const entries = config ? yield* config.entries() : []
          return instructionFiles(listed, {
            project: location.project.directory,
            maxChars: RedsunContextOptimizer.instructionMaxChars(entries),
          })
        }),
      skills: (input) =>
        Effect.gen(function* () {
          const agent = yield* agents.get(Agent.ID.make(input.agent))
          if (!agent) return []
          const candidates = Skill.available(
            yield* skills.list(),
            Permission.Policy.fromRules(agent.permissions),
          ).filter((skill) => skill.description !== undefined && skill.autoinvoke !== false)
          const decisions = yield* Effect.forEach(candidates, (skill) =>
            permission
              .inspect({
                action: "skill",
                resources: [skill.id],
                sessionID: SessionSchema.ID.make(input.sessionID),
                agent: agent.id,
              })
              .pipe(
                Effect.orDie,
                Effect.map((result) => ({ skill, result })),
              ),
          )
          return decisions
            .filter(({ result }) => result.effect !== "deny")
            .map(({ skill }) => ({ id: skill.id, name: skill.name, description: skill.description! }))
        }),
      system: (input) =>
        Effect.gen(function* () {
          const info = yield* agents.get(Agent.ID.make(input.agent))
          if (!info) return yield* Effect.fail(new Error(`Agent is no longer available: ${input.agent}`))
          const dynamic = builtins ? yield* renderBuiltins(yield* builtins.load()) : []
          return { static: systemPrompt(info, input.tools), dynamic }
        }),
    },
    transcript: {
      usage: (input) =>
        bus
          .publish(SessionEvent.Step.Usage, {
            sessionID: SessionSchema.ID.make(input.sessionID),
            assistantMessageID: SessionMessage.ID.make(input.messageID),
            tokens: liveTokens(input.usage),
            ...(input.native === undefined ? {} : { native: input.native }),
          })
          .pipe(Effect.asVoid),
      notice: (input) =>
        bus
          .publish(SessionEvent.Synthetic, {
            sessionID: SessionSchema.ID.make(input.sessionID),
            text: input.text,
            ...(input.description === undefined ? {} : { description: input.description }),
            ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
          })
          .pipe(Effect.asVoid),
    },
  }
  return domain
})
