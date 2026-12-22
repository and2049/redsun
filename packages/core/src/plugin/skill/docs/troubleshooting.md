# Troubleshooting

> **Tip:** You can ask redsun to debug itself. Describe the problem and ask it to use this troubleshooting page; it can read
> the steps below, inspect its service and logs, and help identify the issue.

redsun uses a client-server architecture. A background server owns sessions, plugins, permissions, and other application
state. Start by determining whether an issue is in a client, the shared server, or a specific project.

## Check the background service

Show the current server information:

```bash
redsun service status
```

Verify that its API is healthy:

```bash
redsun api get /api/info
```

If the service is stuck or unhealthy, restart it:

```bash
redsun service restart
```

You can also stop and start it explicitly:

```bash
redsun service stop
redsun service start
```

> **Note:** redsun normally discovers or starts the shared background service automatically. The service commands are only
> needed when diagnosing its lifecycle.

## Allow a browser origin

If a browser client on another origin cannot connect because of CORS, add the client's origin to the service configuration:

```bash
redsun service set cors http://192.168.1.10:3001
redsun service get cors
```

Use an exact HTTP or HTTPS origin, including the port when needed, without a path or trailing slash. To allow multiple
origins, pass a comma-separated list as one argument; whitespace around each origin is trimmed:

```bash
redsun service set cors "http://192.168.1.10:3001, https://app.example.com"
```

`service get cors` prints a JSON array. Remove the configured list with:

```bash
redsun service unset cors
```

Setting or unsetting service configuration stops the background service. Its next start picks up the new configuration;
use `redsun service start` to start it explicitly.

For a foreground server, repeat `--cors` for each additional allowed origin:

```bash
redsun serve --cors http://192.168.1.10:3001 --cors https://app.example.com
```

With `serve --service`, supplied `--cors` flags override the persisted list for that process. Without those flags, service
mode uses the persisted list. CORS does not change the listening address or bypass server authentication.

## Inspect the API

The `api` command uses the local service discovery and authentication flow. It accepts either an HTTP method and path or an
OpenAPI operation ID.

