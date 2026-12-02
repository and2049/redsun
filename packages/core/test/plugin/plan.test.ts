import { describe, expect } from "bun:test"
import { ToolFailure } from "@opencode/ai/effect"
import { Effect, Types } from "effect"
import type { ToolHooks } from "@opencode/plugin/effect/tool"
import { Agent } from "@opencode/core/agent"
import { Location } from "@opencode/core/location"
import { PlanPlugin } from "@opencode/core/plugin/plan"
import { Permission } from "@opencode/core/permission"
import { Session } from "@opencode/core/session"
import { SessionMessage } from "@opencode/core/session/message"
import { AbsolutePath } from "@opencode/core/schema"
import { Tool } from "@opencode/schema/tool"
import { Global } from "@opencode/util/global"
import path from "node:path"
import { it } from "../lib/effect"
import { location } from "../fixture/location"
import { host } from "./host"

const sessionID = Session.ID.make("ses_plan_test")
const plan = Agent.ID.make("plan")
const build = Agent.ID.make("build")

const WORKTREE = AbsolutePath.make(process.platform === "win32" ? "C:\\repo" : "/repo")
// REDSUN: the plan directory is per-project when a repository exists, global otherwise.
const planDirectory = path.join(WORKTREE, ".redsun", "plans")
const globalPlanDirectory = path.join(Global.Path.data, "plans")

type BeforeHook = (input: {
  tool: string
  agent: Agent.ID
  input: unknown
}) => Effect.Effect<void, { readonly message: string }>

const run = Effect.fnUntraced(function* (repo = true) {
  let beforeHook: BeforeHook | undefined
  let afterHook: ((input: ToolHooks["execute.after"]) => Effect.Effect<void>) | undefined
  const defaults = Agent.Info.default(plan)
  const planAgent: Types.DeepMutable<Agent.Info> = {
    ...defaults,
    permissions: [...defaults.permissions],
  } satisfies Types.DeepMutable<Agent.Info>
  yield* PlanPlugin.Plugin.effect(
    host({
      agent: {
        get: () => Effect.die("unused agent.get"),
        list: () => Effect.die("unused agent.list"),
        reload: () => Effect.die("unused agent.reload"),
        transform: (callback) => {
          callback({
            list: () => [planAgent],
            get: (id) => (id === plan ? planAgent : undefined),
            default: () => {},
            update: (id, update) => {
              if (id === plan) update(planAgent)
            },
            remove: () => {},
          })
          return Effect.succeed({ dispose: Effect.void })
        },
      },
      tool: {
        transform: () => Effect.die("unused tool.transform"),
        reload: () => Effect.die("unused tool.reload"),
        list: () => Effect.die("unused tool.list"),
        hook: (name, callback) => {
          // Hook names and callbacks are correlated, but TypeScript does not narrow this generic registration API.
          // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
          if (name === "execute.before") beforeHook = callback as unknown as BeforeHook
          if (name === "execute.after") {
            // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
            afterHook = callback as unknown as (input: ToolHooks["execute.after"]) => Effect.Effect<void>
          }
          return Effect.succeed({ dispose: Effect.void })
        },
      },
    }),
  ).pipe(
    Effect.provideService(
      Location.Service,
      Location.Service.of(
        location(Location.Ref.make({ directory: WORKTREE }), {
          vcs: repo ? { type: "git", store: AbsolutePath.make(`${WORKTREE}/.git`) } : undefined,
        }),
      ),
    ),
  )
  if (!beforeHook) return yield* Effect.die("plan plugin did not register an execute.before hook")
  if (!afterHook) return yield* Effect.die("plan plugin did not register an execute.after hook")
  return { beforeHook, afterHook, planAgent }
})

type ToolErrorEvent = Extract<ToolHooks["execute.after"], { readonly status: "error" }>

const toolError = (tool: "edit" | "write" | "patch", error: Tool.Error): ToolErrorEvent => ({
  tool,
  codemode: false,
  input: {},
  sessionID,
  agent: plan,
  messageID: SessionMessage.ID.make("msg_plan_tool"),
  id: Tool.CallID.make("call_plan_tool"),
  status: "error",
  error,
})

describe("plan plugin instructions", () => {
  it.effect("gives the plan agent its own enter and leave texts without replacing its prompt", () =>
    Effect.gen(function* () {
      const { planAgent } = yield* run()
      expect(planAgent.system).toBeUndefined()
      const instructions = planAgent.instructions
      if (typeof instructions !== "object") return yield* Effect.die("expected selected and unselected instructions")
      expect(instructions.selected).toContain("You are in Plan mode")
      expect(instructions.selected).toContain(
        "Do not create or update plan files unless the user explicitly asks you to",
      )
      expect(instructions.selected).toContain(planDirectory)
      expect(instructions.selected).toContain("Do not modify any other files")
      expect(instructions.unselected).toContain("You are no longer the Plan agent, so you are NO LONGER in Plan mode")
    }),
  )
})

