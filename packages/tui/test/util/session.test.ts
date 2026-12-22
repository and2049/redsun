import { describe, expect, test } from "bun:test"
import type { JobInfo, SessionMessageAssistant, SessionMessageInfo } from "@opencode/client"
import { lastAssistantWithUsage } from "@opencode/client/solid"
import {
  contextUsage,
  formatContextUsage,
  jobLabel,
  jobProgress,
  listedJobs,
  ownedJobs,
  scriptLabel,
  sessionFamily,
} from "../../src/util/session"
import { sessionUsage } from "../../src/util/session-usage"

const assistant = (id: string, input: number): SessionMessageInfo => ({
  id,
  type: "assistant",
  agent: "build",
  model: { id: "model", providerID: "provider" },
  content: [],
  tokens: { input, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0 },
})

describe("util.session", () => {
  test("flattens nested subagents from any session in the family", () => {
    const sessions = [
      { id: "root" },
      { id: "child-a", parentID: "root" },
      { id: "grandchild-a", parentID: "child-a" },
      { id: "great-grandchild-a", parentID: "grandchild-a" },
      { id: "grandchild-a2", parentID: "child-a" },
      { id: "child-b", parentID: "root" },
      { id: "grandchild-b", parentID: "child-b" },
    ]

    expect(sessionFamily(sessions, "great-grandchild-a")).toEqual([
      { session: sessions[1], prefix: "" },
      { session: sessions[2], prefix: "├─ " },
      { session: sessions[3], prefix: "│  └─ " },
      { session: sessions[4], prefix: "└─ " },
      { session: sessions[5], prefix: "" },
      { session: sessions[6], prefix: "└─ " },
    ])
  })

  test("tracks usage across undo and redo boundaries", () => {
    const messages = [assistant("msg_z", 10), assistant("msg_a", 30)]

    expect(lastAssistantWithUsage(messages)?.tokens.input).toBe(30)
    expect(lastAssistantWithUsage(messages, "msg_a")?.tokens.input).toBe(10)
    expect(lastAssistantWithUsage(messages, "msg_missing")).toBeUndefined()
    expect(lastAssistantWithUsage(messages)?.tokens.input).toBe(30)
  })

  test("shows a runtime-reported context percentage without inventing tokens", () => {
    const reported: SessionMessageInfo = {
      ...(assistant("msg_kiro", 0) as SessionMessageAssistant),
      native: { contextPercent: 2.95 },
    }
    const usage = contextUsage([assistant("msg_before", 30), reported], [])
    expect(usage).toEqual({ percent: 3 })
    expect(formatContextUsage(usage?.tokens, usage?.percent)).toBe("(3%)")
    expect(sessionUsage({ messages: [reported], cost: 0 })).toEqual({ context: "(3%)", percent: "3%" })
  })

  test("measures context against the input limit when the model has one", () => {
    const model = (limit: { context: number; input?: number }) =>
      [{ providerID: "provider", id: "model", limit: { ...limit, output: 128_000 } }] as never
    const messages = [assistant("msg_a", 252_000)]
    // Automatic compaction fires from the input limit: the meter reads near full, not at 63%.
    expect(contextUsage(messages, model({ context: 400_000, input: 272_000 }))).toMatchObject({
      tokens: 252_000,
      percent: 93,
    })
    expect(contextUsage(messages, model({ context: 400_000 }))?.percent).toBe(63)
  })

  test("resets usage at completed compaction until the next assistant reports it", () => {
    const compaction: SessionMessageInfo = {
      id: "msg_compaction",
      type: "compaction",
      status: "completed",
      reason: "manual",
      summary: "Current state",
      time: { created: 0 },
    }
    const messages = [assistant("msg_before", 30), compaction]

    expect(lastAssistantWithUsage(messages)).toBeUndefined()

    messages.push(assistant("msg_after", 5))
    expect(lastAssistantWithUsage(messages)?.tokens.input).toBe(5)
  })
})

