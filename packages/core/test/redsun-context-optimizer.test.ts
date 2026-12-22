import { expect, test } from "bun:test"
import { Message, ToolCallPart, ToolResultPart } from "@opencode/ai/effect"
import { Document, Info as ConfigInfo } from "@opencode/schema/config"
import { Config } from "@opencode/core/config"
import {
  RedsunContextOptimizer,
  boundInstruction,
  boundInstructionContent,
  boundInstructionText,
  dedupeStaleReads,
} from "@opencode/core/plugin/redsun/context-optimizer"
import { Effect, Layer, Schema } from "effect"
import { testEffect } from "./lib/effect"
import { host } from "./plugin/host"

const it = testEffect(Layer.empty)
const decodeConfig = Schema.decodeUnknownSync(ConfigInfo)

const toolMessage = (id: string, size: number) =>
  Message.make({
    role: "tool",
    content: [ToolResultPart.make({ id, name: "shell", result: "x".repeat(size), resultType: "text" })],
  })

const read = (id: string, input: Record<string, unknown>, size: number) => [
  Message.assistant([ToolCallPart.make({ id, name: "read", input })]),
  Message.make({
    role: "tool",
    content: [ToolResultPart.make({ id, name: "read", result: "x".repeat(size), resultType: "text" })],
  }),
]

const resultText = (message: Message) => {
  const part = message.content[0]
  return part?.type === "tool-result" && part.result.type === "text" ? String(part.result.value) : ""
}

const results = (messages: Array<Message>) => messages.filter((message) => message.role === "tool").map(resultText)

test("dedupeStaleReads replaces only reads superseded by a later read of the same path and range", () => {
  const messages = [
    Message.user("start"),
    ...read("a1", { path: "a.ts" }, 300),
    ...read("b1", { path: "b.ts" }, 300),
    toolMessage("shell", 300),
    ...read("a2", { path: "a.ts" }, 300),
    ...read("a3", { path: "a.ts", offset: 10 }, 300),
  ]
  const deduped = dedupeStaleReads(messages, 0)
  expect(deduped).toHaveLength(messages.length)
  expect(deduped[0]?.content[0]).toEqual({ type: "text", text: "start" })
  const [a1, b1, shell, a2, a3] = results(deduped)
  expect(a1).toBe("[redsun: superseded by a later read of a.ts; see the latest read result]")
  expect(b1).not.toContain("superseded")
  expect(shell).not.toContain("superseded")
  expect(a2).not.toContain("superseded")
  expect(a3).not.toContain("superseded")
  expect(deduped[2]?.content[0]?.type).toBe("tool-result")
})

test("dedupeStaleReads defers rewriting until the superseded results reach the threshold", () => {
  const messages = [...read("a1", { path: "a.ts" }, 600), ...read("a2", { path: "a.ts" }, 600)]
  expect(dedupeStaleReads(messages, 1_000)).toBe(messages)
  expect(results(dedupeStaleReads([...messages, ...read("a3", { path: "a.ts" }, 1_000)], 1_000))).toEqual([
    "[redsun: superseded by a later read of a.ts; see the latest read result]",
    "[redsun: superseded by a later read of a.ts; see the latest read result]",
    "x".repeat(1_000),
  ])
})

test("dedupeStaleReads is idempotent and leaves histories without stale reads untouched", () => {
  const messages = [...read("a1", { path: "a.ts" }, 300), ...read("a2", { path: "a.ts" }, 300)]
  const once = dedupeStaleReads(messages, 0)
  expect(results(dedupeStaleReads(once, 0))).toEqual(results(once))
  const distinct = [...read("a1", { path: "a.ts" }, 300), ...read("b1", { path: "b.ts" }, 300)]
  expect(dedupeStaleReads(distinct, 0)).toBe(distinct)
})

test("boundInstruction fits or truncates at a line boundary under the cap", () => {
  expect(boundInstruction("AGENTS.md", "short file")).toBe("Instructions from: AGENTS.md\nshort file")

  const lines = Array.from({ length: 200 }, (_, index) => `line ${index} ${"pad".repeat(20)}`)
  const bounded = boundInstruction("C:\\repo\\AGENTS.md", lines.join("\n"), 2_000)
  expect(bounded.length).toBeLessThanOrEqual(2_000)
  expect(bounded).toContain("[redsun: instructions truncated at line ")
  expect(bounded).toContain("of 200 (2000 char limit)")
  const keptLines = Number(bounded.match(/truncated at line (\d+)/)?.[1])
  expect(bounded).toContain(`Read the remainder with the read tool: C:\\repo\\AGENTS.md offset=${keptLines + 1}.`)
  // The cut lands on a line boundary: the last kept line is complete.
  expect(bounded.split("\n").at(-2)).toMatch(/^line \d+ (pad)+$/)
})

