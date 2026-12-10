import { createMemo, createResource, createSignal, Show } from "solid-js"
import type { Config } from "@opencode/schema/config"
import { useConfig, useNewDesigns } from "../config"
import { useRichMedia } from "../config/flag"
import { useTheme, useThemes } from "../context/theme"
import { useClient } from "../context/client"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { DialogSelect, DialogSelectChoice } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { errorMessage } from "../util/error"
import { useLanguage } from "../i18n"
import { useDialog, type DialogContext } from "../ui/dialog"
import { DialogLanguage } from "./dialog-language"
import { DialogThemeList } from "./dialog-theme-list"

type Setting = {
  title: string
  category: string
  path: string[]
  default: unknown
  /** The default under the `rich_media` flag, when it differs. */
  richMediaDefault?: unknown
  values?: readonly unknown[]
  labels?: readonly string[]
  step?: number
  min?: number
  max?: number
  format?: (value: unknown, t: (message: string) => string) => string
  keywords?: readonly string[]
  backend?: boolean
  /** Shown below the list while the setting is selected, under the "new-designs" experiment. */
  description?: string
  warning?: string
  /** Under the "new-designs" experiment, enter opens this picker instead of cycling. ←/→ still cycle. */
  open?: (dialog: DialogContext) => void
}

