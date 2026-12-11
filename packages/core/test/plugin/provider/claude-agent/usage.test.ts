import { describe, expect, test } from "bun:test"
import type { ClaudeIO } from "@opencode/core/plugin/provider/claude-agent/claude/io"
import { ClaudeUsageReport } from "@opencode/core/plugin/provider/claude-agent/usage"
import os from "node:os"
import path from "node:path"

const io = { which: () => "/usr/bin/claude", env: () => ({}) } as unknown as ClaudeIO.Interface

// Captured from `claude -p /usage --output-format json` on Claude Code 2.1.319 (2026-11-09).
const LIVE = [
  "You are currently using your subscription to power your Claude Code usage",
  "",
  "Current session: 33% used · resets Nov 10 at 12:40am (America/Indianapolis)",
  "Current week (all models): 25% used · resets Nov 11 at 9am (America/Indianapolis)",
  "Current week (Fable): 26% used · resets Nov 11 at 9am (America/Indianapolis)",
  "",
  "What's contributing to your usage?",
  "Approximate · sessions on this machine only · shares overlap",
  "",
  "Last 24h · 48 requests · 2 sessions",
  "  98%  Turn off redsun when you don't need it",
  "  Top MCP servers: redsun 98%",
].join("\n")

describe("ClaudeUsageReport", () => {
  test("parses the session and all-model weekly windows and ignores per-model lines", () => {
    expect(ClaudeUsageReport.parse(LIVE)).toEqual({
      windows: [
        { id: "five-hour", label: "5-hour", usedPercent: 33, reset: "Nov 10 at 12:40am (America/Indianapolis)" },
        { id: "weekly", label: "Weekly", usedPercent: 25, reset: "Nov 11 at 9am (America/Indianapolis)" },
      ],
    })
  })

  test("skips the elapsed-window segment Claude Code 2.1.341 inserts before the reset", () => {
    const text = [
      "Current session: 10% used · 1h 25m of 5h · resets Dec 11 at 6:30pm (America/Indianapolis)",
      "Current week (all models): 27% used · day 3 of 7 · resets Dec 16 at 9am (America/Indianapolis)",
      "Current week (Fable): 41% used · resets Dec 16 at 9am (America/Indianapolis)",
    ].join("\n")
    expect(ClaudeUsageReport.parse(text)).toEqual({
      windows: [
        { id: "five-hour", label: "5-hour", usedPercent: 10, reset: "Dec 11 at 6:30pm (America/Indianapolis)" },
        { id: "weekly", label: "Weekly", usedPercent: 27, reset: "Dec 16 at 9am (America/Indianapolis)" },
      ],
    })
  })

  test("reports unrecognized output as unavailable instead of inventing quotas", () => {
    const data = ClaudeUsageReport.parse("I can't see your usage data.")
    expect(data.windows).toEqual([])
    expect(data.message).toContain("did not report recognizable subscription limits")
  })

  test("sends /usage as a command the CLI answers locally, not as verbatim model input", () => {
    const local: ClaudeIO.Interface = {
      which: () => "/usr/bin/claude",
      env: () => ({}),
      spawn: () => {
        throw new Error("unused")
      },
    } as unknown as ClaudeIO.Interface
    const options = ClaudeUsageReport.options({
      executable: "/usr/bin/claude",
      io: local,
      connection: {},
      abortController: new AbortController(),
    })
    // The shared base turns verbatim prompts on; a verbatim `/usage` reaches the model as a billed turn.
    expect(options.verbatimPrompts).toBe(false)
    expect(options.maxTurns).toBe(1)
    expect(options.persistSession).toBe(false)
    expect(options.mcpServers).toEqual({})
    expect(options.tools).toEqual([])
  })

  // REDSUN: chats rotate through a configDir list and new chats start on the folder that last worked,
  // so the usage report has to read that folder's plan windows, not just the first configured one.
  test("reads the account folder chats rotate to, not just the first configured one", () => {
    const env = ClaudeUsageReport.accountEnv({
      base: { CLAUDE_CONFIG_DIR: "/accounts/a" },
      dirs: [path.resolve("/accounts/a"), path.resolve("/accounts/b")],
      last: path.resolve("/accounts/b"),
      io,
    })
    expect(env).toEqual({ CLAUDE_CONFIG_DIR: path.resolve("/accounts/b") })
  })

  test("a last account the config no longer lists falls back to the provider's own folder", () => {
    const env = ClaudeUsageReport.accountEnv({
      base: { CLAUDE_CONFIG_DIR: path.resolve("/accounts/a") },
      dirs: [path.resolve("/accounts/a")],
      last: path.resolve("/gone"),
      io,
    })
    expect(env).toEqual({ CLAUDE_CONFIG_DIR: path.resolve("/accounts/a") })
  })

  test("leaves the default folder unnamed, as chats do, so Claude Code's state file does not move", () => {
    const home = path.join(os.homedir(), ".claude")
    const named = { ...io, env: () => ({}) } as unknown as ClaudeIO.Interface
    const env = ClaudeUsageReport.accountEnv({ base: { CLAUDE_CONFIG_DIR: home }, dirs: [home], last: home, io: named })
    expect(env).toEqual({})
  })

  test("without a configDir list the query runs on the environment as before", () => {
    const env = ClaudeUsageReport.accountEnv({ base: {}, dirs: [], io })
    expect(env).toEqual({})
  })
})