See the [API reference](https://opencode.ai/docs/build/api) for all endpoints and operation IDs.

Pass a JSON request body with `--data` or `-d`, and add headers with `--header` or `-H`.

> **Warning:** Running `redsun api` may start the background service when no compatible healthy service is available.

## Read logs

Installed builds write logs to:

```text
~/.local/share/redsun/log/opencode.log
```

Follow the log while reproducing the problem:

```bash
tail -f ~/.local/share/redsun/log/opencode.log
```

Each line includes a process `run` ID and a `role` field. Use `role=server` for session, provider, plugin, permission, and
tool activity.

```bash
grep 'role=server' ~/.local/share/redsun/log/opencode.log
grep 'run=8fc3b1d5' ~/.local/share/redsun/log/opencode.log
```

## Export telemetry

redsun can send its logs and traces to an OpenTelemetry collector or an APM backend that accepts OTLP over HTTP. Set
the collector's base URL, without a path:

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
export OTEL_EXPORTER_OTLP_HEADERS="authorization=Bearer example-token"
export OTEL_RESOURCE_ATTRIBUTES="team=platform,host.name=dev-laptop"
opencode
```

| Variable                      | Behavior                                                                                                       |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Base URL. Logs go to `<endpoint>/v1/logs` and traces to `<endpoint>/v1/traces`. Unset turns export off.        |
| `OTEL_EXPORTER_OTLP_HEADERS`  | Comma-separated `key=value` headers sent with every export, such as an API key.                                |
| `OTEL_RESOURCE_ATTRIBUTES`    | Comma-separated, URL-encoded `key=value` attributes added to every record. One malformed entry drops them all. |

Every record also carries `service.name` (`opencode`), `service.version`, `deployment.environment.name` (the release
channel), `opencode.client`, and `opencode.run`, the same run ID as in the log file.

The background service is a separate process and doesn't inherit your shell. Set the variables on it too, so model
calls and tool runs are traced:

```bash
redsun service set env OTEL_EXPORTER_OTLP_ENDPOINT http://localhost:4318
redsun service set env OTEL_EXPORTER_OTLP_HEADERS "authorization=Bearer example-token"
redsun service start
```

## Capture a heap snapshot

Write a memory (heap) snapshot of the running background server on any platform:

```bash
redsun debug heap-dump
```

The command waits until the snapshot is complete, then prints its path:

```text
/home/me/.local/share/redsun/log/heap-48213-2026-10-23T013012345Z.heapsnapshot
```

Write it somewhere else with `--directory`. The server creates the directory when it is missing:

```bash
redsun debug heap-dump --directory ./snapshots
```

- It only uses a server that is already running. It never starts, replaces, or restarts one.
- Use `--server <url>` to capture a server you started with `redsun serve`. Set `OPENCODE_PASSWORD` if it has one.
  `--directory` is then a path on the server's machine.
- Open the file in the Memory panel of Chrome DevTools.

> **Warning:** The server pauses while it writes the snapshot, and its memory use can increase for a short time. The snapshot can
> contain prompts, file contents, and credentials. Do not share it publicly.

## Capture CPU and memory profiles

On macOS and Linux, you can signal a running redsun process to capture diagnostic data. Get the background server PID
from the health endpoint:

```bash
redsun api get /api/info
```

Use the `pid` from the response with one of these signals:

- `SIGPROF` captures a ten-second CPU profile:

  ```bash
  kill -SIGPROF <pid>
  ```

  The result is written to the log directory as `cpu-<pid>-<timestamp>.cpuprofile`.

- `SIGUSR1` captures a memory (heap) snapshot:

  ```bash
  kill -SIGUSR1 <pid>
  ```

  The result is written to the log directory as `heap-<pid>-<timestamp>.heapsnapshot`.

Wait for `CPU profile written` or `heap snapshot written` in `opencode.log` before opening the file. The corresponding
log entry includes its complete path. You can inspect both file types in Chrome DevTools.

> **Note:** Signal-triggered profiles are not available on Windows. Use `redsun debug heap-dump` for heap snapshots instead.
> Writing a heap snapshot can pause the process and temporarily increase its memory usage.

## Service files

The shared server registers itself at:

```text
~/.local/state/redsun/service.json
```

Its private service configuration is stored separately at:

```text
~/.config/redsun/service.json
```

The database normally lives at:

```text
~/.local/share/redsun/redsun-release.db
```

`OPENCODE_DB` can override the database location.

> **Warning:** Do not delete or edit service files or the database while troubleshooting. Use the service commands to manage the
> daemon, and make a backup before inspecting persistent data with external tools.

## Illegal instruction at startup

If `redsun` exits right away with `Illegal instruction` or `SIGILL`, the CPU is probably missing instructions that redsun needs. Check it against the
[system requirements](https://opencode.ai/docs#system-requirements):

- Linux: `grep -o -w -E 'sse4_2|popcnt|avx|avx2' /proc/cpuinfo | sort -u`
- macOS: `sysctl hw.optional.sse4_2 hw.optional.avx1_0 hw.optional.avx2_0`

On a CPU without AVX, every crash report includes `CPU lacks AVX support`, whatever caused the crash. If the CPU meets
the requirements, or redsun crashes later instead of at startup, [report an issue](#report-an-issue) with the full
crash output, including the `bun.report` link.

## Report an issue

Include the following when reporting a reproducible problem:

- Output from `redsun --version`
- Output from `redsun service status`
- The smallest sequence of steps that reproduces the issue
- Whether the issue affects the shared service, a specific client, or one project
- Relevant log lines, including their `run` and `role` fields

Remove API keys, authorization headers, prompts, file contents, and other sensitive data before sharing logs.

File reproducible problems in [GitHub Issues](https://github.com/and2049/redsun/issues).
