/**
 * Read-only probe of the remote host.
 *
 * The script runs under POSIX `sh`, changes nothing, and prints one JSON line.
 */
import { RemoteError } from './errors.ts'
import { remoteScript, shq } from './posix.ts'
import { satisfiesRange } from './semver.ts'
import type { SshClient } from './ssh.ts'
import type { ProbeReport } from './types.ts'

/** Node range the dsh CLI declares in its `engines` field. */
export const DSH_NODE_RANGE = '^24.22.3 || >=26.13.1'

/** Remote installation prefix, relative to the SSH user's home directory. */
export const DEFAULT_INSTALL_DIR = '.dsh-outpost'

/** Platforms the SSH tooling and dsh runtime support as a remote endpoint. */
export const SUPPORTED_PLATFORMS: ReadonlySet<string> = new Set(['linux', 'darwin'])

/**
 * The probe script. `nodePath` names a Node executable to inspect instead of
 * the one on PATH; the script needs no other client-side substitution.
 */
export function probeScript(nodePath?: string | undefined): string {
  const pick = nodePath === undefined ? 'command -v node 2>/dev/null || true' : `test -x ${shq(nodePath)} && echo ${shq(nodePath)} || true`
  return remoteScript(`
HOME_DIR="\${HOME:-}"
[ -n "$HOME_DIR" ] || { echo "remote shell has no HOME" >&2; exit 3; }
PLATFORM=$(uname -s | tr '[:upper:]' '[:lower:]')
ARCH=$(uname -m)
NODE_PATH=$(${pick})
NODE_VERSION=
if [ -n "$NODE_PATH" ]; then NODE_VERSION=$("$NODE_PATH" -v 2>/dev/null || true); fi
NPM_PATH=$(command -v npm 2>/dev/null || true)
PREFIX="$HOME_DIR/${DEFAULT_INSTALL_DIR}"
DSH_PATH=""
if [ -x "$PREFIX/bin/dsh" ]; then DSH_PATH="$PREFIX/bin/dsh"; else DSH_PATH=$(command -v dsh 2>/dev/null || true); fi
DSH_VERSION=
if [ -n "$DSH_PATH" ]; then DSH_VERSION=$("$DSH_PATH" --version 2>/dev/null | head -n 1 || true); fi
SYSTEMD=no
if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then SYSTEMD=yes; fi
printf '{"home":"%s","platform":"%s","arch":"%s","nodePath":"%s","nodeVersion":"%s","npmPath":"%s","dshPath":"%s","dshVersion":"%s","systemdUser":"%s"}\\n' \\
  "$HOME_DIR" "$PLATFORM" "$ARCH" "$NODE_PATH" "$NODE_VERSION" "$NPM_PATH" "$DSH_PATH" "$DSH_VERSION" "$SYSTEMD"
`)
}

/** The probe script for the Node on PATH. */
export const PROBE_SCRIPT = probeScript()

/** JSON line the probe script prints. */
interface RawProbe {
  home: string
  platform: string
  arch: string
  nodePath: string
  nodeVersion: string
  npmPath: string
  dshPath: string
  dshVersion: string
  systemdUser: string
}

/** Extract the first semantic version from a command's output. */
export function extractVersion(output: string): string | undefined {
  return /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/.exec(output)?.[0]
}

/**
 * Turn the probe's output into a report and decide what to do for `wantVersion`.
 * @param stdout - the probe script's standard output.
 * @param wantVersion - the dsh version the caller wants on the host.
 * @returns the report with its `action`.
 * @throws RemoteError `PROBE_INVALID` when the output is not a probe result.
 */
export function parseProbe(stdout: string, wantVersion: string): ProbeReport {
  const line = stdout.split('\n').map(part => part.trim()).find(part => part.startsWith('{'))
  if (line === undefined) throw new RemoteError('PROBE_INVALID', 'probe printed no result', { stdout })
  let raw: Partial<RawProbe>
  try {
    raw = JSON.parse(line) as Partial<RawProbe>
  } catch (error) {
    throw new RemoteError('PROBE_INVALID', 'probe printed malformed JSON', { stdout }, { cause: error })
  }
  if (typeof raw.home !== 'string' || typeof raw.platform !== 'string' || typeof raw.arch !== 'string') {
    throw new RemoteError('PROBE_INVALID', 'probe result lacks home, platform or arch', { stdout })
  }
  const text = (value: string | undefined) => (value ?? '').trim()
  const nodeVersion = text(raw.nodeVersion)
  const dshVersion = extractVersion(text(raw.dshVersion))
  const report: ProbeReport = {
    home: raw.home,
    platform: raw.platform,
    arch: raw.arch,
    nodePath: text(raw.nodePath) || undefined,
    nodeVersion: nodeVersion || undefined,
    nodeSatisfies: nodeVersion !== '' && satisfiesRange(nodeVersion, DSH_NODE_RANGE),
    npmPath: text(raw.npmPath) || undefined,
    dshPath: text(raw.dshPath) || undefined,
    dshVersion,
    systemdUser: text(raw.systemdUser) === 'yes',
    action: 'install',
  }
  return decide(report, wantVersion)
}

/** Set `report.action` for the requested version. */
export function decide(report: ProbeReport, wantVersion: string): ProbeReport {
  if (!SUPPORTED_PLATFORMS.has(report.platform)) {
    return { ...report, action: 'blocked', blockedReason: `unsupported platform "${report.platform}"` }
  }
  if (report.dshVersion === undefined || report.dshPath === undefined) return { ...report, action: 'install' }
  if (report.dshVersion === wantVersion) return { ...report, action: 'reuse' }
  const order = compareSafe(report.dshVersion, wantVersion)
  if (order > 0) {
    return {
      ...report,
      action: 'blocked',
      blockedReason: `host has dsh ${report.dshVersion}, newer than the requested ${wantVersion}; downgrade is refused`,
    }
  }
  return { ...report, action: 'upgrade' }
}

function compareSafe(a: string, b: string): number {
  const parse = (value: string) => /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(value)
  const ma = parse(a)
  const mb = parse(b)
  if (ma === null || mb === null) return 1
  for (const index of [1, 2, 3]) {
    const diff = Number(ma[index]) - Number(mb[index])
    if (diff !== 0) return diff
  }
  const pa = ma[4] ?? ''
  const pb = mb[4] ?? ''
  if (pa === pb) return 0
  if (pa === '') return 1
  if (pb === '') return -1
  return pa < pb ? -1 : 1
}

/** Run the probe on `ssh`, inspecting `nodePath` instead of the Node on PATH when given. */
export async function probeHost(ssh: SshClient, wantVersion: string, nodePath?: string | undefined): Promise<ProbeReport> {
  return parseProbe(await ssh.runChecked(probeScript(nodePath)), wantVersion)
}
