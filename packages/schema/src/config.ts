export * as Config from "./config.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { Permission } from "./permission.js"
import { AbsolutePath, optional } from "./schema.js"
import { ConfigAgent } from "./config/agent.js"
import { ConfigAttribution } from "./config/attribution.js"
import { ConfigMedia } from "./config/media.js"
import { ConfigAdvisor } from "./config/advisor.js"
import { ConfigProjectMemory } from "./config/project-memory.js"
import { ConfigCompaction } from "./config/compaction.js"
import { ConfigCommand } from "./config/command.js"
import { ConfigAcp } from "./config/acp.js"
import { ConfigExperimental } from "./config/experimental.js"
import { ConfigFormatter } from "./config/formatter.js"
import { ConfigIdentity } from "./config/identity.js"
import { ConfigLSP } from "./config/lsp.js"
import { ConfigMCP } from "./config/mcp.js"
import { ConfigModel } from "./config/model.js"
import { ConfigPlugin } from "./config/plugin.js"
import { ConfigPolicy } from "./config/policy.js"
import { ConfigProvider } from "./config/provider.js"
import { ConfigReference } from "./config/reference.js"
import { ConfigWebSearch } from "./config/websearch.js"
import { ConfigToolOutput } from "./config/tool-output.js"
import { ConfigWatcher } from "./config/watcher.js"
import { ConfigWarming } from "./config/warming.js"
import { ConfigWorktree } from "./config/worktree.js"

export class Info extends Schema.Class<Info>("Config.Info")({
  $schema: optional(Schema.String).annotate({
    description: "JSON schema reference for configuration validation",
  }),
  shell: Schema.String.pipe(optional).annotate({
    description: "Default shell to use for terminal and shell tool execution",
  }),
  model: ConfigModel.Selection.pipe(optional).annotate({
    description: "Default model to use when no session or agent model is selected",
  }),
  default_agent: Schema.String.pipe(optional).annotate({
    description: "Default primary agent to use when no session agent is selected",
  }),
  update: Schema.Literals(["disable", "notify", "auto"]).pipe(optional).annotate({
    description: "Disable updates, notify when one is available, or install updates automatically (default)",
  }),
  share: Schema.Literals(["manual", "auto", "disabled"]).pipe(optional).annotate({
    description: "Control whether sessions may be shared manually, automatically, or not at all",
  }),
  enterprise: Schema.Struct({
    url: Schema.String.pipe(optional),
  })
    .pipe(optional)
    .annotate({
      description: "Enterprise sharing service configuration",
    }),
  username: Schema.String.pipe(optional).annotate({
    description: "Username displayed in conversations and used for telemetry identity",
  }),
  timezone: Schema.String.pipe(optional).annotate({
    description: "IANA time zone for schedules, e.g. America/Los_Angeles. Defaults to the server's local zone",
  }),
  automations: Schema.Boolean.pipe(optional).annotate({
    description:
      "Run prompts, shell commands or Code Mode actions on a timer, on a cron schedule, or on push events from connected MCP servers. Defaults to true; set false to disable.",
  }),
  permissions: Permission.Ruleset.pipe(optional).annotate({
    description: "Ordered tool permission rules applied to agent tool use",
  }),
  policies: ConfigPolicy.Info.pipe(Schema.Array, optional).annotate({
    description: "Ordered policies controlling access to providers, tools, and integrations",
  }),
  agents: Schema.Record(Schema.String, ConfigAgent.Info).pipe(optional).annotate({
    description: "Named built-in agent overrides and custom agent definitions",
  }),
  snapshots: Schema.Boolean.pipe(optional).annotate({
    description: "Enable snapshots used for undo and revert behavior",
  }),
  watcher: ConfigWatcher.Info.pipe(optional).annotate({
    description: "Filesystem watcher configuration",
  }),
  formatter: ConfigFormatter.Info.pipe(optional).annotate({
    description: "Enable built-in formatters or configure formatter overrides",
  }),
  lsp: ConfigLSP.Info.pipe(optional).annotate({
    description: "Enable built-in language servers or configure server overrides",
  }),
  media: ConfigMedia.Info.pipe(optional).annotate({
    description: "Media processing configuration",
  }),
  tool_output: ConfigToolOutput.Info.pipe(optional).annotate({
    description: "Tool output truncation thresholds",
  }),
  mcp: ConfigMCP.Info.pipe(optional).annotate({
    description: "MCP server configuration",
  }),
  compaction: ConfigCompaction.Info.pipe(optional).annotate({
    description: "Conversation compaction behavior",
  }),
  attribution: ConfigAttribution.Info.pipe(optional).annotate({
    description: "Attribution added to git commits the agent creates",
  }),
  advisor: ConfigAdvisor.Info.pipe(optional).annotate({
    description: "Redsun watchdog advisor that reviews completed session turns with a second model",
  }),
  project_memory: ConfigProjectMemory.Info.pipe(optional).annotate({
    description: "Project memory (.redsun/memory.md) loading",
  }),
  skills: Schema.String.pipe(Schema.Array, optional).annotate({
    description: "Additional paths or URLs to discover skills from",
  }),
  commands: Schema.Record(Schema.String, ConfigCommand.Info).pipe(optional).annotate({
    description: "Named slash command definitions",
  }),
  instructions: Schema.String.pipe(Schema.Array, optional).annotate({
    description: "Additional paths or URLs supplying ambient instructions",
  }),
  instruction_max_chars: Schema.Int.check(Schema.isGreaterThan(0)).pipe(optional).annotate({
    description:
      "Maximum characters of each instruction file (AGENTS.md, .redsun/memory.md, ...) included in model context before truncation (default: 24000)",
  }),
  stale_read_deduplication: Schema.Boolean.pipe(optional).annotate({
    description:
      "Replace superseded read results to reduce context (default: false). Can break prompt-cache reuse and increase costs.",
  }),
  chatgpt_context_window: Schema.Literals(["default", "max"]).pipe(optional).annotate({
    description:
      "Input window of OpenAI models used through a ChatGPT sign-in: the ChatGPT backend's default for each model, or the largest it allows (default: default)",
  }),
  references: ConfigReference.Info.pipe(optional).annotate({
    description: "Named local directories or Git repositories available as external context",
  }),
  websearch: ConfigWebSearch.Selection.pipe(optional).annotate({
    description: "Web search provider selection",
  }),
  plugins: ConfigPlugin.Plugins.pipe(optional).annotate({
    description: "Ordered plugin enablement directives and external package declarations",
  }),
  worktree: ConfigWorktree.Info.pipe(optional).annotate({
    description: "Directory defaults for local worktree creation",
  }),
  warming: ConfigWarming.Warming.pipe(optional).annotate({
    description: "Keep recently active sessions warm with transient model requests (default: false)",
  }),
  providers: Schema.Record(Schema.String, ConfigProvider.Info).pipe(optional),
  identities: Schema.Record(Schema.String, ConfigIdentity.Info).pipe(optional).annotate({
    description:
      "Named ways to get a token from a company identity provider, which providers and remote MCP servers name in `identity`. Requires the identities flag.",
  }),
  experimental: ConfigExperimental.Info.pipe(optional),
  acp: ConfigAcp.Info.pipe(optional).annotate({
    description: "Delegated agents spoken to over ACP (Kiro is built in when kiro-cli is installed)",
  }),
}) {}

