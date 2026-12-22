import type { ModelInfo } from "@opencode/client"
import { useRenderer } from "@opentui/solid"
import { createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { useLocal } from "../context/local"
import { DialogSelect } from "../ui/dialog-select"
import { DIALOG_LIST_INSET, useDialog } from "../ui/dialog"
import { DialogIntegration } from "./dialog-integration"
import { DialogVariant } from "./dialog-variant"
import * as fuzzysort from "fuzzysort"
import { useConnected } from "./use-connected"
import { useData } from "../context/data"
import { modelPreferenceKey } from "../model-preference"
import { useLocation } from "../context/location"
import { groupByProvider, providerRowTitle } from "../util/provider-menu"
import { useLanguage } from "../i18n"
import { useNewDesigns } from "../config"
import { DialogFreeModels } from "./dialog-model-free"
import { FavoriteMarker, isFreeModel, prioritizeFavorites, sortModelOptions } from "./model-options"
import { DialogUsage, useUsageLimits } from "./usage"
import { Spinner } from "./spinner"

const signInDefaults = new Map([["google-ai-plan", { modelID: "gemini-helium", variant: "high" }]])

/** After a sign-in: selects the provider's recommended model, or lists the models the integration just connected. */
export function openAfterSignIn(
  local: ReturnType<typeof useLocal>,
  dialog: ReturnType<typeof useDialog>,
  integrationID?: string,
) {
  const preset = integrationID ? signInDefaults.get(integrationID) : undefined
  const model = integrationID && preset ? { providerID: integrationID, modelID: preset.modelID } : undefined
  if (!preset || !model || !local.model.available(model)) {
    dialog.replace(() => <DialogModel integrationID={integrationID} />)
    return
  }
  local.model.set(model, { recent: true })
  if (local.model.variant.list().includes(preset.variant)) local.model.variant.set(preset.variant)
  dialog.clear()
}

export function DialogModel(props: {
  integrationID?: string
  title?: string
  current?: { providerID: string; modelID: string }
  closeOnSelect?: boolean
  onSelect?: (model: { providerID: string; modelID: string }) => void
}) {
  const local = useLocal()
  const dialog = useDialog()
  const newDesigns = useNewDesigns()
  const connected = useConnected()

  function select(providerID: string, modelID: string) {
    // REDSUN: callers such as the worker-model picker take the selection themselves.
    if (props.onSelect) {
      props.onSelect({ providerID, modelID })
      if (props.closeOnSelect !== false) dialog.clear()
      return
    }
    local.model.set({ providerID, modelID }, { recent: true })
    const list = local.model.variant.list()
    const cur = local.model.variant.current()
    if (cur && list.includes(cur)) {
      dialog.clear()
      return
    }
    if (list.length > 0) {
      dialog.replace(() => <DialogVariant />)
      return
    }
    dialog.clear()
  }

  function connect() {
    dialog.replace(() => (
      <DialogIntegration onConnected={(integrationID) => openAfterSignIn(local, dialog, integrationID)} />
    ))
  }

  return (
    <Show
      when={newDesigns() && !connected() && !props.integrationID}
      fallback={
        <DialogConnectedModels
          integrationID={props.integrationID}
          title={props.title}
          current={props.current}
          onSelect={select}
          onConnect={connect}
        />
      }
    >
      <DialogFreeModels onSelect={select} onConnect={connect} />
    </Show>
  )
}

function DialogConnectedModels(props: {
  // Lists only the models of this integration's providers, such as OpenCode's workspace and OpenCode Go.
  integrationID?: string
  title?: string
  current?: { providerID: string; modelID: string }
  onSelect: (providerID: string, modelID: string) => void
  onConnect: () => void
}) {
  const local = useLocal()
  const dialog = useDialog()
  const newDesigns = useNewDesigns()
  const data = useData()
  const location = useLocation()
  const { t } = useLanguage()
  dialog.setPlacement("bottom")
  // REDSUN: `/usage` shows subscription quotas, so workspace limits stay reachable from the picker.
  const limits = useUsageLimits()
  onMount(() => limits.load(true))
  const [query, setQuery] = createSignal("")
  const [expanded, setExpanded] = createSignal(new Set<string>())
  // Under new designs, favoriting does not reorder the list until the dialog is reopened.
  const favoritesAtOpen = [...local.model.favorite()]
  const favoritePriority = new Set(favoritesAtOpen.map(modelPreferenceKey))
  const isFavorite = (value: { providerID: string; modelID?: string } | undefined) =>
    value?.modelID !== undefined &&
    local.model.favorite().some((item) => item.providerID === value.providerID && item.modelID === value.modelID)
  // Under new designs the detail row shows the price, so the trailing slot only marks favorites.
  const trailing = (model: ModelInfo, favorite: boolean) => {
    if (newDesigns()) return favorite ? <FavoriteMarker /> : undefined
    return isFreeModel(model) ? t("model.tag.free") : undefined
  }
  // OpenCode's own free models get their own group at the end of the list instead of joining "OpenCode".
  const freeGroup = (model: ModelInfo) =>
    newDesigns() && !integrationID() && model.providerID === "opencode" && isFreeModel(model)

  function toggleProvider(providerID: string) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(providerID)) next.delete(providerID)
      else next.add(providerID)
      return next
    })
  }

  const connected = useConnected()
  const providers = createMemo(
    () => new Map((data.location.provider.list(location.ref) ?? []).map((item) => [item.id, item])),
  )
  const models = createMemo(() => data.location.model.list(location.ref) ?? [])

  // Right after a sign-in, some providers are still discovering their models, such as a LiteLLM proxy's deployments,
  // so an empty list says it is loading for a while before saying it is empty. A gateway such as LiteLLM adds its
  // provider only once it has discovered them, so an integration still without one by then, such as a web search
  // key, lists every model instead.
  const renderer = useRenderer()
  const [discovering, setDiscovering] = createSignal(props.integrationID !== undefined)
  const [integrationID, setIntegrationID] = createSignal(props.integrationID)
  if (props.integrationID) {
    const id = props.integrationID
    const timer = renderer.clock.setTimeout(() => {
      setDiscovering(false)
      if (![...providers().values()].some((provider) => provider.integrationID === id || provider.id === id))
        setIntegrationID(undefined)
    }, 10_000)
    onCleanup(() => renderer.clock.clearTimeout(timer))
  }

  const showExtra = createMemo(() => connected() && !integrationID())

  // Built apart from the query so that typing reuses the same options and the list keeps its rows instead of
  // rebuilding one per model on every key.
  const modelOptions = createMemo(() =>
    sortModelOptions(
      models()
        .filter((model) => model.status !== "deprecated")
        .filter(
          (model) =>
            !integrationID() ||
            model.providerID === integrationID() ||
            providers().get(model.providerID)?.integrationID === integrationID(),
        )
        .map((model) => {
          const provider = providers().get(model.providerID)
          const value = { providerID: model.providerID, modelID: model.id }
          const favorite = isFavorite(value)
          return {
            value,
            providerID: model.providerID,
            providerName: provider?.name ?? model.providerID,
            title: model.name,
            releaseDate: model.time.released,
            description: newDesigns() ? undefined : favorite ? `(${t("ui.favorite")})` : undefined,
            category: connected()
              ? freeGroup(model)
                ? t("model.tag.free")
                : (provider?.name ?? model.providerID)
              : undefined,
            footer: trailing(model, favorite),
            // Search results name the provider inline. The trailing slot keeps the favorite marker instead of
            // falling back to the provider name.
            searchDescription: newDesigns() ? (provider?.name ?? model.providerID) : undefined,
            searchFooter: newDesigns() ? (trailing(model, favorite) ?? "") : undefined,
            free: isFreeModel(model),
            onSelect() {
              props.onSelect(model.providerID, model.id)
            },
          }
        }),
      connected(),
    ),
  )

  const options = createMemo(() => {
    const needle = query().trim()
    if (needle)
      return prioritizeFavorites(
        sortModelOptions(
          fuzzysort.go(needle, modelOptions(), { keys: ["title", "category"] }).map((item) => item.obj),
          false,
        ),
        favoritePriority,
      )

    const showSections = showExtra()
    const favorites = connected() ? (newDesigns() ? favoritesAtOpen : local.model.favorite()) : []
    const recents = local.model.recent()

    function toOptions(items: typeof favorites, category: string) {
      if (!showSections) return []
      return items.flatMap((item) => {
        const model = models().find((model) => model.providerID === item.providerID && model.id === item.modelID)
        if (!model) return []
        const provider = providers().get(model.providerID)
        return [
          {
            key: item,
            value: { providerID: model.providerID, modelID: model.id },
            title: model.name,
            releaseDate: model.time.released,
            description: provider?.name ?? model.providerID,
            category,
            footer: trailing(model, isFavorite(item)),
            onSelect: () => {
              props.onSelect(model.providerID, model.id)
            },
          },
        ]
      })
    }

    const favoriteOptions = toOptions(favorites, t("ui.favorites"))
    const recentOptions = toOptions(
      recents.filter(
        (item) => !favorites.some((fav) => fav.providerID === item.providerID && fav.modelID === item.modelID),
      ),
      t("ui.recent"),
    )

    const listed = modelOptions().filter((option) => {
      if (!showSections) return true
      if (
        favorites.some((item) => item.providerID === option.value.providerID && item.modelID === option.value.modelID)
      )
        return false
      if (recents.some((item) => item.providerID === option.value.providerID && item.modelID === option.value.modelID))
        return false
      return true
    })

    if (!connected()) return prioritizeFavorites(listed, favoritePriority)
    if (!showSections) return [...favoriteOptions, ...recentOptions, ...listed]

    // REDSUN: providers fold into expandable sections; the free group (new designs) trails them.
    const freeLabel = t("model.tag.free")
    const freeOptions = listed.filter((option) => option.category === freeLabel)
    const groups = groupByProvider(
      listed.filter((option) => option.category !== freeLabel),
      (option) => option.providerID,
    )

    const providerSections = Array.from(groups, ([providerID, items]) => {
      const open = expanded().has(providerID)
      return [
        {
          value: { providerID },
          title: providerRowTitle(items[0]?.providerName ?? providerID, open),
          description: t("models.count", { count: items.length }),
          category: t("settings.providers.title"),
          onSelect: () => toggleProvider(providerID),
        },
        ...(open
          ? items.map((option) => ({ ...option, category: t("settings.providers.title"), title: `  ${option.title}` }))
          : []),
      ]
    }).flat()

    return [...favoriteOptions, ...recentOptions, ...providerSections, ...freeOptions]
  })

  const title = createMemo(() => {
    if (props.title) return props.title
    if (integrationID()) {
      const integration = data.location.integration
        .list(location.ref)
        ?.find((item) => item.id === integrationID())?.name
      if (integration) return integration
    }
    return t("dialog.model.select.title")
  })

  return (
    <DialogSelect<ReturnType<typeof options>[number]["value"]>
      searchInTitle
      titlePlaceholder="Search models"
      options={options()}
      actions={[
        {
          command: "model.dialog.provider",
          title: newDesigns()
            ? connected()
              ? "connect integration"
              : "view all integrations"
            : connected()
              ? t("ui.connectAnIntegration")
              : t("ui.viewAllIntegrations"),
          selection: "none",
          onTrigger: props.onConnect,
        },
        {
          command: "model.dialog.usage",
          title: newDesigns() ? "usage" : "Usage",
          selection: "none",
          hidden: !limits.info(),
          onTrigger: () => dialog.replace(() => <DialogUsage />),
        },
        {
          command: "model.dialog.favorite",
          title: newDesigns() ? (option) => (isFavorite(option?.value) ? "unfavorite" : "favorite") : t("ui.favorite"),
          disabled: (option) => !option || !(option.value as { modelID?: string }).modelID,
          onTrigger: (option) => {
            const value = option.value as { providerID: string; modelID?: string }
            if (!value.modelID) return
            local.model.toggleFavorite({ providerID: value.providerID, modelID: value.modelID })
          },
        },
      ]}
      onFilter={setQuery}
      emptyView={
        discovering() ? (
          <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
            <Spinner>Loading models…</Spinner>
          </box>
        ) : undefined
      }
      flat={true}
      skipFilter={true}
      title={title()}
      current={props.current ?? local.model.current()}
      focusCurrent={false}
    />
  )
}
