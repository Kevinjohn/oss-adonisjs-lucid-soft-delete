/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'

/** Other specs install the macros on the shared Lucid prototype in the Japa process. */
function runFixture(name: string) {
  const fixture = fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))
  const result = spawnSync(process.execPath, ['--import=@poppinss/ts-exec', fixture], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
    timeout: 10_000,
  })
  if (result.error) throw result.error
  return result
}

test.group('Provider', () => {
  test('application boot installs lifecycle macros used by native Lucid queries', ({ assert }) => {
    const result = runFixture('provider_app.ts')
    assert.equal(result.status, 0, result.stderr)
  })

  test('composing a model installs the query builder patch without the provider', ({ assert }) => {
    const result = runFixture('mixin_app.ts')
    assert.equal(result.status, 0, result.stderr)
  })
})
