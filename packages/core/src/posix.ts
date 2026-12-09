/**
 * POSIX shell quoting and small script helpers.
 *
 * Every string that reaches a remote shell goes through {@link shq}, so a
 * hostile or merely unusual value cannot change the command's structure.
 */

/** Quote one value for POSIX `sh`: single quotes with `'\''` for inner quotes. */
export function shq(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`
}

/** Join already-quoted or safe words into one command line. */
export function cmd(...words: readonly string[]): string {
  return words.join(' ')
}

/**
 * Build a remote script that fails on errors and unbound variables, ending
 * with `exit` so a trailing shell prompt cannot swallow the command.
 */
export function remoteScript(body: string): string {
  return `set -eu\n${body.trim()}\nexit\n`
}

/** Indent a multi-line value for embedding in a heredoc-free script. */
export function indent(value: string, spaces = 2): string {
  const pad = ' '.repeat(spaces)
  return value.split('\n').map(line => (line === '' ? '' : pad + line)).join('\n')
}
