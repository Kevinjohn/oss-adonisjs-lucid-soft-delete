/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { compose } from '@adonisjs/core/helpers'
import {
  afterDelete,
  afterSave,
  afterUpdate,
  BaseModel,
  beforeDelete,
  beforeSave,
  beforeUpdate,
  column,
  ModelQueryBuilder,
} from '@adonisjs/lucid/orm'
import { getActiveTest, test } from '@japa/runner'
import { DateTime } from 'luxon'
import { withSoftDeletes } from '../src/mixin.ts'
import { errors } from '../index.ts'
import { extendModelQueryBuilder } from '../src/bindings/model_query_builder.ts'
import { createDatabase, createTables, dbClient } from './helpers.ts'

class LifecycleRecord extends compose(BaseModel, withSoftDeletes) {
  static table = 'users'
  static events: string[] = []
  static failOn:
    'beforeSave' | 'beforeDelete' | 'afterUpdate' | 'afterSave' | 'afterDelete' | null = null
  static shiftDeletedAt = false

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare username: string

  @column()
  declare email: string

  @column.dateTime({ autoCreate: true, autoUpdate: true })
  declare updatedAt: DateTime

  @beforeDelete()
  static recordBeforeDelete(_record: LifecycleRecord) {
    this.events.push('beforeDelete')
    if (this.failOn === 'beforeDelete') throw new Error('beforeDelete failed')
  }

  @beforeUpdate()
  static recordBeforeUpdate(record: LifecycleRecord) {
    this.events.push('beforeUpdate')
    if (this.shiftDeletedAt && record.deletedAt) {
      record.deletedAt = record.deletedAt.minus({ minutes: 1 })
    }
  }

  @beforeSave()
  static recordBeforeSave(_record: LifecycleRecord) {
    this.events.push('beforeSave')
    if (this.failOn === 'beforeSave') throw new Error('beforeSave failed')
  }

  @afterUpdate()
  static recordAfterUpdate(_record: LifecycleRecord) {
    this.events.push('afterUpdate')
    if (this.failOn === 'afterUpdate') throw new Error('afterUpdate failed')
  }

  @afterSave()
  static recordAfterSave(_record: LifecycleRecord) {
    this.events.push('afterSave')
    if (this.failOn === 'afterSave') throw new Error('afterSave failed')
  }

  @afterDelete()
  static recordAfterDelete(_record: LifecycleRecord) {
    this.events.push('afterDelete')
    if (this.failOn === 'afterDelete') throw new Error('afterDelete failed')
  }
}

class CustomLifecycleRecord extends compose(BaseModel, withSoftDeletes) {
  static table = 'posts'

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare title: string

  @column.dateTime({ columnName: 'deletedAt' })
  declare deletedAt?: DateTime | null
}

class SelfAssignedLifecycleRecord extends compose(BaseModel, withSoftDeletes) {
  static table = 'posts'
  static selfAssignPrimaryKey = true

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare title: string
}

async function seedRecord(username = 'lifecycle') {
  const record = new LifecycleRecord()
  record.fill({ username, email: `${username}@example.test` })
  await record.save()
  LifecycleRecord.events = []
  return record
}

