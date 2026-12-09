/**
 * `dsh-outpost`: provision a DeepSeek Harness runtime on a remote POSIX host
 * over SSH and connect to it from the local machine.
 *
 * @example
 * ```ts
 * import { RemoteSetup, SshClient } from 'dsh-outpost'
 * const ssh = new SshClient({ host: 'cloud', knownHostsFile: './known_hosts', acceptUnknownHost: true })
 * const setup = new RemoteSetup(ssh, progress => console.error(`[${progress.phase}] ${progress.message}`))
 * const connection = await setup.setup({ version: '0.2.3-alpha.4', env: { DEEPSEEK_API_KEY } })
 * console.log(connection.localUrl)
 * ```
 * @module dsh-outpost
 */

export { RemoteError, assertArgument, type RemoteErrorCode } from './errors.ts'
export { shq, cmd, remoteScript, indent } from './posix.ts'
export { parseVersion, compareVersions, compareVersionStrings, satisfiesRange, type SemVer } from './semver.ts'
export { localRunner, type CommandRunner, type RunOptions, type RunResult } from './runner.ts'
export { SshClient, freeLocalPort, type ScannedHostKey, type Tunnel, type TunnelSpawner } from './ssh.ts'
export { DSH_NODE_RANGE, DEFAULT_INSTALL_DIR, SUPPORTED_PLATFORMS, PROBE_SCRIPT, probeHost, parseProbe, decide, extractVersion } from './probe.ts'
export { DEFAULT_REGISTRY, installWithNpm, installExecutable, remotePrefix, remoteDshPath } from './install.ts'
export { remotePaths, safeName, parseEndpoint, readRuntime, startRemote, stopRemote, readLog, type RemotePaths, type StartOptions } from './supervisor.ts'
export { RemoteSetup, localUrlFor, describeProbe, type ConnectOptions } from './setup.ts'
export type {
  SshTarget,
  InstallMethod,
  ProbeAction,
  ProbeReport,
  InstallOptions,
  RemoteEndpoint,
  Connection,
  SetupPhase,
  SetupProgress,
  SetupOptions,
} from './types.ts'
