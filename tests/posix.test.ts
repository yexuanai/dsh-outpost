import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cmd, remoteScript, shq } from '../src/posix.ts'

test('shq single-quotes values and escapes inner quotes', () => {
  assert.equal(shq(`it's`), `'it'"'"'s'`)
  assert.equal(shq('a b;rm -rf /'), `'a b;rm -rf /'`)
  assert.equal(shq(''), `''`)
})

test('cmd joins words and remoteScript adds strict mode and exit', () => {
  assert.equal(cmd('a', 'b'), 'a b')
  const script = remoteScript('echo hi')
  assert.ok(script.startsWith('set -eu\n'))
  assert.ok(script.endsWith('\nexit\n'))
  assert.ok(script.includes('echo hi'))
})
