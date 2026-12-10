/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { test } from '@japa/runner'
import { parseConsumerArguments } from '../../bin/helpers/consumer/arguments.ts'

test.group('consumer arguments', () => {
  test('defaults to every profile on both databases', ({ assert }) => {
    assert.deepEqual(parseConsumerArguments([]), {
      profiles: ['floor', 'latest'],
      databases: ['sqlite', 'pg'],
    })
  })

  test('selects one profile and one database', ({ assert }) => {
    assert.deepEqual(parseConsumerArguments(['--database=pg', '--profile=floor']), {
      profiles: ['floor'],
      databases: ['pg'],
    })
    assert.deepEqual(parseConsumerArguments(['--profile=all', '--database=sqlite']), {
      profiles: ['floor', 'latest'],
      databases: ['sqlite'],
    })
  })

  test('rejects {$self}')
    .with([
      ['--profile=minimum'],
      ['--database=mysql'],
      ['--compatibility=latest'],
      ['--profile=floor', '--profile=latest'],
      ['--database=pg', '--database=pg'],
      ['--profile'],
      ['--profile='],
      ['profile=floor'],
    ])
    .run(({ assert }, argv) => {
      assert.throws(() => parseConsumerArguments(argv), /^Usage: node bin\/test_consumer\.ts/)
    })
})