export const settings: Setting[] = [
  {
    title: "Interface language",
    category: "Appearance",
    path: ["language"],
    default: "en",
    keywords: ["language", "locale", "translation", "中文", "Español", "한국어", "Français"],
  },
  {
    title: "Stale-read deduplication",
    category: "Context",
    path: ["stale_read_deduplication"],
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    backend: true,
    warning: "Warning: may break prompt caching and increase costs.",
    keywords: ["cache", "context optimizer", "pruning", "reads"],
  },
  {
    title: "Compaction mode",
    category: "Context",
    path: ["compaction", "strategy"],
    default: "llm",
    values: ["llm", "hybrid", "algorithmic"],
    labels: ["LLM", "Hybrid", "Algorithmic"],
    backend: true,
    description: "LLM: model summary. Hybrid: adds an inventory. Algorithmic: inventory only, no model call.",
    keywords: ["summary", "compression", "context", "hybrid", "algorithmic"],
  },
  {
    title: "Auto-compaction threshold",
    category: "Context",
    path: ["compaction", "threshold"],
    default: null,
    values: [null, 50, 60, 70, 75, 80, 85, 90, 95],
    format: (value, t) => (typeof value === "number" ? `${value}%` : t("settings.auto")),
    backend: true,
    description:
      "Share of the context window at which conversations compact automatically, for redsun agents, Claude Code (from its next turn) and Kiro (at 80% at most). Auto keeps each one's default.",
    keywords: ["compaction", "compact", "summary", "context", "window", "limit", "percent", "claude", "kiro"],
  },
  {
    title: "ChatGPT context window",
    category: "Context",
    path: ["chatgpt_context_window"],
    default: "default",
    values: ["default", "max"],
    labels: ["Default", "Maximum"],
    backend: true,
    description:
      "OpenAI models used through a ChatGPT sign-in: the backend's default input window (272K), or the largest each model allows.",
    keywords: ["openai", "codex", "gpt", "subscription", "context", "window", "limit", "compaction"],
  },
  {
    title: "Commit attribution",
    category: "Git",
    path: ["attribution", "commit"],
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    backend: true,
    description: "Asks the agent to end its commit messages with a Co-authored-by trailer for redsun-agent[bot].",
    keywords: ["co-author", "coauthor", "trailer", "commit", "git", "attribution"],
  },
  {
    title: "Theme",
    category: "Appearance",
    path: ["theme", "name"],
    description: "Color theme used across the interface",
    default: "opencode",
    keywords: ["color scheme", "colors"],
    open: (dialog) =>
      dialog.replace(() => (
        <DialogThemeList onClose={() => dialog.replace(() => <DialogConfig current="theme.name" />)} />
      )),
  },
  {
    title: "Animations",
    category: "Appearance",
    path: ["animations"],
    description: "Whether spinners and transitions animate",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["motion", "effects"],
  },
  {
    title: "Sidebar",
    category: "Session",
    path: ["session", "sidebar"],
    description: "Whether the sidebar shows when there is room",
    default: "auto",
    values: ["hide", "auto"],
    keywords: ["side panel"],
  },
  {
    title: "Scrollbar",
    category: "Session",
    path: ["session", "scrollbar"],
    description: "Whether a scrollbar is shown next to the chat",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["scroll bar"],
  },
  {
    title: "Scroll on send",
    category: "Session",
    path: ["session", "submit_scroll"],
    description: "Whether sending a prompt jumps to the latest message",
    default: "bottom",
    values: ["bottom", "keep"],
    labels: ["jump to latest", "keep position"],
    keywords: ["submit", "scroll position", "jump to latest", "follow"],
  },
  {
    title: "Thinking",
    category: "Session",
    path: ["session", "thinking"],
    description: "Whether model thinking is shown in the chat",
    default: "hide",
    values: ["hide", "show"],
    keywords: ["reasoning", "chain of thought"],
  },
  {
    title: "Markdown",
    category: "Session",
    path: ["session", "markdown"],
    description: "Whether chat markdown is rendered or shown as source",
    default: "rendered",
    values: ["source", "rendered"],
    keywords: ["syntax", "concealment", "rendering"],
  },
  {
    title: "Tool grouping",
    category: "Session",
    path: ["session", "grouping"],
    description: "Whether consecutive reads and searches are grouped",
    default: "auto",
    values: ["none", "auto"],
    keywords: ["transcript", "messages", "reads", "searches"],
  },
  {
    title: "Transcript images",
    category: "Session",
    path: ["session", "image_preview"],
    description: "Whether images are shown in the chat",
    default: false,
    richMediaDefault: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["attachments", "images", "tool output"],
  },
  {
    title: "TPS",
    category: "Session",
    path: ["session", "tps"],
    description: "Whether tokens per second are shown for responses",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["tokens per second", "throughput"],
  },
  {
    title: "New session location",
    category: "Session",
    path: ["session", "new_location"],
    description: "Directory new sessions start in",
    default: "launch",
    values: ["launch", "inherit"],
    labels: ["launch directory", "active session"],
    keywords: ["directory", "cwd", "inherit"],
  },
  {
    title: "Session list scope",
    category: "Session",
    path: ["tabs", "scope"],
    description: "Whether tabs are per directory or shared everywhere",
    default: "cwd",
    values: ["cwd", "global"],
    labels: ["current directory", "global"],
    keywords: ["sessions", "projects", "directory"],
  },
  {
    title: "Layout",
    category: "Diffs",
    path: ["diffs", "view"],
    description: "Whether diffs are side by side or in one column",
    default: "auto",
    values: ["auto", "split", "unified"],
    keywords: ["diff layout", "split diff", "unified diff"],
  },
  {
    title: "Wrapping",
    category: "Diffs",
    path: ["diffs", "wrap"],
    description: "Whether long lines in diffs wrap",
    default: "word",
    values: ["none", "word"],
    keywords: ["diff wrap", "word wrap", "line wrap"],
  },
  {
    title: "File tree",
    category: "Diffs",
    path: ["diffs", "tree"],
    description: "Whether a file tree is shown next to diffs",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["diff files"],
  },
  {
    title: "Single patch",
    category: "Diffs",
    path: ["diffs", "single"],
    description: "Whether diffs show one file at a time",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["one file", "selected file"],
  },
  {
    title: "Scroll speed",
    category: "Input",
    path: ["scroll", "speed"],
    description: "How far each scroll step moves",
    default: 3,
    step: 0.25,
    min: 0.25,
    max: 10,
    format: (value) => Number(value).toFixed(2),
    keywords: ["scrolling"],
  },
  {
    title: "Acceleration",
    category: "Input",
    path: ["scroll", "acceleration"],
    description: "Whether scrolling speeds up the faster you scroll",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["scroll acceleration"],
  },
  {
    title: "Mouse",
    category: "Input",
    path: ["mouse"],
    description: "Whether the interface responds to the mouse",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["mouse capture"],
  },
  {
    title: "Editor context",
    category: "Input",
    path: ["prompt", "editor"],
    description: "Whether your editor's selection is added to prompts",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["file context", "prompt context", "editor selection"],
  },
  {
    title: "Large pastes",
    category: "Input",
    path: ["prompt", "paste"],
    description: "Whether large pastes are summarized or shown in full",
    default: "compact",
    values: ["compact", "full"],
    keywords: ["paste summary", "clipboard", "pasted content"],
  },
  {
    title: "Image previews",
    category: "Input",
    path: ["prompt", "image_preview"],
    description: "Whether attached images are previewed in the prompt",
    default: false,
    richMediaDefault: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["attachments", "clipboard", "images", "prompt"],
  },
  {
    title: "Shortcut hints",
    category: "Input",
    path: ["prompt", "hints"],
    description: "Whether agent and command shortcuts are shown under the prompt",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["footer hints", "keybind hints", "tab agents", "ctrl+p commands", "prompt"],
  },
  {
    title: "Leader timeout",
    category: "Input",
    path: ["leader", "timeout"],
    description: "How long the leader key waits for the next key",
    default: 2000,
    step: 250,
    min: 250,
    max: 10000,
    format: (value) => `${value} ms`,
    keywords: ["leader key", "shortcut timeout"],
  },
  {
    title: "Notifications",
    category: "Alerts",
    path: ["attention", "notifications"],
    description: "Whether to notify when a session needs attention",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["system notifications", "desktop notifications", "alerts"],
  },
  {
    title: "Sounds",
    category: "Alerts",
    path: ["attention", "sound"],
    description: "Whether a sound plays when a session needs attention",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["audio", "sound effects", "alerts"],
  },
  {
    title: "Volume",
    category: "Alerts",
    path: ["attention", "volume"],
    description: "Volume of alert sounds",
    default: 0.4,
    step: 0.1,
    min: 0,
    max: 1,
    format: (value) => `${Math.round(Number(value) * 100)}%`,
    keywords: ["sound volume", "audio volume"],
  },
  {
    title: "Release highlights",
    category: "Alerts",
    path: ["highlights"],
    description: "Whether release highlights are shown after an update",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["what's new", "changelog", "release notes"],
  },
  {
    title: "Window title",
    category: "Terminal",
    path: ["terminal", "title"],
    description: "Whether the window title shows the current session",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["terminal title", "tab title"],
  },
  {
    title: "Copy behavior",
    category: "Terminal",
    path: ["terminal", "copy"],
    description: "Whether selecting text copies it",
    default: process.platform === "win32" ? "manual" : "select",
    values: ["manual", "select"],
    keywords: ["selection", "clipboard"],
  },
  {
    title: "Developer tools",
    category: "Debug",
    path: ["debug", "devtools"],
    description: "Whether the developer tools bar is shown",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["debug bar", "developer tools"],
  },
]

