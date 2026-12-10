import { expect, test } from "bun:test"
import {
  clearProgramResume,
  createProgramResume,
  programResumeClear,
  programResumeReport,
  reportProgramResume,
} from "../../src/util/program-resume"

// The protocol's own examples (OSC 7577, "Valid reports"), so the encoding and the hash can be checked against it.
const spec = { token: "dummy-token-replace-me", pid: 74877, time: 1795543200 }

test("signs a report the way the protocol's examples do", () => {
  expect(programResumeReport({ ...spec, argv: ["lazygit"], cwd: "/home/user/src/project" })).toBe(
    "\x1b]7577;pid=74877:time=1795543200:argv=bGF6eWdpdA==:cwd=L2hvbWUvdXNlci9zcmMvcHJvamVjdA==:mac=35cb909805c380336efd3689a125acc774a9dec8422a1d21492ebec06ca758e1\x1b\\",
  )
  expect(programResumeClear(spec)).toBe(
    "\x1b]7577;pid=74877:time=1795543200:clear=1:mac=c30603369f98fef581a4098be889175b0c74f0641e49f8b25f4326cb38f97c93\x1b\\",
  )
})

test("refuses a command the protocol cannot carry", () => {
  const report = (argv: string[], cwd = "/work") => programResumeReport({ ...spec, argv, cwd })
  expect(report([])).toBeUndefined()
  expect(report(["redsun", "--plugin", "a\nb"])).toBeUndefined()
  expect(report(["redsun"], "/work\u0007")).toBeUndefined()
  expect(report(["redsun", "--plugin", "x".repeat(2048)])).toBeUndefined()
  expect(Buffer.byteLength(report(["redsun", "--plugin", "x".repeat(1200)]) ?? "")).toBeLessThanOrEqual(2048)
})

function decode(sequence: string) {
  const body = sequence.slice("\x1b]7577;".length, -"\x1b\\".length)
  const pairs = Object.fromEntries(body.split(":").map((pair) => pair.split(/=(.*)/s).slice(0, 2)))
  return {
    ...pairs,
    argv: pairs.argv?.split(",").map((item: string) => Buffer.from(item, "base64").toString("utf8")),
    cwd: pairs.cwd && Buffer.from(pairs.cwd, "base64").toString("utf8"),
  }
}

function setup(argv = ["redsun", "--standalone"]) {
  const renderer = {}
  const written: string[] = []
  const clock = { now: 1_800_000_000_000 }
  createProgramResume(renderer, { token: spec.token, argv, cwd: "/work" }, (sequence) => written.push(sequence), {
    now: () => clock.now,
    pid: 42,
  })
  return { renderer, written, clock }
}

test("reports the command for the route on screen once, and again when it changes", () => {
  const { renderer, written, clock } = setup()
  reportProgramResume(renderer, { type: "home" })
  reportProgramResume(renderer, { type: "home" })
  clock.now += 5_000
  reportProgramResume(renderer, { type: "session", sessionID: "ses_a" })
  reportProgramResume(renderer, { type: "session", sessionID: "ses_a" })
  expect(written.map(decode)).toMatchObject([
    { pid: "42", time: "1800000000", argv: ["redsun", "--standalone"], cwd: "/work" },
    { pid: "42", time: "1800000005", argv: ["redsun", "--standalone", "--session", "ses_a"], cwd: "/work" },
  ])
})

test("the user's quit clears a report, and only a report that was made", () => {
  const { renderer, written } = setup()
  clearProgramResume(renderer)
  expect(written).toEqual([])
  reportProgramResume(renderer, { type: "session", sessionID: "ses_a" })
  clearProgramResume(renderer)
  clearProgramResume(renderer)
  expect(written.map(decode)).toMatchObject([{ argv: ["redsun", "--standalone", "--session", "ses_a"] }, { clear: "1" }])
  expect(written[1]).toBe(programResumeClear({ token: spec.token, pid: 42, time: 1_800_000_000 }))
})

test("a command that cannot be reported withdraws the one before it", () => {
  const { renderer, written } = setup()
  reportProgramResume(renderer, { type: "home" })
  reportProgramResume(renderer, { type: "session", sessionID: "x".repeat(2048) })
  expect(written.map(decode)).toMatchObject([{ argv: ["redsun", "--standalone"] }, { clear: "1" }])
  reportProgramResume(renderer, { type: "home" })
  expect(written).toHaveLength(3)
})

test("a renderer without a reporter writes nothing", () => {
  reportProgramResume({}, { type: "home" })
  clearProgramResume({})
})