test("boundInstruction points URLs at the source instead of the read tool", () => {
  const bounded = boundInstruction("https://example.com/rules", "x\n".repeat(2_000), 500)
  expect(bounded.length).toBeLessThanOrEqual(500)
  expect(bounded).toContain("Full content: https://example.com/rules")
  expect(bounded).not.toContain("read tool")
})

test("boundInstructionText bounds each block and leaves other text alone", () => {
  const big = Array.from({ length: 500 }, (_, index) => `rule ${index}`).join("\n")
  const text = [`Instructions from: A.md\n${big}`, `Instructions from: B.md\nsmall`].join("\n\n")
  const bounded = boundInstructionText(text, 1_000)
  expect(bounded).toContain("Instructions from: A.md")
  expect(bounded).toContain("truncated at line")
  expect(bounded).toContain("Instructions from: B.md\nsmall")
  expect(boundInstructionText("no instructions here", 1_000)).toBe("no instructions here")
  // Second pass is a no-op.
  expect(boundInstructionText(bounded, 1_000)).toBe(bounded)
})

test("boundInstructionContent bounds like boundInstruction without the header", () => {
  const text = Array.from({ length: 200 }, (_, index) => `line ${index}`).join("\n")
  const content = boundInstructionContent("memory.md", text, 500)
  expect(`Instructions from: memory.md\n${content}`).toBe(boundInstruction("memory.md", text, 500))
  expect(content.startsWith("line 0\n")).toBe(true)
  expect(content).toContain("Read the remainder with the read tool: memory.md offset=")
  expect(boundInstructionContent("memory.md", "short", 500)).toBe("short")
  expect(RedsunContextOptimizer.instructionMaxChars([])).toBe(24_000)
})

test("a limit smaller than the header never cuts into the header", () => {
  const text = Array.from({ length: 50 }, (_, index) => `line ${index}`).join("\n")
  const header = "Instructions from: /repo/a/very/long/path/to/AGENTS.md\n"
  expect(boundInstruction("/repo/a/very/long/path/to/AGENTS.md", text, 10)).toBe(header)
  expect(boundInstructionContent("/repo/a/very/long/path/to/AGENTS.md", text, 10)).toBe("")
  // Just past the header, only what fits of the marker follows it.
  const tight = boundInstruction("/repo/a/very/long/path/to/AGENTS.md", text, header.length + 20)
  expect(tight.startsWith(header)).toBe(true)
  expect(tight.length).toBe(header.length + 20)
})

for (const kind of ["context", "compaction", "generate"] as const)
  it.effect(`the ${kind} hook preserves cached reads by default and honors live config precedence`, () =>
    Effect.gen(function* () {
      const hooks: Record<string, (event: never) => Effect.Effect<unknown, unknown, never>> = {}
      const document = (info: Record<string, unknown>) => new Document({ type: "document", info: decodeConfig(info) })
      let entries = [document({ instruction_max_chars: 400 })]
      const config = Layer.mock(Config.Service)({
        entries: () => Effect.sync(() => entries),
      })
      yield* RedsunContextOptimizer.Plugin.effect(
        host({
          session: {
            hook: ((name: string, callback: (event: never) => Effect.Effect<unknown, unknown, never>) => {
              hooks[name] = callback
              return Effect.void
            }) as never,
          },
        }),
      ).pipe(Effect.provide(config))
      const callback = hooks[kind]
      expect(callback).toBeDefined()

      const big = Array.from({ length: 100 }, (_, index) => `rule ${index}`).join("\n")
      const makeEvent = () => ({
        system: [{ type: "text", text: `Instructions from: AGENTS.md\n${big}` }],
        messages: [
          Message.user(`Instructions from: memory.md\n${big}`),
          ...read("a1", { path: "a.ts" }, 70_000),
          ...read("a2", { path: "a.ts" }, 300),
        ],
        tools: {},
      })
      const event = makeEvent()
      yield* callback!(event as never)

      expect(event.system[0]?.text.length).toBeLessThanOrEqual(400)
      expect(event.system[0]?.text).toContain("truncated at line")
      const firstUser = event.messages[0] as Message
      const firstPart = firstUser.content[0]
      expect(firstPart?.type === "text" ? firstPart.text : "").toContain("truncated at line")
      expect(resultText(event.messages[2] as Message)).toBe("x".repeat(70_000))
      expect(resultText(event.messages[4] as Message)).toBe("x".repeat(300))

      entries = [...entries, document({ stale_read_deduplication: true })]
      const enabled = makeEvent()
      yield* callback!(enabled as never)
      expect(resultText(enabled.messages[2] as Message)).toContain("superseded by a later read of a.ts")
      expect(resultText(enabled.messages[4] as Message)).toBe("x".repeat(300))

      entries = [...entries, document({ stale_read_deduplication: false, instruction_max_chars: 800 })]
      const disabled = makeEvent()
      yield* callback!(disabled as never)
      expect(resultText(disabled.messages[2] as Message)).toBe("x".repeat(70_000))
      expect(disabled.system).toEqual(event.system)
      expect(disabled.messages[0]).toEqual(event.messages[0])
    }),
  )
