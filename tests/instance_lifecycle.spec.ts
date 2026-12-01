/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { compose } from '@adonisjs/core/helpers'
import { afterDelete, BaseModel, beforeDelete, column } from '@adonisjs/lucid/orm'
import { test } from '@japa/runner'
import { withSoftDeletes } from '../src/mixin.ts'
import { errors } from '../index.ts'
import { createDatabase, createTables } from './helpers.ts'

test.group('Instance lifecycle re-entry and stale projections', (group) => {
  class Character extends compose(BaseModel, withSoftDeletes) {
    static table = 'users'

    static beforeDeletion?: (record: Character) => Promise<void>
    static afterDeletion?: (record: Character) => Promise<void>

    @column({ isPrimary: true })
    declare id: number

    @column()
    declare username: string

    @column()
    declare email: string

    @beforeDelete()
    static async runBeforeDeletion(record: Character) {
      await this.beforeDeletion?.(record)
    }

    @afterDelete()
    static async runAfterDeletion(record: Character) {
      await this.afterDeletion?.(record)
    }
  }

  group.each.setup(() => {
    return () => {
      Character.beforeDeletion = undefined
      Character.afterDeletion = undefined
    }
  })

  test('restores a soft-deleted instance inside afterDelete', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const raven = await Character.create({ username: 'Raven', email: 'raven@example.test' })
    let observed: { deleted: boolean; trashed: boolean } | undefined
    Character.afterDeletion = async (record) => {
      observed = { deleted: record.$isDeleted, trashed: record.trashed }
      await record.restore()
    }

    await raven.delete()

    assert.deepEqual(observed, { deleted: false, trashed: true })
    assert.isFalse(raven.trashed)
    const stored = await Character.findOrFail(raven.id)
    assert.isNull(stored.deletedAt)
  })

  test('skips a repeated soft delete inside afterDelete', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const cyborg = await Character.create({ username: 'Cyborg', email: 'cyborg@example.test' })
    let calls = 0
    Character.afterDeletion = async (record) => {
      if (++calls === 1) await record.delete()
    }

    await cyborg.delete()

    assert.equal(calls, 1)
    assert.isFalse(cyborg.$isDeleted)
    const stored = await Character.withTrashed().where('id', cyborg.id).firstOrFail()
    assert.isTrue(stored.trashed)
  })

  test('retains a physical deletion performed inside a soft delete afterDelete hook', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const beast = await Character.create({ username: 'Beast', email: 'beast@example.test' })
    Character.afterDeletion = async (record) => {
      await record.forceDeleteQuietly()
    }

    await beast.delete()

    assert.isTrue(beast.$isDeleted)
    assert.isFalse(beast.$forceDelete)
    assert.isNull(await Character.withTrashed().where('id', beast.id).first())
    await assert.rejects(() => beast.restore(), errors.E_MODEL_FORCE_DELETED)
  })

  test('keeps force intent scoped to its call while another delete runs', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const storm = await Character.create({ username: 'Storm', email: 'storm@example.test' })
    const enteredHook = Promise.withResolvers<void>()
    const finishHook = Promise.withResolvers<void>()
    const observations: boolean[] = []
    Character.beforeDeletion = async (record) => {
      observations.push(record.$forceDelete)
      enteredHook.resolve()
      await finishHook.promise
      await record.deleteQuietly()
      observations.push(record.$forceDelete)
      throw new Error('Cancel physical deletion before its write')
    }

    const forced = assert.rejects(
      () => storm.forceDelete(),
      'Cancel physical deletion before its write'
    )
    await enteredHook.promise
    try {
      observations.push(storm.$forceDelete)
      await storm.deleteQuietly()
    } finally {
      finishHook.resolve()
      await forced
    }

    assert.deepEqual(observations, [true, false, true])
    assert.isFalse(storm.$forceDelete)
    assert.isFalse(storm.$isDeleted)
    assert.isTrue(storm.trashed)
    const stored = await Character.withTrashed().where('id', storm.id).firstOrFail()
    assert.isTrue(stored.trashed)
  })

  test('only reads the database when a projected row was physically deleted', async ({
    assert,
  }) => {
    const statements: string[] = []
    const db = await createDatabase()
    db.connection()
      .getWriteClient()
      .on('query', (event) => statements.push(event.sql))
    await createTables(db)
    const vision = await Character.create({ username: 'Vision', email: 'vision@example.test' })
    const projected = await Character.query().select('id').where('id', vision.id).firstOrFail()
    const quietProjection = await Character.query()
      .select('id')
      .where('id', vision.id)
      .firstOrFail()
    await vision.forceDeleteQuietly()
    Character.beforeDeletion = async () => {
      assert.fail('A missing row must skip delete hooks')
    }
    projected.username = 'White Vision'
    quietProjection.username = 'White Vision'
    statements.length = 0

    await projected.delete()
    await quietProjection.deleteQuietly()

    assert.lengthOf(statements, 2)
    assert.isTrue(statements.every((sql) => /^select\b/i.test(sql)))
    for (const record of [projected, quietProjection]) {
      assert.isTrue(record.$isDeleted)
      assert.notProperty(record.$attributes, 'deletedAt')
      assert.equal(record.$dirty.username, 'White Vision')
      await assert.rejects(() => record.restore(), errors.E_MODEL_FORCE_DELETED)
    }
  })
})
