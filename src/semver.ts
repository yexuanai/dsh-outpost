/**
 * Minimal semantic-version comparison for Node and dsh versions.
 *
 * It supports the range shapes dsh uses (`^24.22.3 || >=26.13.1`) and
 * prerelease versions (`0.2.3-alpha.4`); it is not a general semver
 * implementation.
 */

/** Parsed semantic version. */
export interface SemVer {
  major: number
  minor: number
  patch: number
  /** Prerelease identifiers, such as `['alpha', 4]`; empty for a release. */
  prerelease: readonly (string | number)[]
}

/** Parse `v1.2.3`, `1.2.3-alpha.4`; returns undefined for anything else. */
export function parseVersion(input: string): SemVer | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(input.trim())
  if (match === null) return undefined
  const prerelease = (match[4] ?? '').split('.').filter(part => part !== '').map(part => (/^\d+$/.test(part) ? Number(part) : part))
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease }
}

/** Numeric identifiers compare numerically and are lower than alphanumeric ones. */
function compareIdentifier(a: string | number, b: string | number): number {
  const aNum = typeof a === 'number'
  const bNum = typeof b === 'number'
  if (aNum && bNum) return a - b
  if (aNum !== bNum) return aNum ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}

/** Compare two versions: negative when `a` is older, positive when newer. */
export function compareVersions(a: SemVer, b: SemVer): number {
  for (const key of ['major', 'minor', 'patch'] as const) {
    const diff = a[key] - b[key]
    if (diff !== 0) return diff
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0
  // A release is newer than any of its prereleases.
  if (a.prerelease.length === 0) return 1
  if (b.prerelease.length === 0) return -1
  const length = Math.max(a.prerelease.length, b.prerelease.length)
  for (let index = 0; index < length; index++) {
    const ai = a.prerelease[index]
    const bi = b.prerelease[index]
    if (ai === undefined) return -1
    if (bi === undefined) return 1
    const diff = compareIdentifier(ai, bi)
    if (diff !== 0) return diff
  }
  return 0
}

/** Compare two version strings; throws `INVALID_ARGUMENT` when one is malformed. */
export function compareVersionStrings(a: string, b: string): number {
  const va = parseVersion(a)
  const vb = parseVersion(b)
  if (va === undefined || vb === undefined) throw new Error(`invalid version: ${va === undefined ? a : b}`)
  return compareVersions(va, vb)
}

/** Whether `version` satisfies one comparator, such as `^24.22.3` or `>=26.13.1`. */
function satisfiesComparator(version: SemVer, comparator: string): boolean {
  const match = /^(\^|>=|=)?v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/.exec(comparator.trim())
  if (match === null) return false
  const op = match[1] ?? '='
  const base: SemVer = { major: Number(match[2]), minor: Number(match[3]), patch: Number(match[4]), prerelease: [] }
  if (op === '=') return compareVersions(version, base) === 0
  if (op === '>=') return compareVersions(version, base) >= 0
  // Caret: at least the base, below the next major (next minor for 0.x).
  if (compareVersions(version, base) < 0) return false
  if (base.major === 0) {
    return version.major === 0 && (base.minor === 0 ? version.minor === 0 && version.patch >= base.patch : version.minor === base.minor)
  }
  return version.major === base.major
}

/**
 * Whether `version` satisfies a range of comparators separated by `||` or
 * spaces (spaces mean every comparator must hold).
 */
export function satisfiesRange(version: string, range: string): boolean {
  const parsed = parseVersion(version)
  if (parsed === undefined) return false
  return range.split('||').some(alternative => alternative.trim().split(/\s+/).every(comparator => satisfiesComparator(parsed, comparator)))
}
