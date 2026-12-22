# Web

redsun does not ship a web UI. The server that powers the TUI is password
protected, and browser or remote clients connect to it over HTTP.

## Access

```bash
$ redsun pair

  Open a link to connect. Links work once and expire in 5 minutes.

  http://127.0.0.1:49374/auth/connect/...

  █▀▀▀▀▀█ ...
```

Opening a link in a browser signs it in with a session cookie and loads the web
UI. Scanning the QR code from the redsun app, or pasting the link into its
server address field, connects the app the same way. Paired sessions stay signed
in until you change the server password, which signs every session out (browser
cookies expire after 400 days).

### Over SSH

When the server listens only on localhost, forward its port from your machine
and open the printed link locally:

```bash
$ ssh -L 49374:127.0.0.1:49374 my-server
```

By default the server listens only on localhost. Its port depends on the
platform:

| Platform              | Default port |
| --------------------- | ------------ |
| macOS, Linux, and WSL | 49374        |
| Windows               | 28894        |

Windows reserves ports from 49152 up, and WSL mirrored networking reserves
another block below that. Hyper-V and other software can reserve more ranges;
`netsh interface ipv4 show excludedportrange protocol=tcp` lists them. Print the
current address with `redsun service status`:

```bash
$ redsun service status
http://127.0.0.1:49374
```

You can change this config with the `redsun service` command.

### Remote access

To connect from anywhere, pair through an [OpenTunnel](https://github.com/anomalyco/opentunnel)
remote address:

```bash
$ redsun pair --remote
```

The first time it turns remote access on, it asks before going ahead:

```text
▲  This will expose your redsun server to the internet.
│  Traffic is end-to-end encrypted, and access requires your server password.
│  To pair locally instead, run `redsun pair` without the --remote flag.
│
◆  Expose your server to the internet?
│  ● Yes / ○ No
```

Without an interactive terminal, the command fails unless you pass `--yes` to
accept. Once accepted, later runs skip the prompt, even after remote access has
been turned off with `redsun service set remote false`.

Remote access uses the public relay at `opentunnel.xyz`. To use your own
OpenTunnel server instead, set `OPENTUNNEL_API` to its URL. `pair --remote`
creates the tunnel from your shell and the background server connects it, so
both need the variable:

```bash
$ redsun service set env OPENTUNNEL_API https://tunnel.example.com
$ OPENTUNNEL_API=https://tunnel.example.com redsun pair --remote
```

A device keeps one tunnel, on the relay that created it. To move to another
relay, first delete that tunnel with the
[OpenTunnel CLI](https://github.com/anomalyco/opentunnel), with `OPENTUNNEL_API`
pointing at the old relay (unset for `opentunnel.xyz`), then turn remote access
on again as above:

```bash
$ opentunnel delete --yes
```

## Configure

Set any option with `redsun service set`:

```bash
# Listen on every network interface
$ redsun service set hostname 0.0.0.0

# Use a fixed port instead of the channel default
$ redsun service set port 49374

# Replace the generated password
$ redsun service set password "a-long-secret"

# Allow a web client served from another origin
$ redsun service set cors https://app.example.com,https://other.example.com

# Pass an environment variable to the server process
$ redsun service set env OPENCODE_LOG_LEVEL DEBUG
```

Changing a setting stops the background server. Start it again to apply the new config:

```bash
$ redsun service start
```

## Standalone

`redsun serve` runs the same server in the foreground instead of through the
shared background service.

```bash
$ redsun serve --hostname 0.0.0.0 --port 4096
server listening on http://0.0.0.0:4096
server password <password>
```

Use it when you want to:

- Run redsun on a shared, always-on, or remote host, then connect clients with
  `redsun --server <url>`.
- Control the hostname, port, and CORS origins for a single process.
- Run under a supervisor like systemd, Docker, or another environment that expects
  a foreground process.
- Keep a dedicated server instead of the shared background service.

Connect a client to it with `--server`:

```bash
$ redsun --server http://127.0.0.1:4096
```

### Authentication

Set `OPENCODE_PASSWORD` to use a fixed password instead of a generated one. The
same variable gives the password to `redsun --server`.

```bash
$ OPENCODE_PASSWORD="a-long-secret" redsun serve --port 4096
$ OPENCODE_PASSWORD="a-long-secret" redsun --server http://127.0.0.1:4096
```

Other HTTP clients use Basic auth. The username is always `opencode`, and only
the password can be changed.

```bash
$ curl -u opencode:a-long-secret http://127.0.0.1:4096/api/info
```

`redsun service set password` only applies to the managed background service. `redsun serve` reads
`OPENCODE_PASSWORD` and otherwise generates a new password on every start.

### Docker

Each release publishes an image to `ghcr.io/anomalyco/opencode`, tagged with its version. The image's entrypoint is
`opencode`, which starts the TUI, so pass `serve`. Bind to `0.0.0.0`: the default `127.0.0.1` is only reachable
inside the container.

```bash
$ docker run -d --name redsun -p 4096:4096 \
    -e OPENCODE_PASSWORD="a-long-secret" \
    -e ANTHROPIC_API_KEY \
    -v opencode-data:/root/.local/share/redsun \
    -v opencode-config:/root/.config/redsun \
    -v "$PWD":/workspace -w /workspace \
    ghcr.io/anomalyco/opencode:<version> serve --hostname 0.0.0.0 --port 4096
```

- Set `OPENCODE_PASSWORD` so the password stays the same across restarts.
- Mount the data directory, `/root/.local/share/redsun`. It holds the database with your sessions, and they are lost
  with the container otherwise. Mount the config directory, `/root/.config/redsun`, to keep your global config.
- Check readiness with `curl -u opencode:a-long-secret http://127.0.0.1:4096/api/info`.
