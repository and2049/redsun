import { createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js"
import { useData } from "../../context/data"
import { useTheme } from "../../context/theme"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { Locale } from "../../util/locale"
import { DialogMessage } from "./dialog-message"
import { DIALOG_LIST_INSET, useDialog } from "../../ui/dialog"
import { useToast } from "../../ui/toast"
import type { PromptInfo } from "../../prompt/history"
import { useLanguage } from "../../i18n"

export function DialogTimeline(props: {
  sessionID: string
  onMove: (messageID: string) => void
  setPrompt?: (prompt: PromptInfo) => void
  includeAssistant?: boolean
  beforePublish?: () => void
}) {
  const data = useData()
  const dialog = useDialog()
  const { t } = useLanguage()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const [loading, setLoading] = createSignal(data.session.message.more(props.sessionID))

  onMount(() => {
    dialog.setSize("large")
  })

  createEffect(
    on([() => props.sessionID, () => data.session.message.more(props.sessionID)], ([sessionID, more]) => {
      if (!more) return setLoading(false)
      const controller = new AbortController()
      setLoading(true)
      onCleanup(() => {
        controller.abort()
        setLoading(false)
      })
      void data.session.message
        .loadMore(sessionID, { all: true, signal: controller.signal, beforePublish: props.beforePublish })
        .catch((error) => {
          if (!controller.signal.aborted) toast.error(error)
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false)
        })
    }),
  )

  const options = createMemo((): DialogSelectOption<string>[] => {
    const messages = data.session.message.list(props.sessionID)
    const result = [] as DialogSelectOption<string>[]
    for (const message of messages) {
      if (message.type !== "user" && (!props.includeAssistant || message.type !== "assistant")) continue
      result.push({
        title:
          (message.type === "user"
            ? message.text
            : message.content
                .filter((part) => part.type === "text")
                .map((part) => part.text)
                .join(" ")
          ).replace(/\n/g, " ") || t(message.type === "user" ? "pins.user" : "pins.assistant"),
        value: message.id,
        footer: Locale.time(message.time.created),
        onSelect: (dialog) => {
          props.onMove(message.id)
          dialog.replace(() => (
            <DialogMessage
              messageID={message.id}
              sessionID={props.sessionID}
              setPrompt={props.setPrompt}
              onJump={props.onMove}
            />
          ))
        },
      })
    }
    result.reverse()
    return result
  })

  const status = (text: string) => (
    <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
      <text fg={theme.text.muted}>{text}</text>
    </box>
  )

  return (
    <DialogSelect
      onMove={(option) => props.onMove(option.value)}
      title={t("session.timeline")}
      searchInTitle
      titlePlaceholder="Search timeline"
      preserveSelection
      footer={
        loading() && options().length > 0 ? <text fg={theme.text.muted}>Loading session history…</text> : undefined
      }
      emptyView={loading() ? status("Loading session history…") : undefined}
      noMatchView={
        loading() ? status(options().length > 0 ? "No matches yet…" : "Loading session history…") : undefined
      }
      options={options()}
    />
  )
}