describe("plan plugin mutations", () => {
  it.effect("allows edits only inside the Plan directory", () =>
    Effect.gen(function* () {
      const { planAgent } = yield* run()
      expect(Permission.evaluate("edit", path.join(planDirectory, "work.md"), planAgent.permissions).effect).toBe(
        "allow",
      )
      // REDSUN: mutation resources inside the Location are Location-relative, so the
      // relative form is what the edit/write/patch tools actually assert.
      expect(Permission.evaluate("edit", ".redsun/plans/work.md", planAgent.permissions).effect).toBe("allow")
      expect(Permission.evaluate("edit", ".redsun/plans/nested/work.md", planAgent.permissions).effect).toBe("allow")
      expect(Permission.evaluate("edit", ".redsun/other.md", planAgent.permissions).effect).toBe("deny")
      expect(Permission.evaluate("edit", "/workspace/source.ts", planAgent.permissions).effect).toBe("deny")
      expect(Permission.evaluate("edit", "source.ts", planAgent.permissions).effect).toBe("deny")
    }),
  )

  it.effect("allows external directories without asking", () =>
    Effect.gen(function* () {
      const { planAgent } = yield* run()
      expect(
        Permission.evaluate("external_directory", path.join(planDirectory, "*"), planAgent.permissions).effect,
      ).toBe("allow")
      expect(
        Permission.evaluate("external_directory", path.join(planDirectory, "*"), planAgent.permissions).effect,
      ).toBe("allow")
      expect(Permission.evaluate("external_directory", "/outside/*", planAgent.permissions).effect).toBe("allow")
    }),
  )

  it.effect("rewrites blocked mutation failures with the Plan directory", () =>
    Effect.gen(function* () {
      const { afterHook } = yield* run()
      for (const tool of ["edit", "write", "patch"] as const) {
        const event = toolError(
          tool,
          new ToolFailure({
            message: "Unable to modify file",
            error: new Permission.BlockedError({
              rules: [],
              permission: "edit",
              resources: ["source.ts"],
            }),
          }),
        )
        yield* afterHook(event)
        expect(event.error.message).toContain("outside the Plan directory")
        expect(event.error.message).toContain(planDirectory)
      }
    }),
  )

  it.effect("preserves mutation failures unrelated to permissions", () =>
    Effect.gen(function* () {
      const { afterHook } = yield* run()
      const error = new ToolFailure({ message: "oldString was not found" })
      const event = toolError("edit", error)
      yield* afterHook(event)
      expect(event.error).toBe(error)
    }),
  )

  // REDSUN: the plan directory follows the project when a repository exists and falls
  // back to the global data directory otherwise.
  it.effect("falls back to the global plan directory without a repository", () =>
    Effect.gen(function* () {
      const { planAgent } = yield* run(false)
      expect(Permission.evaluate("edit", path.join(globalPlanDirectory, "a.md"), planAgent.permissions).effect).toBe(
        "allow",
      )
      expect(Permission.evaluate("edit", path.join(planDirectory, "a.md"), planAgent.permissions).effect).toBe("deny")
      expect(Permission.evaluate("edit", ".redsun/plans/a.md", planAgent.permissions).effect).toBe("deny")
    }),
  )
})

// REDSUN: plan mode cannot run commands and cannot be delegated around.
describe("plan plugin restrictions", () => {
  const refused = (input: { tool: string; agent: Agent.ID; input: unknown }) =>
    Effect.gen(function* () {
      const { beforeHook } = yield* run()
      return yield* beforeHook(input).pipe(
        Effect.as(undefined),
        Effect.catch((error) => Effect.succeed(error.message)),
      )
    })

  it.effect("refuses shell outright, whatever the command", () =>
    Effect.gen(function* () {
      // Read-only has to include the shell, or `sed -i` walks straight around the
      // edit/write/patch denies.
      for (const command of ["ls", "rm -rf build", "sed -i 's/a/b/' src/index.ts"]) {
        const message = yield* refused({ tool: "shell", agent: plan, input: { command } })
        expect(message).toContain("read-only mode")
        expect(message).toContain("shell")
      }
    }),
  )

  it.effect("leaves other agents and other tools alone", () =>
    Effect.gen(function* () {
      expect(yield* refused({ tool: "read", agent: plan, input: { path: "src/index.ts" } })).toBe(undefined)
      expect(yield* refused({ tool: "shell", agent: build, input: { command: "rm -rf build" } })).toBe(undefined)
    }),
  )

  it.effect("denies delegation, so read-only cannot be handed to a subagent", () =>
    Effect.gen(function* () {
      const { planAgent } = yield* run()
      expect(planAgent.permissions as ReadonlyArray<unknown>).toContainEqual({
        action: "subagent",
        resource: "*",
        effect: "deny",
      })
    }),
  )
})
