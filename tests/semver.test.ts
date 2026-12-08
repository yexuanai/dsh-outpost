import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareVersionStrings, parseVersion, satisfiesRange } from '../src/semver.ts'

test('parseVersion accepts v-prefix and prerelease identifiers', () => {
  assert.deepEqual(parseVersion('v1.2.3'), { major: 1, minor: 2, patch: 3, prerelease: [] })
  assert.deepEqual(parseVersion('0.2.3-alpha.4'), { major: 0, minor: 2, patch: 3, prerelease: ['alpha', 4] })
  assert.equal(parseVersion('1.2'), undefined)
  assert.equal(parseVersion('node'), undefined)
})

test('compareVersionStrings orders releases, prereleases and numeric identifiers', () => {
  assert.equal(compareVersionStrings('1.0.0', '1.0.0'), 0)
  assert.ok(compareVersionStrings('1.0.1', '1.0.0') > 0)
  assert.ok(compareVersionStrings('1.0.0-alpha.4', '1.0.0') < 0)
  assert.ok(compareVersionStrings('1.0.0-alpha.10', '1.0.0-alpha.9') > 0)
  assert.ok(compareVersionStrings('1.0.0-alpha', '1.0.0-beta') < 0)
})

test('satisfiesRange handles caret, lower bound and alternatives', () => {
  assert.equal(satisfiesRange('24.22.3', '^24.22.3 || >=26.13.1'), true)
  assert.equal(satisfiesRange('24.21.0', '^24.22.3 || >=26.13.1'), false)
  assert.equal(satisfiesRange('25.0.0', '^24.22.3 || >=26.13.1'), false)
  assert.equal(satisfiesRange('26.13.1', '^24.22.3 || >=26.13.1'), true)
  assert.equal(satisfiesRange('0.2.3', '^0.2.0'), true)
  assert.equal(satisfiesRange('0.3.0', '^0.2.0'), false)
  assert.equal(satisfiesRange('garbage', '^1.0.0'), false)
})
