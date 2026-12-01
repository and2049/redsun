# Plugins

Add published packages, versioned packages, scoped packages, or local plugin directories to `redsun.json(c)`.

## Configure

```jsonc title="redsun.jsonc"
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "opencode-acme-plugin",
    "opencode-acme-plugin@1.2.0",
    "@acme/opencode-plugin",
    "./plugins/local",
    "../shared/plugin",
    "/absolute/path/plugin",
    "file:///home/me/plugins/local",
    {
      "package": "@acme/opencode-plugin",
      "options": {
        "agent": "reviewer",
        "strict": true,
      },
    },
  ],
}
```

Relative paths resolve from the config file containing the entry.

Configured local paths must be directories. A path to a single file is skipped. See [Load](build/plugins/index.md#load) for
how redsun finds each part in a directory.

Plugin arrays from applicable config files are applied from lowest to highest precedence instead of replacing one
another.

```text
~/.config/redsun/redsun.jsonc
./redsun.jsonc
./.redsun/redsun.jsonc
```

## Discover

redsun also loads direct `.ts` and `.js` files and immediate plugin package directories from every discovered
`.redsun/plugins/` directory.

```text
.redsun/
└── plugins/
    ├── concise.ts
    ├── reviewer.js
    └── acme-package/
```

Global plugins use the same discovery layout under the redsun config directory.

```text
~/.config/redsun/plugins/
```

A `plugins/` directory beside a project-root `redsun.json(c)` is not discovered automatically; configure its plugin
directories explicitly or move it under `.redsun/`.

```jsonc title="redsun.jsonc"
{
  "plugins": ["./plugins/local"],
}
```

## Control

Plugin entries are processed in order. Prefix an ID or wildcard with `-` to disable it, use `*` for every plugin, and
use `.*` to match an ID prefix. A later ID re-enables a plugin.

```jsonc title="redsun.jsonc"
{
  "plugins": ["*", "-opencode.provider.*", "opencode.provider.openai", "-acme.reviewer"],
}
```

To disable the notice added to new forks, add `"-opencode.fork-notice"` to `plugins`.

Two built-in plugins ignore removals so that a repository cannot switch off
[policy](policies.md) enforcement: `opencode.config.policy` and
`opencode.provider.opencode`, the Console connection that delivers organization
policy.

## Manage

Install, list, check, update, or remove global package plugins with the CLI.

```sh
redsun plugin add opencode-acme-plugin@1.2.0
redsun plugin list
redsun plugin list --builtin
redsun plugin check
redsun plugin update
redsun plugin update opencode-acme-plugin
redsun plugin remove opencode-acme-plugin@1.2.0
```

`plugin check` checks server, GUI-only, and TUI-only package plugins for updates. `plugin update` updates every outdated package;
pass a configured package target to check or update only that package. Local plugins and exact package revisions are
skipped.

A package updates itself when it names what to follow: `name@latest`, a version range such as `name@^1.2.0`,
`name@~1.2.0`, `name@1.x` or `name@>=1.2.0 <2`, a Git branch such as `github:acme/plugin#main`, or a Git `semver:` range.
redsun checks it on startup and every 24 hours, installs a newer version, and reloads it. A range only moves to versions
inside it. If the new version fails to load, the previous one keeps running and stays installed.

A bare name (`name`) or repository (`github:acme/plugin`) stays on the version it installed. So do other npm tags such as
`name@next` and Git tags. `plugin check` still reports their updates and `plugin update` installs them. Exact versions and
commit hashes are pinned.

Package installation accepts npm names with versions, tags, or ranges, plus npm-compatible Git package specifications.
Git repositories can use hosted shortcuts, HTTPS, or SSH, including private repositories available through your existing
Git credentials.

```sh
redsun plugin add @acme/opencode-plugin@latest
redsun plugin add github:acme/opencode-plugin
redsun plugin add git+ssh://git@github.com/acme/opencode-plugin.git#main
redsun plugin add 'github:acme/plugins#main::path:packages/opencode-plugin'
```

Branches, tags, complete commit hashes, and npm's `::path:` repository-subdirectory selectors are supported. Configure
local paths directly; tarball and npm alias targets are not accepted by `plugin add`.

## Reload

Changes under watched config directories reload automatically. Server startup loads cached package plugins immediately,
installs missing packages in the background, and checks unpinned npm and Git plugins for updates. Exact npm versions and
full Git commit hashes stay pinned. Changes to unwatched local dependencies
may still require restarting redsun.

```sh
touch .redsun/plugins/concise/index.ts
redsun service restart
```

## Terminal

TUI-only plugins are configured separately and remain active when connected to a remote server.

```json title="cli.json"
{
  "plugins": ["opencode-acme-cli"]
}
```

- [Build a plugin](build/plugins/index.md): Create plugins that add tools, hooks, integrations, commands, agents, and other behavior.
