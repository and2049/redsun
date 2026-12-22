export * as RedsunContextOptimizer from "./context-optimizer.js"

import {
  AssistantMessage,
  SystemMessage,
  ToolMessage,
  UserMessage,
  type ContentPart,
  type Message,
  type SystemPart,
} from "@opencode/ai/effect"
import { Document, type Entry } from "@opencode/schema/config"
import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { Config } from "../../config.js"
import { ReadLocator } from "../../util/read-locator.js"

export const INSTRUCTION_MAX_CHARS = 24_000
export const STALE_READ_REWRITE_MIN_CHARS = 65_536

const INSTRUCTION_HEADER = "Instructions from: "

const json = (value: unknown) => {
  try {
    return JSON.stringify(value) ?? ""
  } catch {
    return "[unserializable context item]"
  }
}

/** Rebuilds a message of the same role with mapped content; the role classes carry no other fields to preserve. */
const withContent = (message: Message, map: (part: ContentPart) => ContentPart): Message => {
  switch (message.role) {
    case "system":
      return new SystemMessage({ ...message, content: message.content.map(map) as SystemMessage["content"] })
    case "user":
      return new UserMessage({ ...message, content: message.content.map(map) as UserMessage["content"] })
    case "assistant":
      return new AssistantMessage({ ...message, content: message.content.map(map) as AssistantMessage["content"] })
    case "tool":
      return new ToolMessage({ ...message, content: message.content.map(map) as ToolMessage["content"] })
  }
}

const staleRead = (part: ContentPart & { type: "tool-result" }, file: string): ContentPart => ({
  ...part,
  result: {
    type: "text",
    value: `[redsun: superseded by a later read of ${file}; see the latest read result]`,
  },
})

/**
 * Replace read results superseded by a later read of the same path and range with a short
 * pointer. Results are never removed, so tool-call pairing stays intact. Rewrites are
 * deferred until the superseded results total at least minChars.
 */
export const dedupeStaleReads = (messages: Array<Message>, minChars = STALE_READ_REWRITE_MIN_CHARS): Array<Message> => {
  const calls = messages.flatMap((message) =>
    message.content.flatMap((part) =>
      part.type === "tool-call" ? [{ id: part.id, name: part.name, input: part.input }] : [],
    ),
  )
  const stale = ReadLocator.stale(calls)
  if (stale.size === 0) return messages
  const inputs = new Map(calls.map((call) => [call.id, call.input]))
  const results = messages.flatMap((message) =>
    message.content.filter((part) => part.type === "tool-result" && stale.has(part.id)),
  )
  if (results.reduce((total, part) => total + json(part).length, 0) < minChars) return messages
  return messages.map((message) => {
    if (!message.content.some((part) => part.type === "tool-result" && stale.has(part.id))) return message
    return withContent(message, (part) =>
      part.type === "tool-result" && stale.has(part.id)
        ? staleRead(part, ReadLocator.path(inputs.get(part.id)) ?? "the same file")
        : part,
    )
  })
}

/**
 * Truncate one instruction block (`Instructions from: <path>\n<content>`) at a line
 * boundary with a visible marker naming the source and how to read the rest. Marker
 * space is reserved for the worst-case line number so output never exceeds maxChars,
 * except that a limit shorter than the header still keeps the header whole.
 */
const bound = (filepath: string, text: string, maxChars: number) => {
  const header = `${INSTRUCTION_HEADER}${filepath}\n`
  if (header.length + text.length <= maxChars) return { header, body: text }

  const isUrl = filepath.startsWith("http://") || filepath.startsWith("https://")
  const totalLines = text.split("\n").length
  const marker = (line: number) =>
    isUrl
      ? `\n[redsun: instructions truncated at line ${line} of ${totalLines} (${maxChars} char limit). Full content: ${filepath}]`
      : `\n[redsun: instructions truncated at line ${line} of ${totalLines} (${maxChars} char limit). Read the remainder with the read tool: ${filepath} offset=${line + 1}.]`

  const budget = maxChars - header.length - marker(totalLines).length
  // A limit too small for even the marker keeps the header whole and what
  // fits of the marker; the header is never cut into.
  if (budget <= 0) return { header, body: marker(0).slice(0, Math.max(0, maxChars - header.length)) }

  const slice = text.slice(0, budget)
  const cut = slice.lastIndexOf("\n")
  const kept = cut > 0 ? slice.slice(0, cut) : slice
  const keptLines = kept.split("\n").length
  return { header, body: `${kept}${marker(keptLines)}` }
}

export const boundInstruction = (filepath: string, text: string, maxChars = INSTRUCTION_MAX_CHARS) => {
  const result = bound(filepath, text, maxChars)
  return `${result.header}${result.body}`
}

/** {@link boundInstruction} without the header, for hosts that render the header themselves. */
export const boundInstructionContent = (filepath: string, text: string, maxChars = INSTRUCTION_MAX_CHARS) =>
  bound(filepath, text, maxChars).body

/**
 * Bound every `Instructions from:` block inside a text value. Blocks that were already
 * truncated stay under the cap, so a second pass is a no-op.
 */
export const boundInstructionText = (text: string, maxChars = INSTRUCTION_MAX_CHARS) => {
  if (!text.includes(INSTRUCTION_HEADER)) return text
  const segments = text.split(new RegExp(`(?=^${INSTRUCTION_HEADER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "m"))
  return segments
    .map((segment) => {
      if (!segment.startsWith(INSTRUCTION_HEADER)) return segment
      const trailing = segment.match(/\n*$/)?.[0] ?? ""
      const block = trailing ? segment.slice(0, -trailing.length) : segment
      const newline = block.indexOf("\n")
      if (newline < 0) return segment
      const filepath = block.slice(INSTRUCTION_HEADER.length, newline)
      const content = block.slice(newline + 1)
      return boundInstruction(filepath, content, maxChars) + trailing
    })
    .join("")
}

export const instructionMaxChars = (entries: readonly Entry[]) =>
  entries
    .filter((entry): entry is Document => entry.type === "document")
    .flatMap((entry) => (entry.info.instruction_max_chars !== undefined ? [entry.info.instruction_max_chars] : []))
    .at(-1) ?? INSTRUCTION_MAX_CHARS

const boundMessage = (message: Message, maxChars: number) => {
  if (!message.content.some((part) => part.type === "text" && part.text.includes(INSTRUCTION_HEADER))) return message
  return withContent(message, (part) =>
    part.type === "text" ? { ...part, text: boundInstructionText(part.text, maxChars) } : part,
  )
}

const boundSystem = (part: SystemPart, maxChars: number): SystemPart =>
  part.text.includes(INSTRUCTION_HEADER) ? { ...part, text: boundInstructionText(part.text, maxChars) } : part

export const Plugin = define({
  id: "redsun.session.context-optimizer",
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const maxChars = instructionMaxChars(yield* config.entries())
    for (const kind of ["context", "compaction", "generate"] as const)
      yield* ctx.session.hook(kind, (event) =>
        Effect.gen(function* () {
          const entries = yield* config.entries()
          const messages =
            Config.latest(entries, "stale_read_deduplication") === true
              ? dedupeStaleReads(event.messages)
              : event.messages
          event.system = event.system.map((part) => boundSystem(part, maxChars))
          event.messages = messages.map((message) => boundMessage(message, maxChars))
        }),
      )
  }),
})
