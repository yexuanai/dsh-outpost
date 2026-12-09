/**
 * Public types of `dsh-outpost`.
 *
 * This file contains only types; runtime code lives in the sibling modules.
 */

/** SSH destination plus the local OpenSSH options that reach it. */
export interface SshTarget {
  /** OpenSSH destination or alias from the user's configuration. */
  host: string
  /** Remote login user; omitted to let the SSH configuration decide. */
  user?: string | undefined
  /** Remote port; omitted to let the SSH configuration decide. */
  port?: number | undefined
  /** Configuration file passed with `-F`. */
  configFile?: string | undefined
  /** Private key passed with `-i`. */
  identityFile?: string | undefined
  /** Executable argv prefix for `ssh`, without options. */
  ssh?: string[] | undefined
  /** Executable argv prefix for `ssh-keygen`, without options. */
  sshKeygen?: string[] | undefined
  /** Executable argv prefix for `ssh-keyscan`, without options. */
  sshKeyscan?: string[] | undefined
  /** Connection and command deadline, in milliseconds. */
  connectTimeoutMs?: number | undefined
  /** File that receives trusted host keys; its keys are required with strict checking. */
  knownHostsFile?: string | undefined
  /** `SHA256:` fingerprints accepted for a host missing from `knownHostsFile`. */
  hostKeys?: string[] | undefined
  /** Accept an unknown host after recording its key (trust on first use). */
  acceptUnknownHost?: boolean | undefined
  /** ControlMaster socket path; multiplexing is enabled only when set, on POSIX. */
  controlPath?: string | undefined
}

/** How the remote dsh was installed, or should be. */
export type InstallMethod = 'npm' | 'executable'

/** What the setup should do with the remote host. */
export type ProbeAction = 'reuse' | 'install' | 'upgrade' | 'blocked'

/** Facts the probe reads from the remote host without changing it. */
export interface ProbeReport {
  /** Home directory of the SSH user. */
  home: string
  /** `linux` or `darwin`; other platforms are unsupported. */
  platform: string
  /** `uname -m` output, such as `x86_64` or `arm64`. */
  arch: string
  /** Absolute path of the Node executable, when present. */
  nodePath?: string | undefined
  /** Node version, such as `v24.22.3`, when present. */
  nodeVersion?: string | undefined
  /** Whether `nodeVersion` satisfies the range dsh requires. */
  nodeSatisfies: boolean
  /** Absolute path of the npm executable, when present. */
  npmPath?: string | undefined
  /** Absolute path of a dsh executable, when present. */
  dshPath?: string | undefined
  /** Version reported by that executable, when present. */
  dshVersion?: string | undefined
  /** Whether a user-level `systemctl` answers on the host. */
  systemdUser: boolean
  /** Decision for the requested version. */
  action: ProbeAction
  /** Human-readable reason when `action` is `blocked`. */
  blockedReason?: string | undefined
}

/** Options of the install step. */
export interface InstallOptions {
  /** Exact dsh version to install, such as `0.2.3-alpha.4`. */
  version: string
  /** Install path; `npm` needs Node on the host, `executable` uploads a file. */
  method: InstallMethod
  /** npm registry base URL. */
  registry?: string | undefined
  /** Remote npm executable path, for `method: 'npm'`; defaults to `npm` on PATH. */
  npmPath?: string | undefined
  /** Remote Node executable to use instead of the one on PATH; its directory is recorded for starting dsh. */
  nodePath?: string | undefined
  /** Local executable to upload, for `method: 'executable'`. */
  executablePath?: string | undefined
  /** Remote installation prefix, relative to the home directory. */
  installDir?: string | undefined
}

/** Running dsh on the remote host. */
export interface RemoteEndpoint {
  /** PID of the dsh process on the host. */
  pid: number
  /** Port the dsh web server listens on, on the host. */
  port: number
  /** Launch URL carrying the process token, as dsh printed it. */
  url: string
  /** Launch token, extracted from `url`. */
  token: string
}

/** Result of a successful connection. */
export interface Connection extends RemoteEndpoint {
  /** Local port forwarding to the remote port, when a tunnel was opened. */
  localPort?: number | undefined
  /** Local URL to open in a browser, when a tunnel was opened. */
  localUrl?: string | undefined
  /** Close the local port forwarding; absent when no tunnel was opened. */
  close?: (() => Promise<void>) | undefined
}

/** Named phases of a setup, in execution order. */
export type SetupPhase = 'connect' | 'trust' | 'probe' | 'install' | 'configure' | 'start' | 'tunnel' | 'ready'

/** Progress notification from a running setup. */
export interface SetupProgress {
  /** Phase that started. */
  phase: SetupPhase
  /** One-line description of what the phase does. */
  message: string
  /** Report produced by the `probe` phase; present on later phases. */
  report?: ProbeReport | undefined
}

/** Options of a full setup. */
export interface SetupOptions {
  /** Exact dsh version to install when the host has none or an older one. */
  version: string
  /** How to install; defaults to `npm` when the host has Node, else `executable`. */
  method?: InstallMethod | undefined
  /** npm registry base URL. */
  registry?: string | undefined
  /** Remote Node executable for the probe and the npm install; see `InstallOptions.nodePath`. */
  nodePath?: string | undefined
/** Local executable to upload when `method` is `executable`. */
  executablePath?: string | undefined
  /** Environment variables for the remote dsh process, such as `DEEPSEEK_API_KEY`. */
  env?: Record<string, string> | undefined
  /** Remote Harness home directory; defaults to `~/.dsh-outpost/home`. */
  dshHome?: string | undefined
  /** Remote port for the dsh web server; `0` picks a free one. */
  remotePort?: number | undefined
  /** Open a local port forwarding after start. Default true. */
  tunnel?: boolean | undefined
  /** Name used for the remote run directory; defaults to the host name. */
  name?: string | undefined
}
