import type { SessionInboxEnqueued, SessionMessageAssistant, SessionMessageInfo } from "@opencode/client"
import { batch, createEffect, on, onCleanup, type Accessor } from "solid-js"
import { createStore, produce, reconcile } from "solid-js/store"
import { useConfig } from "../../config"
import { useData } from "../../context/data"
import { useClient } from "../../context/client"
import {
  append,
  completePrevious,
  groupRefs,
  hasPart,
  partitionPending,
  projectEntries,
  type AppendPart,
  type CacheUsage,
  type PartRef,
  type ProjectionEntry,
  type SessionRow,
} from "./grouping/session"
export type { CacheUsage, PartRef, SessionRow } from "./grouping/session"

export function createSessionRows(
  sessionID: Accessor<string>,
  onSynced?: (sessionID: string) => void,
  onRebuilt?: (delta: number) => void,
) {
  const data = useData()
  const client = useClient()
  const config = useConfig()
  const [rows, setRows] = createStore<(SessionRow & { key?: string })[]>([])
  const revertBoundary = () => data.session.get(sessionID())?.revert?.messageID
  const turnTokens = () => Boolean(config.data.debug?.turn_tokens)

  function reduce() {
    const messages = data.session.message.list(sessionID())
    const inputs = new Set(data.session.input.list(sessionID()))
    const pending = data.session.pending.list(sessionID())
    const queued = new Set(
      pending.flatMap((item) => (item.type === "user" && item.delivery === "queue" ? [item.id] : [])),
    )
    const visible = queued.size === 0 ? messages : messages.filter((message) => !queued.has(message.id))
    const boundary = revertBoundary()
    // IDs don't follow the transcript: a queued or steered prompt keeps the ID it was admitted with and moves to the end
    // on delivery, so hide from the boundary's place. Only a boundary that isn't loaded falls back to IDs.
    const cut = boundary ? visible.findIndex((message) => message.id === boundary) : -1
    const rows = reduceSessionRows(
      !boundary ? visible : cut === -1 ? visible.filter((message) => message.id < boundary) : visible.slice(0, cut),
      inputs,
      turnTokens(),
    )
    partitionPending(rows, pendingPermissions())
    const position = rows.findIndex((row) => row.type === "message" && inputs.has(row.messageID))
    rows.splice(
      position === -1 ? rows.length : position,
      0,
      ...pending
        .filter((item) => item.type === "compaction")
        .map((item): SessionRow => ({ type: "compaction-queued", inboxID: item.id })),
    )
    return rows
  }

  // Rows have no `id`, Solid's default reconcile key. Matching by position instead would move every
  // row into another store object whenever older history is prepended, remounting the whole transcript.
  // Rows inserted live carry no key, so key the current rows too before matching.
  function rebuild() {
    const before = rows.length
    batch(() => {
      setRows(
        produce((draft) => {
          draft.forEach((row) => {
            row.key = rowKey(row)
          })
        }),
      )
      setRows(
        reconcile(
          reduce().map((row) => ({ ...row, key: rowKey(row) })),
          { key: "key" },
        ),
      )
      onRebuilt?.(rows.length - before)
    })
  }

  function pendingPermissions() {
    return new Set(
      (data.session.permission.list(sessionID()) ?? []).flatMap((request) =>
        request.source?.type === "tool" ? [request.source.id] : [],
      ),
    )
  }

  createEffect(() => {
    const pending = pendingPermissions()
    setRows(
      produce((draft) => {
        partitionPending(draft, pending)
      }),
    )
  })

  createEffect(
    on([sessionID, () => client.connection.status()], ([id, status]) => {
      if (status !== "connected") return
      rebuild()
      void data.session.pending.sync(id).catch(() => undefined)
      void data.session.message.sync(id).then(
        () => {
          if (sessionID() !== id) return
          rebuild()
          onSynced?.(id)
        },
        () => undefined,
      )
    }),
  )

  // Re-reduce when the revert boundary changes (stage/clear/commit). These reactions defer
  // their first run: the mount effect above has already reduced the same state.
  createEffect(on(revertBoundary, rebuild, { defer: true }))

  createEffect(
    on(
      () =>
        data.session.pending.list(sessionID()).flatMap((item) => {
          if (item.type === "compaction") return [`${item.id}:compaction`]
          if (item.type === "user" && item.delivery === "queue") return [`${item.id}:queue`]
          return []
        }),
      rebuild,
      { defer: true },
    ),
  )

  createEffect(
    on(
      () =>
        data.session.message.list(sessionID()).flatMap((message) =>
          message.type === "user" || message.type === "synthetic"
            ? [
                {
                  id: message.id,
                  created: message.time.created,
                  input: data.session.input.has(sessionID(), message.id),
                },
              ]
            : message.type === "compaction" || message.type === "idle"
              ? [
                  {
                    id: message.id,
                    created: message.time.created,
                  },
                ]
              : [],
        ),
      rebuild,
      { defer: true },
    ),
  )

  createEffect(on(turnTokens, rebuild, { defer: true }))

  const appendMessage = (messageID: string) =>
    setRows(
      produce((draft) => {
        if (draft.some((row) => row.type === "message" && row.messageID === messageID)) return
        const pending = isPending(messageID)
        const message = data.session.message.get(sessionID(), messageID)
        const index =
          message?.type === "compaction" && pending ? queuedStart(draft) : pending ? draft.length : queuedStart(draft)
        if (!pending) completePrevious(draft, index)
        draft.splice(index, 0, { type: "message", messageID })
      }),
    )

  const appendPart = (ref: PartRef, part: AppendPart) =>
    setRows(
      produce((draft) => {
        if (!hasPart(draft, ref)) {
          const footer = draft.findIndex((row) => row.type === "assistant-footer" && row.messageID === ref.messageID)
          const index = queuedStart(draft)
          append(draft, ref, part, footer === -1 ? index : Math.min(footer, index))
          return
        }
        if (part.type !== "reasoning" || part.time?.completed === undefined) return
        const row = draft.find(
          (row) =>
            row.type === "group" &&
            row.kind === "reasoning" &&
            groupRefs(row).some((item) => item.messageID === ref.messageID && item.partID === ref.partID),
        )
        if (row?.type === "group" && row.kind === "reasoning") row.completed = true
      }),
    )

  const appendFooter = (messageID: string) =>
    setRows(
      produce((draft) => {
        if (draft.some((row) => row.type === "assistant-footer" && row.messageID === messageID)) return
        const index = queuedStart(draft)
        completePrevious(draft, index)
        draft.splice(index, 0, { type: "assistant-footer", messageID })
      }),
    )

  // A new step moves the turn's live footer onto its message: the previous step's
  // footer disappears (settled turns keep theirs) and one appears for the running step,
  // so the timer/tok-per-second line stays on screen for the whole turn.
  const retargetFooter = (messageID: string) =>
    setRows(
      produce((draft) => {
        for (let index = draft.length - 1; index >= 0; index--) {
          const row = draft[index]
          if (row?.type !== "assistant-footer" || row.messageID === messageID) continue
          const message = data.session.message.get(sessionID(), row.messageID)
          if (message?.type !== "assistant") continue
          const terminal = (message.finish && !["tool-calls", "unknown"].includes(message.finish)) || message.error
          if (!terminal && !message.retry) draft.splice(index, 1)
        }
        if (draft.some((row) => row.type === "assistant-footer" && row.messageID === messageID)) return
        const index = queuedStart(draft)
        completePrevious(draft, index)
        draft.splice(index, 0, { type: "assistant-footer", messageID })
      }),
    )

  const isPending = (messageID: string) => {
    const message = data.session.message.get(sessionID(), messageID)
    if (message?.type === "user" || message?.type === "synthetic") return data.session.input.has(sessionID(), messageID)
    return message?.type === "compaction" && message.status === "running"
  }

  const queuedStart = (rows: SessionRow[]) => {
    const index = rows.findIndex(
      (row) => row.type === "compaction-queued" || (row.type === "message" && isPending(row.messageID)),
    )
    return index === -1 ? rows.length : index
  }

  const message = (event: { id: string; data: { sessionID: string } }) => {
    if (event.data.sessionID === sessionID()) appendMessage(event.id.replace(/^evt_/, "msg_"))
  }
  const input = (event: SessionInboxEnqueued) => {
    if (
      event.data.sessionID === sessionID() &&
      (event.data.item.type === "user" ||
        (event.data.item.type === "synthetic" && event.data.item.payload.description?.trim()))
    )
      appendMessage(event.data.inboxID)
  }
  const subscriptions = [
    data.on("session.inbox.enqueued", input),
    data.on("session.compaction.started", (event) => {
      if (event.data.sessionID === sessionID()) appendMessage(event.data.inputID ?? event.id.replace(/^evt_/, "msg_"))
    }),
    data.on("session.instructions.updated", message),
    data.on("session.synthetic", (event) => {
      if (event.data.sessionID === sessionID() && event.data.description?.trim())
        appendMessage(event.id.replace(/^evt_/, "msg_"))
    }),
    data.on("session.shell.started", message),
    data.on("session.agent.selected", message),
    data.on("session.model.selected", message),
    data.on("session.text.delta", (event) => {
      if (event.data.sessionID === sessionID() && event.data.delta.trim())
        appendPart({ messageID: event.data.assistantMessageID, partID: `text:${event.data.ordinal}` }, { type: "text" })
    }),
    data.on("session.text.ended", (event) => {
      if (event.data.sessionID === sessionID() && event.data.text.trim())
        appendPart({ messageID: event.data.assistantMessageID, partID: `text:${event.data.ordinal}` }, { type: "text" })
    }),
    data.on("session.reasoning.delta", (event) => {
      if (event.data.sessionID === sessionID() && event.data.delta.trim())
        appendPart(
          { messageID: event.data.assistantMessageID, partID: `reasoning:${event.data.ordinal}` },
          { type: "reasoning" },
        )
    }),
    data.on("session.reasoning.ended", (event) => {
      if (event.data.sessionID === sessionID() && event.data.text.trim())
        appendPart(
          { messageID: event.data.assistantMessageID, partID: `reasoning:${event.data.ordinal}` },
          { type: "reasoning", time: { completed: event.created } },
        )
    }),
    data.on("session.tool.input.started", (event) => {
      if (event.data.sessionID === sessionID())
        appendPart(
          { messageID: event.data.assistantMessageID, partID: event.data.id },
          { type: "tool", name: event.data.name },
        )
    }),
    data.on("session.retry.scheduled", (event) => {
      if (event.data.sessionID === sessionID()) appendFooter(event.data.assistantMessageID)
    }),
    data.on("session.step.started", (event) => {
      if (event.data.sessionID === sessionID()) retargetFooter(event.data.assistantMessageID)
    }),
    data.on("session.step.ended", (event) => {
      if (event.data.sessionID !== sessionID() || ["tool-calls", "unknown"].includes(event.data.finish)) return
      appendFooter(event.data.assistantMessageID)
      if (turnTokens()) rebuild()
    }),
    data.on("session.step.failed", (event) => {
      if (event.data.sessionID !== sessionID()) return
      appendFooter(event.data.assistantMessageID)
      if (turnTokens()) rebuild()
    }),
  ]
  onCleanup(() => subscriptions.forEach((unsubscribe) => unsubscribe()))

  return rows
}