test.group('Soft-delete lifecycle', (group) => {
  group.setup(() => {
    extendModelQueryBuilder(ModelQueryBuilder)
  })

  group.each.setup(() => {
    LifecycleRecord.events = []
    LifecycleRecord.failOn = null
    LifecycleRecord.shiftDeletedAt = false
  })

  test('soft delete persists dirty attributes and runs hooks in Lucid order', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord()
    record.username = 'updated-during-delete'

    await record.delete()

    assert.deepEqual(LifecycleRecord.events, [
      'beforeDelete',
      'beforeUpdate',
      'beforeSave',
      'afterUpdate',
      'afterSave',
      'afterDelete',
    ])
    assert.isFalse(record.$isDeleted)
    assert.isTrue(record.trashed)
    assert.isFalse(record.$isDirty)

    const stored = (await LifecycleRecord.withTrashed()
      .where('id', record.id)
      .firstOrFail()) as LifecycleRecord
    assert.equal(stored.username, 'updated-during-delete')
  })

  test('sets deletion time from the local clock and advances updatedAt', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord()
    const oldUpdatedAt = DateTime.local().minus({ hours: 1 })
    await db.from('users').where('id', record.id).update({ updated_at: oldUpdatedAt.toISO() })
    await record.refresh()
    LifecycleRecord.events = []

    const deleteStartedAt = DateTime.local()
    await record.delete()
    const deleteFinishedAt = DateTime.local()

    assert.isTrue(record.deletedAt!.toMillis() >= deleteStartedAt.toMillis())
    assert.isTrue(record.deletedAt!.toMillis() <= deleteFinishedAt.toMillis())
    assert.isTrue(record.updatedAt.toMillis() > oldUpdatedAt.toMillis())
  })

  test('a repeated delete on a persisted trashed model does no work', async ({ assert }) => {
    const db = await createDatabase((event) => {
      if (event.sql.toLowerCase().startsWith('update')) LifecycleRecord.events.push('query:update')
    })
    await createTables(db)
    const record = await seedRecord()
    await record.delete()
    LifecycleRecord.events = []

    await record.delete()

    assert.deepEqual(LifecycleRecord.events, [])
  })

  test('reverts deletedAt when a soft-delete save hook fails', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord()
    const previousDeletedAt = record.deletedAt
    const hadOwnDeletedAt = Object.hasOwn(record, 'deletedAt')
    LifecycleRecord.failOn = 'beforeSave'

    await assert.rejects(() => record.delete(), 'beforeSave failed')

    assert.equal(record.deletedAt, previousDeletedAt)
    assert.equal(Object.hasOwn(record, 'deletedAt'), hadOwnDeletedAt)
    assert.isFalse(record.$isDeleted)
    assert.isFalse(record.$isDirty)
    const stored = await LifecycleRecord.query().where('id', record.id).firstOrFail()
    assert.isNull(stored.deletedAt)
  })

  test('retains persisted deletion state when a post-write hook fails', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)

    for (const hook of ['afterUpdate', 'afterSave'] as const) {
      const record = await seedRecord(`post-write-${hook}`)
      LifecycleRecord.failOn = hook

      await assert.rejects(() => record.delete(), `${hook} failed`)

      assert.isTrue(record.trashed)
      assert.isFalse(record.$isDirty)
      const stored = (await LifecycleRecord.withTrashed()
        .where('id', record.id)
        .firstOrFail()) as LifecycleRecord
      assert.isTrue(stored.trashed)

      LifecycleRecord.failOn = null
      record.username = `saved-after-${hook}`
      await record.save()
      const saved = (await LifecycleRecord.withTrashed()
        .where('id', record.id)
        .firstOrFail()) as LifecycleRecord
      assert.isTrue(saved.trashed)
      assert.equal(saved.username, `saved-after-${hook}`)
    }
  })

  test('keeps a hook-adjusted persisted timestamp after a post-write failure', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord('hook-adjusted-timestamp')
    LifecycleRecord.shiftDeletedAt = true
    LifecycleRecord.failOn = 'afterSave'

    await assert.rejects(() => record.delete(), 'afterSave failed')

    const stored = (await LifecycleRecord.withTrashed()
      .where('id', record.id)
      .firstOrFail()) as LifecycleRecord
    assert.isTrue(record.trashed)
    assert.equal(
      Math.floor(record.deletedAt!.toMillis() / 1000),
      Math.floor(stored.deletedAt!.toMillis() / 1000)
    )

    LifecycleRecord.shiftDeletedAt = false
    LifecycleRecord.failOn = null
    record.username = 'saved-after-hook-adjustment'
    await record.save()
    const saved = (await LifecycleRecord.withTrashed()
      .where('id', record.id)
      .firstOrFail()) as LifecycleRecord
    assert.isTrue(saved.trashed)
  })

  test('keeps a failed restore retryable on the same instance', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord('restore-retry')
    await record.delete()
    const previousDeletedAt = record.deletedAt
    LifecycleRecord.failOn = 'beforeSave'

    await assert.rejects(() => record.restore(), 'beforeSave failed')

    assert.equal(record.deletedAt, previousDeletedAt)
    assert.isTrue(record.trashed)
    const stored = (await LifecycleRecord.withTrashed()
      .where('id', record.id)
      .firstOrFail()) as LifecycleRecord
    assert.isTrue(stored.trashed)

    LifecycleRecord.failOn = null
    await record.restore()
    assert.isFalse(record.trashed)
  })

  test('retains the restored state when a post-write hook fails', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)

    for (const hook of ['afterUpdate', 'afterSave'] as const) {
      const record = await seedRecord(`restore-post-write-${hook}`)
      await record.delete()
      LifecycleRecord.failOn = hook

      await assert.rejects(() => record.restore(), `${hook} failed`)

      assert.isFalse(record.trashed)
      assert.isFalse(record.$isDirty)
      const stored = (await LifecycleRecord.findOrFail(record.id)) as LifecycleRecord
      assert.isFalse(stored.trashed)

      LifecycleRecord.failOn = null
      record.username = `saved-after-restore-${hook}`
      await record.save()
      const saved = (await LifecycleRecord.findOrFail(record.id)) as LifecycleRecord
      assert.isFalse(saved.trashed)
      assert.equal(saved.username, `saved-after-restore-${hook}`)
    }
  })

  test('recovers the force-delete flag when beforeDelete throws', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord()
    LifecycleRecord.failOn = 'beforeDelete'

    await assert.rejects(() => record.forceDelete(), 'beforeDelete failed')

    assert.isFalse(record.$forceDelete)
    assert.isFalse(record.$isDeleted)
    assert.isFalse(record.trashed)
    LifecycleRecord.failOn = null
    await record.delete()
    assert.isTrue(record.trashed)
  })

  test('keeps the force-delete flag clear when a database foreign key rejects deletion', async ({
    assert,
  }) => {
    const db = await createDatabase()
    const activeTest = getActiveTest()
    activeTest?.cleanup(async () => {
      await db.connection().schema.dropTableIfExists('lifecycle_children')
    })
    await createTables(db)
    const schema = db.connection().schema
    await schema.dropTableIfExists('lifecycle_children')
    await schema.createTable('lifecycle_children', (table) => {
      table.increments()
      table.integer('user_id').unsigned().notNullable().references('users.id')
    })
    if (dbClient === 'sqlite') {
      await db.connection().raw('PRAGMA foreign_keys = ON')
    }
    const record = await seedRecord()
    await db.connection().insertQuery().table('lifecycle_children').insert({ user_id: record.id })

    await assert.rejects(() => record.forceDelete())

    assert.isFalse(record.$forceDelete)
    assert.isFalse(record.$isDeleted)
    assert.isFalse(record.trashed)
    assert.equal(
      await db
        .from('users')
        .where('id', record.id)
        .count('* as total')
        .first()
        .then((row) => row?.total),
      1
    )
    assert.equal(
      await LifecycleRecord.query()
        .where('id', record.id)
        .count('* as total')
        .first()
        .then((row) => row?.$extras.total),
      1
    )
    await schema.dropTable('lifecycle_children')
    await record.delete()
    assert.isTrue(record.trashed)
  })

  test('leaves a physically deleted row marked deleted when afterDelete throws', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord()
    LifecycleRecord.failOn = 'afterDelete'

    await assert.rejects(() => record.forceDelete(), 'afterDelete failed')

    assert.isFalse(record.$forceDelete)
    assert.isTrue(record.$isDeleted)
    assert.equal(
      await db
        .from('users')
        .where('id', record.id)
        .count('* as total')
        .first()
        .then((row) => row?.total),
      0
    )
    await assert.rejects(() => record.delete(), /Cannot mutate delete model instance/)
    assert.isTrue(record.$isDeleted)
    await assert.rejects(() => record.deleteQuietly(), /Cannot mutate delete model instance/)
    assert.isTrue(record.$isDeleted)
    await assert.rejects(
      () => record.restore(),
      'Cannot restore a model instance that was force deleted'
    )
    assert.isTrue(record.$isDeleted)
  })

  test('keeps successful force-deleted instances immutable', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord()

    await record.forceDelete()

    assert.isTrue(record.$isDeleted)
    await assert.rejects(() => record.delete(), /Cannot mutate delete model instance/)
    assert.isTrue(record.$isDeleted)
    await assert.rejects(() => record.deleteQuietly(), /Cannot mutate delete model instance/)
    assert.isTrue(record.$isDeleted)
    await assert.rejects(
      () => record.restore(),
      'Cannot restore a model instance that was force deleted'
    )
    assert.isTrue(record.$isDeleted)
  })

  test('a repeated deleteQuietly on a persisted trashed model does no work', async ({ assert }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const record = await seedRecord()
    await record.deleteQuietly()
    statements.length = 0

    await record.deleteQuietly()

    assert.deepEqual(statements, [])
  })

  test('projected trashed deletes retain the stored timestamp and dirty bystanders', async ({
    assert,
  }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const saved = await seedRecord('projected-trashed')
    await saved.delete()
    const original = await LifecycleRecord.withTrashed().where('id', saved.id).firstOrFail()

    for (const quietly of [false, true]) {
      const projected = await LifecycleRecord.withTrashed()
        .select('id', 'username')
        .where('id', saved.id)
        .firstOrFail()
      projected.username = `unsaved-${quietly}`
      statements.length = 0
      LifecycleRecord.events = []

      if (quietly) await projected.deleteQuietly()
      else await projected.delete()

      assert.notProperty(projected.$attributes, 'deletedAt')
      assert.isTrue(projected.$isDirty)
      assert.deepEqual(LifecycleRecord.events, [])
      assert.deepEqual(
        statements.filter((sql) => /^update\b/i.test(sql)),
        []
      )
      const stored = await LifecycleRecord.withTrashed().where('id', saved.id).firstOrFail()
      assert.equal(stored.deletedAt!.toMillis(), original.deletedAt!.toMillis())
      assert.equal(stored.username, saved.username)
    }
  })

  test('projected active deletes still write through normal and quiet paths', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)

    for (const quietly of [false, true]) {
      const saved = await seedRecord(`projected-active-${quietly}`)
      const projected = await LifecycleRecord.query()
        .select('id')
        .where('id', saved.id)
        .firstOrFail()
      if (quietly) await projected.deleteQuietly()
      else await projected.delete()

      const stored = await LifecycleRecord.withTrashed().where('id', saved.id).firstOrFail()
      assert.isNotNull(stored.deletedAt)
      assert.isFalse(projected.$isDeleted)
    }
  })

  test('projected deletion reads a custom column on the attached transaction', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const saved = new CustomLifecycleRecord()
    saved.title = 'custom-projected-delete'
    await saved.save()
    const projected = await CustomLifecycleRecord.query()
      .select('id')
      .where('id', saved.id)
      .firstOrFail()
    const transaction = await db.transaction()
    projected.useTransaction(transaction)
    const past = DateTime.fromISO('2020-01-01T00:00:00Z')

    try {
      const state = await CustomLifecycleRecord.query({ client: transaction })
        .where('id', saved.id)
        .firstOrFail()
      state.deletedAt = past
      await state.saveQuietly()
      assert.notProperty(projected.$attributes, 'deletedAt')
      await projected.deleteQuietly()
      const inTransaction = await CustomLifecycleRecord.withTrashed()
        .useTransaction(transaction)
        .where('id', saved.id)
        .firstOrFail()
      assert.equal(inTransaction.deletedAt!.toMillis(), past.toMillis())
      assert.notProperty(projected.$attributes, 'deletedAt')
    } finally {
      await transaction.rollback()
    }

    const persisted = await CustomLifecycleRecord.findOrFail(saved.id)
    assert.isNull(persisted.deletedAt)
  })

  test('projected delete of a self-assigned key uses the persisted identity', async ({
    assert,
  }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const saved = new SelfAssignedLifecycleRecord()
    saved.id = 9001
    saved.title = 'persisted-title'
    await saved.save()
    await saved.delete()
    const original = await SelfAssignedLifecycleRecord.withTrashed()
      .where('id', saved.id)
      .firstOrFail()
    const projected = await SelfAssignedLifecycleRecord.withTrashed()
      .select('id', 'title')
      .where('id', saved.id)
      .firstOrFail()
    projected.id = 9002
    projected.title = 'unsaved-title'
    statements.length = 0

    await projected.delete()

    assert.isTrue(projected.$isDirty)
    assert.notProperty(projected.$attributes, 'deletedAt')
    assert.deepEqual(
      statements.filter((sql) => /^update\b/i.test(sql)),
      []
    )
    const stored = await SelfAssignedLifecycleRecord.withTrashed().where('id', 9001).firstOrFail()
    assert.equal(stored.deletedAt!.toMillis(), original.deletedAt!.toMillis())
    assert.equal(stored.title, 'persisted-title')
    assert.isNull(await SelfAssignedLifecycleRecord.withTrashed().where('id', 9002).first())
  })

  test('delete on a trashed model with an edited deletedAt writes a fresh timestamp', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord()
    await record.delete()
    const edited = DateTime.local().minus({ days: 3 }).startOf('second')

    record.deletedAt = edited
    await record.delete()

    assert.isTrue(record.deletedAt!.toMillis() > edited.toMillis())
    assert.isFalse(record.$isDirty)
  })

  test('restores a fetched trashed model whose deletedAt was cleared in memory', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)

    for (const [method, expectedEvents] of [
      ['restore', ['beforeUpdate', 'beforeSave', 'afterUpdate', 'afterSave']],
      ['restoreQuietly', []],
    ] as const) {
      const seeded = await seedRecord(`cleared-${method}`)
      await seeded.delete()
      const record = (await LifecycleRecord.withTrashed()
        .where('id', seeded.id)
        .firstOrFail()) as LifecycleRecord
      LifecycleRecord.events = []
      record.merge({ username: `renamed-${method}`, deletedAt: null })

      assert.strictEqual(await record[method](), record)

      assert.deepEqual(LifecycleRecord.events, expectedEvents)
      assert.isFalse(record.$isDirty)
      const stored = await db.from('users').where('id', seeded.id).firstOrFail()
      assert.isNull(stored.deleted_at)
      assert.equal(stored.username, `renamed-${method}`)
    }
  })

  test('restores a fetched projection whose deletedAt was set to null', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const seeded = await seedRecord('cleared-projection')
    await seeded.delete()
    const projected = (await LifecycleRecord.withTrashed()
      .select('id')
      .where('id', seeded.id)
      .firstOrFail()) as LifecycleRecord
    projected.deletedAt = null

    await projected.restore()

    const stored = await db.from('users').where('id', seeded.id).firstOrFail()
    assert.isNull(stored.deleted_at)
  })

  test('restores a locally trashed model whose deletedAt was cleared in memory', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord('local-trashed-cleared')
    await record.delete()
    record.merge({ username: 'renamed-local-trashed', deletedAt: null })
    LifecycleRecord.events = []

    assert.strictEqual(await record.restore(), record)

    assert.deepEqual(LifecycleRecord.events, [
      'beforeUpdate',
      'beforeSave',
      'afterUpdate',
      'afterSave',
    ])
    assert.isFalse(record.$isDirty)
    const stored = await db.from('users').where('id', record.id).firstOrFail()
    assert.isNull(stored.deleted_at)
    assert.equal(stored.username, 'renamed-local-trashed')
  })

  test('keeps a cleared deletedAt on a locally saved model a no-op restore', async ({ assert }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const record = await seedRecord('local-cleared')
    record.merge({ username: 'unsaved-local', deletedAt: null })
    assert.property(record.$dirty, 'deletedAt')
    statements.length = 0

    assert.strictEqual(await record.restore(), record)

    assert.deepEqual(
      statements.filter((sql) => /^update\b/i.test(sql)),
      []
    )
    assert.deepEqual(LifecycleRecord.events, [])
    assert.equal(record.$dirty.username, 'unsaved-local')
    const stored = await db.from('users').where('id', record.id).firstOrFail()
    assert.equal(stored.username, 'local-cleared')
  })

  test('deleteQuietly soft-deletes without hooks and remains restorable', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord()

    await record.deleteQuietly()

    assert.deepEqual(LifecycleRecord.events, [])
    assert.isFalse(record.$isDeleted)
    assert.isTrue(record.trashed)
    await record.restore()
    assert.isFalse(record.trashed)
  })

  test('restoreQuietly restores a trashed model without hooks and enforces restore guards', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord()
    await record.deleteQuietly()
    LifecycleRecord.events = []

    const restored = await record.restoreQuietly()
    assert.strictEqual(restored, record)
    assert.deepEqual(LifecycleRecord.events, [])
    assert.isFalse(record.trashed)

    // No-op on an active model
    assert.strictEqual(await record.restoreQuietly(), record)
    assert.deepEqual(LifecycleRecord.events, [])

    // Rejects unpersisted
    const unsaved = new LifecycleRecord()
    await assert.rejects(() => unsaved.restoreQuietly(), /not persisted/)

    // Rejects omitted projection
    await record.deleteQuietly()
    const projected = (await LifecycleRecord.onlyTrashed()
      .select('id')
      .where('id', record.id)
      .firstOrFail()) as LifecycleRecord
    await assert.rejects(() => projected.restoreQuietly(), /without loading deletedAt/)

    // Rejects force-deleted
    await record.forceDeleteQuietly()
    await assert.rejects(() => record.restoreQuietly(), /force deleted/)
  })

  test('forceDeleteQuietly physically deletes without hooks and restores $forceDelete', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord()
    LifecycleRecord.events = []

    await record.forceDeleteQuietly()

    assert.deepEqual(LifecycleRecord.events, [])
    assert.isTrue(record.$isDeleted)
    assert.isFalse(record.$forceDelete)
    assert.isNull(await db.from('users').where('id', record.id).first())

    // Restores $forceDelete when rejecting on an unpersisted instance
    const unsaved = new LifecycleRecord()
    await assert.rejects(() => unsaved.forceDeleteQuietly(), /not persisted/)
    assert.isFalse(unsaved.$forceDelete)
  })

  test('deleteQuietly rejects on a trashed model after forceDelete', async ({ assert }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const record = await seedRecord()
    await record.delete()
    await record.forceDelete()
    statements.length = 0

    await assert.rejects(() => record.deleteQuietly(), /Cannot mutate delete model instance/)

    assert.deepEqual(statements, [])
    assert.isTrue(record.$isDeleted)
  })

  test('restore acts on the loaded state after a concurrent purge', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const seeded = await seedRecord('purged-after-load')
    await seeded.delete()
    const loaded = (await LifecycleRecord.withTrashed()
      .where('id', seeded.id)
      .firstOrFail()) as LifecycleRecord
    await db.from('users').where('id', seeded.id).delete()
    LifecycleRecord.events = []

    assert.strictEqual(await loaded.restore(), loaded)

    assert.deepEqual(LifecycleRecord.events, [
      'beforeUpdate',
      'beforeSave',
      'afterUpdate',
      'afterSave',
    ])
    assert.isFalse(loaded.trashed)
    assert.isNull(await db.from('users').where('id', seeded.id).first())
  })

  test('restore advances updatedAt', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord()
    await record.delete()
    const oldUpdatedAt = DateTime.local().minus({ hours: 1 })
    await db.from('users').where('id', record.id).update({ updated_at: oldUpdatedAt.toISO() })
    await record.refresh()

    await record.restore()

    assert.isFalse(record.trashed)
    assert.isTrue(record.updatedAt.toMillis() > oldUpdatedAt.toMillis())
  })

  test('saveQuietly persists dirty attributes on a trashed model without hooks', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = await seedRecord()
    await record.delete()
    LifecycleRecord.events = []
    record.username = 'quiet-update'

    await record.saveQuietly()

    assert.deepEqual(LifecycleRecord.events, [])
    const stored = (await LifecycleRecord.withTrashed()
      .where('id', record.id)
      .firstOrFail()) as LifecycleRecord
    assert.equal(stored.username, 'quiet-update')
    assert.isTrue(stored.trashed)
  })

  test('delete and deleteQuietly reject an unpersisted model without inserting', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const record = new LifecycleRecord()
    record.fill({ username: 'unsaved', email: 'unsaved@example.test' })
    assert.isFalse(record.trashed)

    const failures: unknown[] = []
    for (const operation of [() => record.delete(), () => record.deleteQuietly()]) {
      try {
        await operation()
      } catch (error) {
        failures.push(error)
      }
    }
    assert.lengthOf(failures, 2)
    for (const error of failures) {
      assert.instanceOf(error, errors.E_MODEL_NOT_PERSISTED)
      assert.equal((error as { code: string }).code, errors.E_MODEL_NOT_PERSISTED.code)
      assert.equal((error as { status: number }).status, errors.E_MODEL_NOT_PERSISTED.status)
    }

    assert.equal(
      await db
        .from('users')
        .count('* as total')
        .first()
        .then((row) => row?.total),
      0
    )
  })

  test('restore rejects an unpersisted model without writing or running hooks', async ({
    assert,
  }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    statements.length = 0
    const transaction = await db.transaction()

    try {
      for (const [withDeletedAt, useTransaction] of [
        [false, false],
        [true, false],
        [true, true],
      ] as const) {
        const record = new LifecycleRecord()
        record.fill({ username: 'unsaved-restore', email: 'unsaved-restore@example.test' })
        if (withDeletedAt) record.deletedAt = DateTime.local()
        if (useTransaction) record.useTransaction(transaction)
        const attributesBefore = { ...record.$attributes }
        const originalBefore = { ...record.$original }
        const dirtyBefore = { ...record.$dirty }

        try {
          await record.restore()
          assert.fail('Expected restore to reject an unpersisted instance')
        } catch (error) {
          assert.instanceOf(error, errors.E_MODEL_NOT_PERSISTED)
          assert.equal((error as { code: string }).code, errors.E_MODEL_NOT_PERSISTED.code)
          assert.equal((error as { status: number }).status, errors.E_MODEL_NOT_PERSISTED.status)
        }

        assert.deepEqual(record.$attributes, attributesBefore)
        assert.deepEqual(record.$original, originalBefore)
        assert.deepEqual(record.$dirty, dirtyBefore)
        assert.isFalse(record.$isPersisted)
      }

      assert.deepEqual(
        statements.filter((sql) => /^(insert|update)\b/i.test(sql)),
        []
      )
      assert.deepEqual(LifecycleRecord.events, [])
    } finally {
      await transaction.rollback()
    }

    assert.equal(
      await db
        .from('users')
        .count('* as total')
        .first()
        .then((row) => row?.total),
      0
    )
  })

  test('restore on an active model returns the same instance without writing', async ({
    assert,
  }) => {
    const db = await createDatabase((event) => {
      if (event.sql.toLowerCase().startsWith('update')) LifecycleRecord.events.push('query:update')
    })
    await createTables(db)
    const record = await seedRecord()
    LifecycleRecord.events = []

    const restored = await record.restore()

    assert.strictEqual(restored, record)
    assert.deepEqual(LifecycleRecord.events, [])
  })

  test('restore rejects a fetched instance when deletedAt was not selected', async ({ assert }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const trashed = await seedRecord('unknown-trashed')
    await trashed.delete()
    const active = await seedRecord('unknown-active')
    statements.length = 0

    for (const record of await Promise.all([
      LifecycleRecord.withTrashed().select('id').where('id', trashed.id).firstOrFail(),
      LifecycleRecord.query().select('id').where('id', active.id).firstOrFail(),
    ])) {
      assert.isFalse(record.$isLocal)
      assert.notProperty(record.$attributes, 'deletedAt')

      let error: unknown
      try {
        await record.restore()
      } catch (caught) {
        error = caught
      }

      assert.isDefined(error)
      assert.instanceOf(error, errors.E_MODEL_UNKNOWN_DELETION_STATE)
      assert.equal((error as { code: string }).code, errors.E_MODEL_UNKNOWN_DELETION_STATE.code)
      assert.equal(
        (error as { status: number }).status,
        errors.E_MODEL_UNKNOWN_DELETION_STATE.status
      )
    }

    assert.deepEqual(
      statements.filter((sql) => /^update\b/i.test(sql)),
      []
    )
    const persistedTrashed = await db.from('users').where('id', trashed.id).first()
    assert.isNotNull(persistedTrashed?.deleted_at)
  })

  test('a failed delete leaves a fetched projection with unknown deletion state', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const active = await seedRecord('failed-projected-delete')
    const projected = await LifecycleRecord.query()
      .select('id')
      .where('id', active.id)
      .firstOrFail()
    const hadOwnDeletedAt = Object.hasOwn(projected, 'deletedAt')
    LifecycleRecord.failOn = 'beforeSave'

    await assert.rejects(() => projected.delete(), 'beforeSave failed')

    assert.notProperty(projected.$attributes, 'deletedAt')
    assert.equal(Object.hasOwn(projected, 'deletedAt'), hadOwnDeletedAt)
    await assert.rejects(() => projected.restore(), errors.E_MODEL_UNKNOWN_DELETION_STATE)
    const stored = await LifecycleRecord.findOrFail(active.id)
    assert.isNull(stored.deletedAt)
  })

  test('restore preserves the force-deleted error for a fetched projection', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const saved = await seedRecord('force-deleted-projection')
    const projected = await LifecycleRecord.query().select('id').where('id', saved.id).firstOrFail()
    assert.notProperty(projected.$attributes, 'deletedAt')
    await projected.forceDelete()
    assert.isTrue(projected.$isDeleted)
    await assert.rejects(() => projected.restore(), errors.E_MODEL_FORCE_DELETED)
    assert.isNull(await LifecycleRecord.withTrashed().where('id', saved.id).first())
  })

  test('active full fetches and locally saved models remain no-op restores', async ({ assert }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const fetched = await seedRecord('active-full-fetch')
    const record = await LifecycleRecord.findOrFail(fetched.id)
    const fresh = new LifecycleRecord()
    fresh.fill({ username: 'new-active', email: 'new-active@example.test' })
    await fresh.save()
    const created = await LifecycleRecord.create({
      username: 'created-active',
      email: 'created-active@example.test',
    })
    const quietlyCreated = await LifecycleRecord.createQuietly({
      username: 'quiet-active',
      email: 'quiet-active@example.test',
    })
    statements.length = 0

    assert.strictEqual(await record.restore(), record)
    assert.strictEqual(await fresh.restore(), fresh)
    assert.strictEqual(await created.restore(), created)
    assert.strictEqual(await quietlyCreated.restore(), quietlyCreated)
    assert.deepEqual(
      statements.filter((sql) => /^update\b/i.test(sql)),
      []
    )
  })

  test('refresh loads custom deletedAt state before restoring on its transaction', async ({
    assert,
  }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const original = new CustomLifecycleRecord()
    original.title = 'custom-unknown-state'
    await original.save()
    await original.delete()
    const projected = await CustomLifecycleRecord.withTrashed()
      .select('id')
      .where('id', original.id)
      .firstOrFail()
    const transaction = await db.transaction()
    projected.useTransaction(transaction)
    statements.length = 0
    let committed = false

    try {
      let error: unknown
      try {
        await projected.restore()
      } catch (caught) {
        error = caught
      }
      assert.isDefined(error)
      assert.instanceOf(error, errors.E_MODEL_UNKNOWN_DELETION_STATE)
      assert.equal((error as { code: string }).code, errors.E_MODEL_UNKNOWN_DELETION_STATE.code)
      assert.deepEqual(
        statements.filter((sql) => /^update\b/i.test(sql)),
        []
      )

      await projected.refresh()
      assert.isTrue(projected.trashed)
      assert.strictEqual(await projected.restore(), projected)
      assert.isFalse(projected.trashed)
      await transaction.commit()
      committed = true
    } finally {
      if (!committed) await transaction.rollback()
    }

    const restored = await CustomLifecycleRecord.findOrFail(original.id)
    assert.isNull(restored.deletedAt)
  })
})
