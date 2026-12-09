/**
 * Install dsh on the remote host.
 *
 * `npm` installs the published CLI into a prefix under the SSH user's home,
 * so no root is needed. `executable` uploads a self-contained dsh executable
 * over the SSH standard input, verifies its digest on the host, and publishes
 * it atomically; it is the path for hosts without a supported Node.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { assertArgument, RemoteError } from './errors.ts'
import { remoteScript, shq } from './posix.ts'
import { DEFAULT_INSTALL_DIR } from './probe.ts'
import type { SshClient } from './ssh.ts'
import type { InstallOptions } from './types.ts'

/** Deadline of one install; npm downloads the whole dsh dependency tree. */
export const INSTALL_TIMEOUT_MS = 600_000

/** Default npm registry. */
export const DEFAULT_REGISTRY = 'https://registry.npmjs.org'

/** Remote prefix that holds the installation. */
export function remotePrefix(home: string, installDir = DEFAULT_INSTALL_DIR): string {
  return `${home.replace(/\/$/, '')}/${installDir.replace(/^\/|\/$/g, '')}`
}

/** Remote path of the installed dsh executable. */
export function remoteDshPath(home: string, installDir?: string | undefined): string {
  return `${remotePrefix(home, installDir)}/bin/dsh`
}

/** Install dsh with npm on the host; returns the absolute executable path. */
export async function installWithNpm(ssh: SshClient, options: InstallOptions, home: string): Promise<string> {
  assertArgument(options.version.trim() !== '', 'install version is required')
  const installDir = options.installDir ?? DEFAULT_INSTALL_DIR
  // A chosen Node supplies npm and is recorded so later starts find it before the PATH's Node.
  const nodeSetup = options.nodePath === undefined
    ? ''
    : `NODE_DIR=$(dirname ${shq(options.nodePath)})\nexport PATH="$NODE_DIR:$PATH"\nprintf 'export PATH=%s:$PATH\\n' "$NODE_DIR" > "$PREFIX/env.sh"\nNPM="$NODE_DIR/npm"`
  const npmLiteral = options.nodePath === undefined ? shq(options.npmPath ?? 'npm') : ''
  const script = remoteScript(`
PREFIX="$HOME/${installDir.replace(/^\/|\/$/g, '')}"
${nodeSetup}
${npmLiteral === '' ? '' : `NPM=${npmLiteral}`}
mkdir -p "$PREFIX"
${nodeSetup}
"$NPM" install --global --prefix "$PREFIX" --no-audit --no-fund --loglevel=error --registry ${shq(options.registry ?? DEFAULT_REGISTRY)} ${shq(`@deepseek-ai/dsh@${options.version}`)}
test -x "$PREFIX/bin/dsh"
"$PREFIX/bin/dsh" --version
`)
  const result = await ssh.run(script, { timeoutMs: INSTALL_TIMEOUT_MS })
  if (result.code !== 0) {
    throw new RemoteError('INSTALL_FAILED', `npm could not install dsh ${options.version}`, { stderr: result.stderr.trim() })
  }
  return remoteDshPath(home, installDir)
}

/**
 * Upload a local executable, verify its SHA-256 on the host, and move it into
 * place; returns the remote executable path.
 */
export async function installExecutable(ssh: SshClient, options: InstallOptions & { home: string }): Promise<string> {
  assertArgument(options.executablePath !== undefined, 'executablePath is required for the executable method')
  const bytes = await readFile(options.executablePath)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const dir = `${remotePrefix(options.home, options.installDir)}/bin`
  const script = remoteScript(`
mkdir -p ${shq(dir)}
TMP="$(mktemp ${shq(`${dir}/.dsh.upload.XXXXXX`)})"
cat > "$TMP"
if command -v sha256sum >/dev/null 2>&1; then printf '%s  %s\\n' ${shq(sha256)} "$TMP" | sha256sum -c - >/dev/null
else printf '%s  %s\\n' ${shq(sha256)} "$TMP" | shasum -a 256 -c - >/dev/null; fi
chmod 755 "$TMP"
mv -f "$TMP" ${shq(`${dir}/dsh`)}
${shq(`${dir}/dsh`)} --version
`)
  const result = await ssh.run(script, { stdin: bytes, timeoutMs: INSTALL_TIMEOUT_MS })
  if (result.code !== 0) {
    throw new RemoteError('INSTALL_FAILED', 'the uploaded executable failed verification or execution', { stderr: result.stderr.trim() })
  }
  return `${dir}/dsh`
}
