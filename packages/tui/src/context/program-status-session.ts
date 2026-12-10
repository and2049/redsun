import { useRenderer } from "@opentui/solid"
import { createSignal, onCleanup } from "solid-js"
import { useData } from "./data"
import { createProgramStatus, type PendingSession } from "./program-status"
import { useRoute } from "./route"

type Focus = "unknown" | "focused" | "blurred"

/** How the viewed session's last turn ended while nobody was looking at the terminal. */
type Unseen =
  | { readonly sessionID: string; readonly state: "done" }
  | { readonly sessionID: string; readonly state: "error"; readonly message?: string }

/**
 * Reports the session on screen to the terminal (OSC 7501): working, waiting on a permission or a question
 * anywhere in its family, or how its last turn ended while the terminal was not focused. A terminal that
 * never reports focus gets no ending, since a turn the user watched finish is not news.
 */
export function useSessionProgramStatus() {
  const renderer = useRenderer()
  const data = useData()
  const route = useRoute()
  const [focus, setFocus] = createSignal<Focus>("unknown")
  const [unseen, setUnseen] = createSignal<Unseen>()

  const root = () => {
    if (route.data.type !== "session" || route.data.sessionID === "dummy") return
    const family = data.session.family(route.data.sessionID)
    return family.find((id) => data.session.get(id)?.parentID === undefined) ?? route.data.sessionID
  }

  const focused = () => {
    setFocus("focused")
    setUnseen(undefined)
  }
  const blurred = () => setFocus("blurred")
  renderer.on("focus", focused)
  renderer.on("blur", blurred)
  onCleanup(() => {
    renderer.off("focus", focused)
    renderer.off("blur", blurred)
  })

  const ended = (value: Unseen) => {
    if (focus() === "blurred" && value.sessionID === root()) setUnseen(value)
  }
  onCleanup(data.on("session.execution.succeeded", (event) => ended({ sessionID: event.data.sessionID, state: "done" })))
  onCleanup(
    data.on("session.execution.failed", (event) =>
      ended({ sessionID: event.data.sessionID, state: "error", message: event.data.error.message }),
    ),
  )
  onCleanup(
    data.on("session.execution.started", (event) => {
      if (unseen()?.sessionID === event.data.sessionID) setUnseen(undefined)
    }),
  )

  createProgramStatus({
    renderer,
    sessions: (): PendingSession[] => {
      const id = root()
      if (!id) return []
      const title = data.session.get(id)?.title
      const members = data.session.family(id)
      if (members.some((member) => (data.session.permission.list(member)?.length ?? 0) > 0))
        return [{ id, title, state: "blocked", kind: "permission", message: "Permission needs input" }]
      if (members.some((member) => (data.session.form.list(member)?.length ?? 0) > 0))
        return [{ id, title, state: "blocked", kind: "question", message: "Input needs response" }]
      // Parked synthetic context stays pending without execution; only work counts as busy.
      if (
        members.some(
          (member) =>
            data.session.status(member) === "running" ||
            data.session.pending.list(member).some((item) => item.type !== "synthetic"),
        )
      )
        return [{ id, title, state: "working" }]
      const ending = unseen()
      if (ending?.sessionID !== id) return []
      return [ending.state === "error" ? { id, title, state: "error", message: ending.message } : { id, title, state: "done" }]
    },
  })
}