export function settingID(setting: Setting) {
  return setting.path.join(".")
}

export function DialogConfig(props: { current?: string }) {
  const language = useLanguage()
  const { t } = language
  const dialog = useDialog()
  const config = useConfig()
  const newDesigns = useNewDesigns()
  const richMedia = useRichMedia()
  const toast = useToast()
  const themes = useThemes()
  const theme = useTheme()
  const items = createMemo(() =>
    themes.locked() ? settings.filter((setting) => settingID(setting) !== "theme.name") : settings,
  )
  const client = useClient()
  const location = useLocation()
  const data = useData()
  const ref = () => {
    const target = location.ref ?? data.location.default()
    return { directory: target.directory, workspace: target.workspaceID }
  }
  const current = Math.max(
    0,
    items().findIndex((setting) => settingID(setting) === props.current),
  )
  const [selected, setSelected] = createSignal(current)
  const [saving, setSaving] = createSignal(false)
  const [backend, { mutate, refetch }] = createResource(async () => {
    try {
      return await client.api.config.context.get({ location: ref() })
    } catch (error) {
      toast.show({ variant: "error", message: errorMessage(error) })
      return undefined
    }
  })

  // A server older than this client does not return the setting at all: saving it would be dropped.
  const unsupported = (setting: Setting) =>
    setting.backend &&
    backend() !== undefined &&
    setting.path.reduce<unknown>(
      (result, key) => (result && typeof result === "object" ? (result as Record<string, unknown>)[key] : undefined),
      backend(),
    ) === undefined
  const value = (setting: Setting) => {
    const current = setting.path.reduce<unknown>(
      (result, key) => {
        if (!result || typeof result !== "object") return undefined
        return (result as Record<string, unknown>)[key]
      },
      setting.backend ? backend() : config.data,
    )
    // The theme context resolves aliases and missing themes, so it names what is actually shown.
    if (setting.path.join(".") === "theme.name") return themes.selected
    return current ?? (richMedia() && "richMediaDefault" in setting ? setting.richMediaDefault : setting.default)
  }
  const values = (setting: Setting) =>
    setting.path.join(".") === "theme.name"
      ? Object.keys(themes.all()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
      : setting.values
  const display = (setting: Setting) => {
    const current = value(setting)
    if (settingID(setting) === "language")
      return (
        language.languages().find((item) => item.locale === (current ?? "en"))?.nativeName ??
        String(current ?? "English")
      )
    if (setting.format) return setting.format(current, t)
    const index = setting.values?.indexOf(current)
    if (settingID(setting) === "theme.name") return String(current)
    return t(index === undefined || index < 0 ? String(current) : (setting.labels?.[index] ?? String(current)))
  }
  const options = createMemo(() =>
    items().map((setting, index) => {
      const text =
        setting.backend && !backend()
          ? t(backend.loading ? "settings.loading" : "remote.unavailable")
          : unsupported(setting)
            ? t("settings.needsNewerServer")
            : display(setting)
      return {
        title: t(setting.title),
        category: t(setting.category),
        searchText: [setting.title, setting.category, ...(setting.keywords ?? [])].join(" "),
        footer: newDesigns() ? (
          <DialogSelectChoice value={text} active={selected() === index} open={setting.open !== undefined} />
        ) : (
          text
        ),
        footerOverhang: newDesigns() ? 2 : undefined,
        detail: newDesigns() && setting.description ? t(setting.description) : undefined,
        value: index,
      }
    }),
  )

  async function change(direction: number, index = selected()) {
    if (saving()) return
    const setting = items()[index]
    if (settingID(setting) === "language") {
      const back = () => dialog.replace(() => <DialogConfig current="language" />)
      dialog.replace(() => <DialogLanguage onSelect={back} onCancel={back} />)
      return
    }
    if (setting.backend && !backend()) {
      void refetch()
      return
    }
    if (unsupported(setting)) {
      toast.show({ variant: "error", message: t("settings.needsNewerServerDetail") })
      return
    }
    const current = value(setting)
    const choices = values(setting)
    const next = choices
      ? choices[(choices.indexOf(current) + direction + choices.length) % choices.length]
      : Math.min(setting.max!, Math.max(setting.min!, Number(current) + direction * setting.step!))
    if (next === current) return
    setSaving(true)
    if (setting.backend) {
      const update: Config.ContextSettings =
        setting.path[0] === "stale_read_deduplication"
          ? { stale_read_deduplication: next === true }
          : setting.path[0] === "attribution"
            ? { attribution: { commit: next === true } }
            : setting.path[0] === "chatgpt_context_window"
              ? { chatgpt_context_window: next === "max" ? "max" : "default" }
              : setting.path[1] === "threshold"
                ? { compaction: { threshold: typeof next === "number" ? next : null } }
                : { compaction: { strategy: next === "hybrid" || next === "algorithmic" ? next : "llm" } }
      await client.api.config.context
        .update({ location: ref(), ...update })
        .then(mutate)
        .catch((error) => toast.show({ variant: "error", message: errorMessage(error) }))
        .finally(() => setSaving(false))
      return
    }
    await config
      .update((draft) => {
        const parent = setting.path.slice(0, -1).reduce<Record<string, unknown>>((result, key) => {
          if (!result[key] || typeof result[key] !== "object") result[key] = {}
          return result[key] as Record<string, unknown>
        }, draft)
        parent[setting.path.at(-1)!] = next
      })
      .catch(toast.error)
      .finally(() => setSaving(false))
  }

  return (
    <DialogSelect
      title={t("command.category.settings")}
      searchInTitle
      titlePlaceholder="Search settings"
      options={options()}
      // Under new designs the opening setting is focused without the current-item marker; changing a value keeps the
      // selection where it is.
      current={newDesigns() ? undefined : current}
      focusTarget={newDesigns() ? current : undefined}
      preserveSelection={newDesigns()}
      filterThreshold={0.7}
      onMove={(option) => setSelected(option.value)}
      onSelect={(option) => {
        const open = items()[option.value]?.open
        if (newDesigns() && open) return open(dialog)
        void change(1, option.value)
      }}
      footerHints={newDesigns() ? [] : [{ title: "←/→", label: t("settings.change") }]}
      footer={
        <Show when={items()[selected()]?.backend}>
          <box paddingLeft={4} paddingRight={4} flexDirection="column">
            <text fg={theme.text.muted}>{t("settings.globalDefaultsOtherConfigSourcesCanOverride")}</text>
            <text fg={items()[selected()]?.warning ? theme.text.feedback.warning.base : theme.text.muted}>
              {t(items()[selected()]?.warning ?? items()[selected()]?.description ?? "")}
            </text>
          </box>
        </Show>
      }
      bindings={[
        {
          bind: "left",
          title: "Previous value",
          group: "Settings",
          run: () => void change(-1),
        },
        {
          bind: "right",
          title: "Next value",
          group: "Settings",
          run: () => void change(1),
        },
      ]}
    />
  )
}
