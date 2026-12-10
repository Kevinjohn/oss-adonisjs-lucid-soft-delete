/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { test } from '@japa/runner'
import { clusterInUse, startManagedPostgres } from '../../bin/helpers/consumer/managed_postgres.ts'

test.group('managed consumer PostgreSQL', () => {
  test('owns a cluster it starts', ({ assert }) => {
    const ownership = { owned: false }
    startManagedPostgres({ isRunning: () => false, start: () => 'server started' }, ownership)
    assert.isTrue(ownership.owned)
  })

  test('refuses a running cluster without starting it', ({ assert }) => {
    const ownership = { owned: false }
    let started = false
    assert.throws(
      () =>
        startManagedPostgres(
          {
            isRunning: () => true,
            start: () => {
              started = true
              return ''
            },
          },
          ownership
        ),
      clusterInUse
    )
    assert.isFalse(started)
    assert.isFalse(ownership.owned)
  })

  test('disowns a cluster another run started on {$self}')
    .with(['the same port', 'another port'])
    .run(({ assert }, port) => {
      const ownership = { owned: false }
      const start =
        port === 'the same port'
          ? () => 'already running on port 55432'
          : () => {
              throw new Error('bash bin/pg.sh start failed (1): cluster already running on port 1')
            }
      assert.throws(
        () => startManagedPostgres({ isRunning: () => false, start }, ownership),
        clusterInUse
      )
      assert.isFalse(ownership.owned)
    })

  test('keeps ownership when the start itself fails, so cleanup stops it', ({ assert }) => {
    const ownership = { owned: false }
    const failure = new Error('bash bin/pg.sh start failed (130)')
    assert.throws(
      () =>
        startManagedPostgres(
          {
            isRunning: () => false,
            start: () => {
              throw failure
            },
          },
          ownership
        ),
      failure.message
    )
    assert.isTrue(ownership.owned)
  })
})
