import { expect, test } from "bun:test"
import { Location } from "@opencode/core/location"
import { Project } from "@opencode/core/project"
import { AbsolutePath } from "@opencode/core/schema"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionMessage } from "@opencode/core/session/message"

const prompt = (name: string, delivery: SessionInbox.Delivery = "steer"): SessionInbox.Prompt => ({
  id: SessionMessage.ID.make(`msg_${name}`),
  type: "user",
  delivery,
})
const command: SessionInbox.Prompt = { ...prompt("command"), runtimeCommand: true }
const move: SessionInbox.Control = {
  id: SessionMessage.ID.make("msg_move"),
  type: "move",
  delivery: "steer",
  payload: {
    location: Location.Ref.make({ directory: AbsolutePath.make("/moved") }),
    projectID: Project.ID.global,
  },
}

test("runtime commands run alone ahead of ordinary steers", () => {
  for (const reach of ["input", "steer", "control"] as const)
    expect(SessionInbox.plan([prompt("before"), command, prompt("after")], reach)).toEqual({
      _tag: "Promote",
      items: [command],
    })
})

test("runtime commands never cross a pending move", () => {
  expect(SessionInbox.plan([prompt("before"), move, command], "steer")).toEqual({
    _tag: "Promote",
    items: [prompt("before")],
  })
  expect(SessionInbox.plan([move, command], "steer")).toEqual({ _tag: "Control", item: move })
})

test("multiple runtime commands stay separate and queued commands respect reach", () => {
  const next = { ...command, id: SessionMessage.ID.make("msg_next") }
  expect(SessionInbox.plan([command, next], "steer")).toEqual({ _tag: "Promote", items: [command] })
  const queued = { ...command, delivery: "queue" as const }
  expect(SessionInbox.plan([queued, prompt("later", "queue")], "input")).toEqual({
    _tag: "Promote",
    items: [queued],
  })
  expect(SessionInbox.plan([queued], "control")).toEqual({ _tag: "Parked" })
})
