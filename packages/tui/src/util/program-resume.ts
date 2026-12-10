import { createHash } from "node:crypto"

/** What the launcher knows about bringing this TUI back: the pane's token and the command without a session. */
export type ProgramResumeInput = {
  readonly token: string
  readonly argv: readonly string[]
  readonly cwd: string
}

/** What is on screen, as far as resuming goes. Any other route keeps the last report. */
export type ProgramResumeTarget = { readonly type: "home" } | { readonly type: "session"; readonly sessionID: string }

type Reported = { readonly type: "nothing" } | { readonly type: "command"; readonly key: string }

// Terminals must accept a report this long (OSC 7577, "Limits") and may ignore a longer one.
const SEQUENCE_LIMIT = 2048
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/

const base64 = (value: string) => Buffer.from(value, "utf8").toString("base64")

// The token is hashed after the body and never written, so terminal output cannot be used to make a report.
function sequence(body: string, token: string) {
  const mac = createHash("sha256").update(`${body}:${token}`).digest("hex")
  return `\x1b]7577;${body}:mac=${mac}\x1b\\`
}

/** The report for `argv`, or nothing when the protocol cannot carry it. */
export function programResumeReport(input: {
  readonly token: string
  readonly pid: number
  readonly time: number
  readonly argv: readonly string[]
  readonly cwd: string
}) {
  if (!input.argv[0] || [...input.argv, input.cwd].some((value) => CONTROL.test(value))) return
  const report = sequence(
    `pid=${input.pid}:time=${input.time}:argv=${input.argv.map(base64).join(",")}:cwd=${base64(input.cwd)}`,
    input.token,
  )
  return Buffer.byteLength(report) > SEQUENCE_LIMIT ? undefined : report
}

export function programResumeClear(input: { readonly token: string; readonly pid: number; readonly time: number }) {
  return sequence(`pid=${input.pid}:time=${input.time}:clear=1`, input.token)
}

const reporters = new WeakMap<object, ReturnType<typeof make>>()

function make(
  input: ProgramResumeInput,
  write: (sequence: string) => void,
  clock: () => number,
  pid: number,
) {
  let reported: Reported = { type: "nothing" }
  const time = () => Math.floor(clock() / 1000)
  const clear = () => {
    if (reported.type === "nothing") return
    write(programResumeClear({ token: input.token, pid, time: time() }))
    reported = { type: "nothing" }
  }
  return {
    report(target: ProgramResumeTarget) {
      const argv = target.type === "session" ? [...input.argv, "--session", target.sessionID] : [...input.argv]
      const key = JSON.stringify(argv)
      if (reported.type === "command" && reported.key === key) return
      const report = programResumeReport({ token: input.token, pid, time: time(), argv, cwd: input.cwd })
      // A command that cannot be reported must not leave the previous one to be resumed in its place.
      if (!report) return clear()
      write(report)
      reported = { type: "command", key }
    },
    clear,
  }
}

/**
 * Tells the terminal the command that reopens this TUI after the terminal restarts (OSC 7577).
 * The user's own quit clears the report; a signal or a lost terminal keeps it.
 */
export function createProgramResume(
  renderer: object,
  input: ProgramResumeInput,
  write: (sequence: string) => void,
  options: { readonly now?: () => number; readonly pid?: number } = {},
) {
  const reporter = make(input, write, options.now ?? Date.now, options.pid ?? process.pid)
  reporters.set(renderer, reporter)
  return reporter
}

export function reportProgramResume(renderer: object, target: ProgramResumeTarget) {
  reporters.get(renderer)?.report(target)
}

export function clearProgramResume(renderer: object) {
  reporters.get(renderer)?.clear()
}
