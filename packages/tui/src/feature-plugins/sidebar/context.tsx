import { Plugin } from "@opencode/plugin/tui"
import { createMemo, Show } from "solid-js"
import { contextUsage } from "../../util/session"
import { useLanguage } from "../../i18n"

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
})

export function SidebarContext(props: { context: Plugin.Context; sessionID: string }) {
  const { t } = useLanguage()
  const theme = props.context.theme
  const msg = createMemo(() => props.context.data.session.message.list(props.sessionID))
  const session = createMemo(() => props.context.data.session.get(props.sessionID))
  const cost = createMemo(() => props.context.data.session.cost(props.sessionID))
  const subagentCost = createMemo(() => {
    const info = session()
    if (!info || info.parentID) return 0
    return Math.max(0, cost() - (info.cost ?? 0))
  })

  const state = createMemo(() =>
    contextUsage(msg(), props.context.data.location.model.list(session()?.location), session()?.revert?.messageID),
  )

  return (
    <Show when={state() || cost() > 0}>
      <box>
        <text fg={theme.text.base}>
          <b>{t("command.category.context")}</b>
        </text>
        <Show when={state()}>
          {(value) => (
            <>
              <Show when={value().tokens}>
                {(tokens) => (
                  <text fg={theme.text.muted}>
                    {t("session.usage.tokenCount", { tokens: tokens().toLocaleString() })}
                  </text>
                )}
              </Show>
              <Show when={value().percent !== undefined}>
                <text fg={theme.text.muted}>{t("activity.used", { percent: value().percent ?? 0 })}</text>
              </Show>
              <Show when={value().cacheHitPercent !== undefined}>
                <text fg={theme.text.muted}>
                  {value().coldStart ? "cold start · 0% cached" : `${value().cacheHitPercent}% cached`}
                </text>
              </Show>
            </>
          )}
        </Show>
        <Show when={cost() > 0}>
          <text fg={theme.text.muted}>{t("activity.spent", { cost: money.format(cost()) })}</text>
          <Show when={subagentCost() > 0}>
            <text fg={theme.text.muted}>{money.format(subagentCost())} subagents</text>
          </Show>
        </Show>
      </box>
    </Show>
  )
}

export default Plugin.define({
  id: "opencode.sidebar.context",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarContext context={context} sessionID={props.sessionID} />,
    })
  },
})
