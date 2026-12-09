# Remote dsh outposts

`dsh-outpost-plugin` adds a Host service to a DeepSeek Harness profile. It runs on the machine that hosts the dsh Web application and reaches a remote Linux or macOS host through OpenSSH.

## What it does

1. **Probe** the host read-only: platform, architecture, Node version and whether dsh is installed.
2. **Install dsh** when missing or older than the requested version, with npm into `~/.dsh-outpost` (no root), or by uploading a self-contained executable for hosts without a supported Node.
3. **Start `dsh web`** on the host under `nohup`, with its own Harness home under `~/.dsh-outpost/home`.
4. **Forward** a local port on the Host machine to the remote dsh and return the launch URL carrying the process token.

The remote dsh keeps running when the local connection closes. Reconnecting reuses the running instance.

## Configuration

Each entry under `hosts` describes one remote host:

| Field | Meaning |
|---|---|
| `id` | Name the UI uses to refer to the host |
| `host` | OpenSSH destination or alias |
| `user`, `port`, `identityFile`, `configFile` | Connection options passed to `ssh` |
| `knownHostsFile` | File holding the trusted host keys; its keys are required |
| `hostKeys` | `SHA256:` fingerprints accepted for an unknown host |
| `acceptUnknownHost` | Trust an unknown host after recording its key |
| `nodePath` | Remote Node executable to use instead of the one on PATH |
| `version` | dsh version to install (default `0.2.3-alpha.4`) |
| `env` | Environment variables for the remote dsh process, such as `DEEPSEEK_API_KEY` |

Every connection runs with `BatchMode`, strict host-key checking and no interactive authentication. A host whose key is not trusted is refused; its key is never re-trusted automatically after a change.

Edits to `hosts` made through Settings or a profile patch persist in the profile's `cordis.patch.yml`, like every dsh plugin configuration, and apply through configuration reload.

## Using the page

With the plugin enabled, **Plugins** lists *Remote dsh outposts*. The page shows every configured host with its running state and four actions: **Probe** reads the host's platform, Node and dsh facts; **Install and connect** streams every phase (trust, connect, probe, install, configure, start, tunnel, ready) and ends with the local link; **Connect** reuses a running runtime or starts one; **Stop** stops it. The link opens the remote dsh in a browser or can be copied. The form at the bottom appends a host to the plugin configuration: an id, the destination, an optional user and identity file, and whether to trust the host key on first connection.

## Limitations

- The forwarded port binds on the Host machine's `127.0.0.1`, so the browser must run on the same machine as the Host (Desktop, or a local `dsh web`). A Host reached over the network cannot forward to the visitor.
- Remote endpoints are Linux and macOS only. Windows hosts are not supported.
- The runtime is supervised by `nohup` only; a host restart needs a new connection to start it again.