// A struct, not a class: the generated client sends it as a PATCH payload and reads it back as the success body.
export const ContextSettings = Schema.Struct({
  stale_read_deduplication: Info.fields.stale_read_deduplication,
  compaction: Schema.Struct({
    strategy: ConfigCompaction.Info.fields.strategy,
    /** `null` is "Auto": no configured threshold. */
    threshold: Schema.NullOr(ConfigCompaction.Threshold).pipe(optional),
  }).pipe(optional),
  // Plain structs, not the config classes: the service builds this from several documents.
  attribution: Schema.Struct(ConfigAttribution.Info.fields).pipe(optional),
  chatgpt_context_window: Info.fields.chatgpt_context_window,
}).annotate({ identifier: "Config.ContextSettings" })
export interface ContextSettings extends Schema.Schema.Type<typeof ContextSettings> {}
const AgentPatch = Schema.Struct({
  model: Schema.NullOr(ConfigModel.Short).pipe(optional),
})

export const Patch = Schema.Struct({
  shell: Schema.NullOr(Schema.String).pipe(optional),
  agents: Schema.Record(Schema.NonEmptyString, AgentPatch).pipe(optional),
  experimental: Schema.Struct({
    mcp_apps: Schema.NullOr(Schema.Boolean).pipe(optional),
    env_secrets: Schema.NullOr(Schema.Boolean).pipe(optional),
  }).pipe(optional),
}).annotate({ identifier: "Config.Patch" })
export interface Patch extends Schema.Schema.Type<typeof Patch> {}

export class Document extends Schema.Class<Document>("Config.Document")({
  type: Schema.Literal("document"),
  path: AbsolutePath.pipe(optional),
  info: Info,
}) {}

export class Directory extends Schema.Class<Directory>("Config.Directory")({
  type: Schema.Literal("directory"),
  path: AbsolutePath,
}) {}

export const Entry = Schema.Union([Document, Directory]).annotate({
  identifier: "Config.Entry",
})
export type Entry = typeof Entry.Type

const Updated = ephemeral({
  type: "config.updated",
  schema: {},
})

export const Event = { Updated, Definitions: inventory(Updated) }