function rowKey(row: SessionRow) {
  switch (row.type) {
    case "group": {
      // Redsun has no anchor module: a group is keyed by its kind and first part.
      const first = groupRefs(row)[0]
      return JSON.stringify([row.type, row.kind, first?.messageID, first?.partID])
    }
    case "part":
      return JSON.stringify([row.type, row.ref.messageID, row.ref.partID])
    case "message":
    case "assistant-footer":
      return JSON.stringify([row.type, row.messageID])
    case "compaction-queued":
      return JSON.stringify([row.type, row.inboxID])
    case "turn-usage":
      return JSON.stringify([row.type, row.messageIDs[0]])
    default:
      return row satisfies never
  }
}

export function reduceSessionRows(messages: SessionMessageInfo[], inputs = new Set<string>(), turnTokens = false) {
  const isInput = (message: SessionMessageInfo) => inputs.has(message.id)
  const pendingCompactions = messages.filter((message) => message.type === "compaction" && message.status === "running")
  const pending = new Set([...pendingCompactions.map((message) => message.id), ...inputs])
  const usage = turnTokens
    ? { steps: [] as SessionMessageAssistant[], previousTurnCache: undefined as CacheUsage | undefined }
    : undefined
  // Without any idle marker, history predates markers and a turn ends with its terminal step.
  // With markers, steers keep the turn open, so usage accumulates until the marker closes it.
  const legacy = !messages.some((message) => message.type === "idle")
  const flushTurn = (rows: ProjectionEntry[]) => {
    if (!usage) return
    const steps = usage.steps.filter(hasTokenUsage)
    const last = steps.at(-1)
    usage.steps.length = 0
    if (!last) return
    rows.push({
      entry: {
        type: "turn-usage",
        messageIDs: steps.map((step) => step.id),
        ...(usage.previousTurnCache === undefined ? {} : { previousCache: usage.previousTurnCache }),
      },
    })
    usage.previousTurnCache = { read: last.tokens.cache.read, model: last.model }
  }
  // An execution failure that repeats the error of the turn's last step or compaction is already on screen.
  let shownError: SessionMessageAssistant["error"]
  const entries = [
    ...messages.filter((message) => !pending.has(message.id)),
    ...pendingCompactions,
    ...messages.filter(isInput),
  ].reduce<ProjectionEntry[]>((rows, message) => {
    if (message.type !== "assistant") {
      if (message.type === "idle") {
        if (message.error && (message.error.type !== shownError?.type || message.error.message !== shownError.message))
          rows.push({ entry: { type: "message", messageID: message.id }, closesPrevious: true })
        shownError = undefined
        flushTurn(rows)
        return rows
      }
      if (message.type === "synthetic" && !message.description?.trim()) return rows
      if (message.type === "compaction" && message.status !== "running")
        shownError = message.status === "failed" ? message.error : undefined
      if (message.type === "compaction" && message.status === "completed" && usage) usage.previousTurnCache = undefined
      rows.push({ entry: { type: "message", messageID: message.id }, closesPrevious: !pending.has(message.id) })
      return rows
    }
    usage?.steps.push(message)
    shownError = message.error
    const ordinals = { text: 0, reasoning: 0 }
    message.content.forEach((part) => {
      const partID = part.type === "tool" ? part.id : `${part.type}:${ordinals[part.type]++}`
      if ((part.type === "text" || part.type === "reasoning") && !part.text.trim()) return
      rows.push({ entry: { type: "part", ref: { messageID: message.id, partID } }, part })
    })
    const terminal = (message.finish && !["tool-calls", "unknown"].includes(message.finish)) || message.error
    if (terminal || message.retry) {
      rows.push({ entry: { type: "assistant-footer", messageID: message.id } })
    }
    if (terminal && legacy) flushTurn(rows)
    return rows
  }, [])
  const rows = projectEntries(entries)
  // A turn still generating keeps a live footer under its newest step so the timer and
  // tok/s stay visible while the model works; terminal and retry footers land above.
  const running = messages.findLast(
    (message): message is SessionMessageAssistant => message.type === "assistant" && !pending.has(message.id),
  )
  if (
    running &&
    !running.error &&
    !running.retry &&
    !(running.finish && !["tool-calls", "unknown"].includes(running.finish)) &&
    !rows.some((row) => row.type === "assistant-footer" && row.messageID === running.id)
  ) {
    const index = rows.findIndex(
      (row) => row.type === "compaction-queued" || (row.type === "message" && pending.has(row.messageID)),
    )
    rows.splice(index === -1 ? rows.length : index, 0, { type: "assistant-footer", messageID: running.id })
  }
  return rows
}