test("ownedJobs follows a subagent job to its child when the child's parent is not loaded", () => {
  const parents: Record<string, string> = { child: "session" }
  const jobs: JobInfo[] = [
    { kind: "codemode", id: "cm_grandchild", sessionID: "grandchild", status: "running", time: { started: 1 } },
    {
      kind: "subagent",
      id: "sub_nested",
      sessionID: "child",
      childSessionID: "grandchild",
      agent: "general",
      description: "Nested",
      status: "running",
      time: { started: 1 },
    },
  ]
  expect(ownedJobs(jobs, "child", (id) => parents[id]).map((job) => job.id)).toEqual(["sub_nested"])
  expect(ownedJobs(jobs, "session", (id) => parents[id]).map((job) => job.id)).toEqual(["sub_nested"])
  expect(ownedJobs(jobs, "grandchild", (id) => parents[id]).map((job) => job.id)).toEqual([
    "cm_grandchild",
    "sub_nested",
  ])
})

test("scriptLabel names a script by its first line of code, then its title", () => {
  const job: JobInfo = { kind: "codemode", id: "cm_1", sessionID: "session", status: "running", time: { started: 1 } }
  const messages = [
    {
      id: "msg",
      type: "assistant",
      content: [
        {
          type: "tool",
          id: "part",
          name: "execute",
          state: { status: "completed", input: { code: "\n  // Build both\nawait 1" }, metadata: { jobID: "cm_1" } },
        },
      ],
    },
  ] as unknown as SessionMessageInfo[]
  expect(scriptLabel(messages, job)).toBe("// Build both")
  expect(scriptLabel([], { ...job, title: "Build" })).toBe("Build")
  expect(scriptLabel([], job)).toBe("Script")
})

test("listedJobs keeps the session's own scripts, images and videos", () => {
  const jobs: JobInfo[] = [
    { kind: "codemode", id: "cm_own", sessionID: "session", status: "running", time: { started: 1 } },
    { kind: "codemode", id: "cm_child", sessionID: "child", status: "running", time: { started: 1 } },
    {
      kind: "image",
      id: "image_own",
      sessionID: "session",
      status: "running",
      time: { started: 2 },
      path: "/work/hero",
      model: "opencode/painter",
    },
    { kind: "video", id: "video_own", sessionID: "session", status: "running", time: { started: 3 }, path: "clip.mp4" },
    { kind: "video", id: "video_child", sessionID: "child", status: "running", time: { started: 3 }, path: "b.mp4" },
    {
      kind: "shell",
      id: "sh_own",
      sessionID: "session",
      status: "running",
      time: { started: 4 },
      shellID: "sh",
      command: "bun dev",
    },
  ]
  expect(listedJobs(jobs, "session").map((job) => job.id)).toEqual(["cm_own", "image_own", "video_own"])
})

test("jobLabel names a job's kind, its output file and the model it has", () => {
  const base = { sessionID: "session", status: "running", time: { started: 1 } } as const
  expect(
    jobLabel([], { ...base, kind: "image", id: "image_1", path: "/work/out/hero", model: "opencode/painter" }),
  ).toEqual({
    kind: "Image",
    title: "hero",
    detail: "opencode/painter",
  })
  expect(jobLabel([], { ...base, kind: "video", id: "video_1", path: "C:\\work\\out\\clip.mp4" })).toEqual({
    kind: "Video",
    title: "clip.mp4",
  })
  expect(jobLabel([], { ...base, kind: "codemode", id: "cm_1", title: "Build" })).toEqual({
    kind: "Script",
    title: "Build",
  })
})

test("jobProgress shows the share done, else the step the job names", () => {
  expect(jobProgress(undefined)).toBeUndefined()
  expect(jobProgress({})).toBeUndefined()
  expect(jobProgress({ progress: 0.42, message: "Rendering" })).toBe("42%")
  expect(jobProgress({ progress: 3, total: 12 })).toBe("25%")
  expect(jobProgress({ progress: 7, total: 5 })).toBe("100%")
  expect(jobProgress({ message: "Rendering", phase: "render" })).toBe("Rendering")
  expect(jobProgress({ phase: "finalizing" })).toBe("finalizing")
})
