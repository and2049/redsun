import { expect, test } from "bun:test"
import { Option } from "effect"
import { resumeCommand } from "../src/commands/handlers/default"
import { ProgramResumeToken } from "../src/program-resume-token"

const token = "aB3_dE6-gH9jK2mN5pQ8sT"

test("the pane's token is handed to one reporter only", () => {
  ProgramResumeToken.capture({ OSC7577_TOKEN: token })
  expect(ProgramResumeToken.take()).toBe(token)
  expect(ProgramResumeToken.take()).toBeUndefined()
})

test("a value no terminal would issue is not taken for a token", () => {
  for (const value of [undefined, "", "short", `${token} `, `${token}\n`, "x".repeat(65)]) {
    ProgramResumeToken.capture({ OSC7577_TOKEN: value })
    expect(ProgramResumeToken.take()).toBeUndefined()
  }
})

test("the resume command keeps the launch's skin and server mode, and nothing that would repeat or escalate", () => {
  const launch = { standalone: false, client: Option.none<string>(), plugin: [] as string[] }
  const options = { token, local: true, source: false }
  expect(resumeCommand(launch, options)).toEqual({ token, argv: ["redsun"], cwd: process.cwd() })
  expect(
    resumeCommand({ standalone: true, client: Option.some("tacocode"), plugin: ["./skin", "pkg"] }, options)?.argv,
  ).toEqual(["redsun", "--standalone", "--client", "tacocode", "--plugin", "./skin", "--plugin", "pkg"])
})

test("nothing is reported without a token, against another server, or from a source checkout", () => {
  const launch = { standalone: false, client: Option.none<string>(), plugin: [] as string[] }
  expect(resumeCommand(launch, { token: undefined, local: true, source: false })).toBeUndefined()
  expect(resumeCommand(launch, { token, local: false, source: false })).toBeUndefined()
  expect(resumeCommand(launch, { token, local: true, source: true })).toBeUndefined()
})