export function cacheReuseDrop(previous: CacheUsage | undefined, current: CacheUsage) {
  if (previous === undefined) return
  if (
    previous.model.providerID !== current.model.providerID ||
    previous.model.id !== current.model.id ||
    previous.model.variant !== current.model.variant
  )
    return
  const drop = previous.read - current.read
  // OpenAI cache reads can move between one and two 1,024-token buckets without a material loss of reuse.
  if (current.model.providerID === "openai" && drop >= 1_024 && drop <= 2_048) return
  return drop > 0 ? drop : undefined
}

// Stamp appended to the settled footer: 24h clock today, "yesterday" for the prior
// calendar day, otherwise a full date. Local time throughout.
export function completionStamp(completed: number, now: number) {
  const end = new Date(completed)
  const clock = `${String(end.getHours()).padStart(2, "0")}:${String(end.getMinutes()).padStart(2, "0")}`
  const start = new Date(now)
  const days =
    (Date.UTC(start.getFullYear(), start.getMonth(), start.getDate()) -
      Date.UTC(end.getFullYear(), end.getMonth(), end.getDate())) /
    86_400_000
  if (days === 0) return clock
  if (days === 1) return `yesterday ${clock}`
  const date = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, "0")}-${String(end.getDate()).padStart(2, "0")}`
  return `${date} ${clock}`
}

export function turnInput(
  message: SessionMessageAssistant,
  messages: SessionMessageInfo[],
  position?: number,
  legacy = legacyTurns(messages),
) {
  const index = position ?? messages.findIndex((item) => item.id === message.id)
  return messages[inputIndex(messages, index === -1 ? messages.length : index, legacy)]
}

// `legacy` marks a session without idle markers, where a turn ends at the next prompt. Reactive
// callers should pass it from a shared memo: the default scans every message, which subscribes
// the footer to the whole history.
export function turnDuration(
  message: SessionMessageAssistant,
  messages: SessionMessageInfo[],
  position?: number,
  legacy = legacyTurns(messages),
) {
  if (message.time.completed === undefined) return 0
  const index = position ?? messages.findIndex((item) => item.id === message.id)
  const input = messages[inputIndex(messages, index === -1 ? messages.length : index, legacy)]
  return Math.max(0, message.time.completed - (input?.time.created ?? message.time.created))
}

// The provider only reports token usage at step end, so the running step's output is
// estimated from what it has streamed so far - visible text, reasoning, and tool-call
// input all count as model output. Four characters per token is the usual rough cut.
function estimateOutputTokens(message: SessionMessageAssistant) {
  const chars = message.content.reduce((total, part) => {
    if (part.type === "text" || part.type === "reasoning") return total + part.text.length
    if (part.type === "tool" && part.state.status === "streaming" && typeof part.state.input === "string")
      return total + part.state.input.length
    return total
  }, 0)
  return chars / 4
}

export function turnTokensPerSecond(
  message: SessionMessageAssistant,
  messages: SessionMessageInfo[],
  position?: number,
  legacy = legacyTurns(messages),
  live?: { now: number },
) {
  const index = position ?? messages.findIndex((item) => item.id === message.id)
  const end = index === -1 ? messages.length : index + 1
  const start = inputIndex(messages, end, legacy)
  const steps = messages
    .slice(start + 1, end)
    .filter((item): item is SessionMessageAssistant => item.type === "assistant")
  const settled = steps.filter((step) => step.time.streamed !== undefined)
  // A settled turn is rated from real usage alone and needs every step to carry it.
  if (!live && settled.length !== steps.length) return
  if (steps.length === 0) return
  let output = settled.reduce((total, step) => total + (step.tokens?.output ?? 0) + (step.tokens?.reasoning ?? 0), 0)
  // The wait for the first token is not output time; steps recorded without it count from dispatch.
  let duration = settled.reduce(
    (total, step) => total + Math.max(0, (step.time.streamed ?? 0) - (step.time.firstToken ?? step.time.created)),
    0,
  )
  if (live)
    for (const step of steps) {
      if (step.time.streamed !== undefined) continue
      output += estimateOutputTokens(step)
      duration += Math.max(0, live.now - (step.time.firstToken ?? step.time.created))
    }
  if (output <= 0 || duration <= 0) return
  // Aggregate before dividing so each step is weighted by its provider-active duration.
  return output / (duration / 1_000)
}

export function legacyTurns(messages: SessionMessageInfo[]) {
  return !messages.some((message) => message.type === "idle")
}

function inputIndex(messages: SessionMessageInfo[], end: number, legacy: boolean) {
  // Reading a sliced prefix subscribes every footer to unrelated historical messages, so walk
  // back only as far as the turn boundary: the nearest input in legacy sessions, otherwise the
  // first input after the previous idle marker.
  let input = -1
  for (let index = end - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.type === "idle") return input
    if (message.type !== "user" && message.type !== "synthetic") continue
    if (legacy) return index
    input = index
  }
  return input
}

function hasTokenUsage(
  message: SessionMessageAssistant,
): message is SessionMessageAssistant & { tokens: NonNullable<SessionMessageAssistant["tokens"]> } {
  return message.tokens !== undefined && tokenTotal(message.tokens) > 0
}

function tokenTotal(tokens: NonNullable<SessionMessageAssistant["tokens"]>) {
  return tokens.input + tokens.output + tokens.reasoning + tokens.cache.read + tokens.cache.write
}

export function messageBoundaryIDs(rows: SessionRow[], messages: SessionMessageInfo[]) {
  const byID = new Map(messages.map((message) => [message.id, message]))
  const seen = new Set<string>()
  return rows.map((row) => {
    const id = rowBoundaryMessageID(row, byID)
    if (!id || seen.has(id)) return undefined
    seen.add(id)
    return id
  })
}

export function sessionRowID(row: SessionRow, boundaryID?: string) {
  if (boundaryID) return boundaryID
  if (row.type === "part") return `session-part:${row.ref.messageID}:${row.ref.partID}`
}

export function rowMessageID(row: SessionRow) {
  if (row.type === "message" || row.type === "assistant-footer") return row.messageID
  if (row.type === "part") return row.ref.messageID
  if (row.type === "group") return groupRefs(row)[0]?.messageID
  if (row.type === "turn-usage") return row.messageIDs[0]
}

function rowBoundaryMessageID(row: SessionRow, messages: Map<string, SessionMessageInfo>) {
  const message = messages.get(rowMessageID(row) ?? "")
  if (row.type === "message") return message?.type === "user" && message.text.trim() ? message.id : undefined
  return message?.type === "assistant" ? message.id : undefined
}

export function resolvePart(message: SessionMessageAssistant, partID: string) {
  const tool = message.content.find((part) => part.type === "tool" && part.id === partID)
  if (tool) return tool
  const match = /^(text|reasoning):(\d+)$/.exec(partID)
  if (!match) return
  const ordinal = Number(match[2])
  return message.content.filter((part) => part.type === match[1])[ordinal]
}

export function explorationSummary(names: readonly string[]) {
  const counts = new Map<string, number>()
  for (const name of names) {
    const kind = RUN_KINDS[name] ?? "list"
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  const phrases = RUN_ORDER.flatMap((kind) => {
    const count = counts.get(kind)
    if (!count) return []
    const [singular, plural] = RUN_NOUNS[kind]!
    return [`${RUN_VERBS[kind]} ${count} ${count === 1 ? singular : plural}`]
  })
  const text = phrases.join(", ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const RUN_KINDS: Record<string, string> = {
  read: "read",
  grep: "search",
  glob: "search",
  webfetch: "fetch",
  websearch: "web",
}
const RUN_ORDER = ["read", "search", "list", "fetch", "web"] as const
const RUN_VERBS: Record<string, string> = {
  read: "read",
  search: "searched for",
  list: "listed",
  fetch: "fetched",
  web: "ran",
}
const RUN_NOUNS: Record<string, [string, string]> = {
  read: ["file", "files"],
  search: ["pattern", "patterns"],
  list: ["directory", "directories"],
  fetch: ["page", "pages"],
  web: ["web search", "web searches"],
}
