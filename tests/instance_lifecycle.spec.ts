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
  BaseModel,
  beforeDelete,
  beforeSave,
  column,
} from '@adonisjs/lucid/orm'
import { test } from '@japa/runner'
import { withSoftDeletes } from '../src/mixin.ts'
import { errors } from '../index.ts'
import { createDatabase, createTables } from './helpers.ts'

test.group('Instance lifecycle re-entry and stale projections', (group) => {
  class Character extends compose(BaseModel, withSoftDeletes) {
    static table = 'users'

    static beforeDeletion?: (record: Character) => Promise<void>
    static afterDeletion?: (record: Character) => Promise<void>
    static beforeSaving?: (record: Character) => Promise<void>
    static afterSaving?: (record: Character) => Promise<void>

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

    @beforeSave()
    static async runBeforeSaving(record: Character) {
      await this.beforeSaving?.(record)
    }

    @afterSave()
    static async runAfterSaving(record: Character) {
      await this.afterSaving?.(record)
    }
  }

  group.each.setup(() => {
    return () => {
      Character.beforeDeletion = undefined
      Character.afterDeletion = undefined
      Character.beforeSaving = undefined
      Character.afterSaving = undefined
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

  test('rejects a force delete started in beforeDelete of the same soft delete', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const wanda = await Character.create({ username: 'Wanda', email: 'wanda@example.test' })
    const events: string[] = []
    Character.beforeDeletion = async (record) => {
      events.push('beforeDelete')
      if (!record.$forceDelete) await record.forceDelete()
    }
    Character.afterDeletion = async () => {
      events.push('afterDelete')
    }

    let error: unknown
    try {
      await wanda.delete()
    } catch (caught) {
      error = caught
    }

    assert.instanceOf(error, errors.E_NESTED_FORCE_DELETE)
    assert.equal((error as { code: string }).code, 'E_NESTED_FORCE_DELETE')
    assert.deepEqual(events, ['beforeDelete'])
    assert.isFalse(wanda.$isDeleted)
    assert.isFalse(wanda.trashed)
    const stored = await Character.findOrFail(wanda.id)
    assert.isNull(stored.deletedAt)
  })

  test('rejects a force delete before the soft-delete write and keeps one after it', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const pietro = await Character.create({ username: 'Pietro', email: 'pietro@example.test' })
    const lorna = await Character.create({ username: 'Lorna', email: 'lorna@example.test' })
    Character.beforeSaving = async (record) => {
      if (record === pietro) await record.forceDeleteQuietly()
    }
    Character.afterSaving = async (record) => {
      if (record === lorna) await record.forceDeleteQuietly()
    }

    await assert.rejects(() => pietro.delete(), errors.E_NESTED_FORCE_DELETE)
    await lorna.delete()

    assert.isFalse(pietro.$isDeleted)
    const stored = await Character.findOrFail(pietro.id)
    assert.isNull(stored.deletedAt)
    assert.isTrue(lorna.$isDeleted)
    assert.isNull(await Character.withTrashed().where('id', lorna.id).first())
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

  test('inspects each model’s active intent through nested calls', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const rogue = await Character.create({ username: 'Rogue', email: 'rogue@example.test' })
    const gambit = await Character.create({ username: 'Gambit', email: 'gambit@example.test' })
    const forceFinished = Promise.withResolvers<void>()
    const observations: boolean[][] = []
    let deferredObservation: Promise<boolean[]> | undefined
    Character.beforeDeletion = async (record) => {
      if (record === rogue && record.$forceDelete) {
        await gambit.delete()
        await rogue.delete()
        return
      }
      observations.push([rogue.$forceDelete, gambit.$forceDelete])
      if (record === gambit) {
        deferredObservation = forceFinished.promise.then(() => [
          rogue.$forceDelete,
          gambit.$forceDelete,
        ])
      }
    }

    await rogue.forceDelete()
    forceFinished.resolve()

    assert.deepEqual(observations, [
      [true, false],
      [false, false],
    ])
    assert.deepEqual(await deferredObservation, [false, false])
    assert.isTrue(rogue.$isDeleted)
    assert.isTrue(gambit.trashed)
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

test.group('Instance lifecycle overrides', () => {
  class CharacterBase extends BaseModel {
    calls: string[] = []

    @column({ isPrimary: true })
    declare id: number

    @column()
    declare username: string

    @column()
    declare email: string

    async delete() {
      this.calls.push('base delete')
      await super.delete()
      this.calls.push(`base completion: ${this.$isDeleted}`)
    }

    async deleteQuietly() {
      this.calls.push('base delete quietly')
      await super.deleteQuietly()
    }

    @afterDelete()
    static recordDeleteState(record: CharacterBase) {
      record.calls.push(`inherited afterDelete: ${record.$isDeleted}`)
    }
  }

  class Character extends compose(CharacterBase, withSoftDeletes) {
    static table = 'users'
    acceptsDeletion = true
    deleteQuietlyFromOverride = false
    deletionPolicy?: () => Promise<void>
    beforeDeletion?: () => Promise<void>

    @beforeDelete()
    static async runBeforeDeletion(record: Character) {
      await record.beforeDeletion?.()
    }

    async delete() {
      // The force intent must survive asynchronous application policy checks.
      await Promise.resolve()
      this.calls.push(`app delete: ${this.$forceDelete}`)
      if (!this.acceptsDeletion) throw new Error('Deletion refused by the application')
      await this.deletionPolicy?.()
      return this.deleteQuietlyFromOverride ? super.deleteQuietly() : super.delete()
    }

    async deleteQuietly() {
      await Promise.resolve()
      this.calls.push(`app delete quietly: ${this.$forceDelete}`)
      if (!this.acceptsDeletion) throw new Error('Deletion refused by the application')
      return super.deleteQuietly()
    }
  }

  test('runs an inherited delete override and exposes the soft state to its inherited hook', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const flash = await Character.create({ username: 'Flash', email: 'flash@example.test' })

    await flash.delete()

    assert.deepEqual(flash.calls, [
      'app delete: false',
      'base delete',
      'inherited afterDelete: false',
      'base completion: false',
    ])
    assert.isTrue(flash.trashed)
    assert.isFalse(flash.$isDeleted)
  })

  test('runs the physical delete overrides before any write', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)

    for (const [username, operation, expectedCalls] of [
      [
        'Robin',
        'forceDelete',
        ['app delete: true', 'base delete', 'inherited afterDelete: true', 'base completion: true'],
      ],
      ['Batgirl', 'forceDeleteQuietly', ['app delete quietly: true', 'base delete quietly']],
    ] as const) {
      const record = await Character.create({
        username,
        email: `${username.toLowerCase()}@example.test`,
      })
      record.acceptsDeletion = false

      await assert.rejects(() => record[operation](), 'Deletion refused by the application')

      assert.isFalse(record.$forceDelete)
      assert.isFalse(record.$isDeleted)
      await Character.findOrFail(record.id)
      record.calls.length = 0
      record.acceptsDeletion = true

      await record[operation]()

      assert.deepEqual(record.calls, expectedCalls)
      assert.isTrue(record.$isDeleted)
      assert.isNull(await Character.withTrashed().where('id', record.id).first())
    }
  })

  test('keeps an outer force handoff out of another model’s delete hook', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const zatanna = await Character.create({ username: 'Zatanna', email: 'zatanna@example.test' })
    const constantine = await Character.create({
      username: 'Constantine',
      email: 'constantine@example.test',
    })
    let checkingPolicy = false
    zatanna.deletionPolicy = async () => {
      if (checkingPolicy) return
      checkingPolicy = true
      await constantine.delete()
      throw new Error('Physical deletion refused by the application')
    }
    const observedIntents: boolean[] = []
    constantine.beforeDeletion = async () => {
      observedIntents.push(zatanna.$forceDelete)
      await zatanna.delete()
      observedIntents.push(zatanna.$forceDelete)
    }
    zatanna.beforeDeletion = async () => {
      observedIntents.push(zatanna.$forceDelete)
    }

    await assert.rejects(
      () => zatanna.forceDelete(),
      'Physical deletion refused by the application'
    )

    const stored = await Character.withTrashed().where('id', zatanna.id).first()
    assert.isNotNull(stored, 'The nested soft delete must leave the row in the database')
    assert.isTrue(stored?.trashed)
    assert.isTrue(constantine.trashed)
    assert.isFalse(zatanna.$isDeleted)
    assert.isFalse(zatanna.$forceDelete)
    assert.deepEqual(observedIntents, [true, false, true])
  })

  test('keeps force intent when the delete override delegates to the quiet base method', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const blade = await Character.create({ username: 'Blade', email: 'blade@example.test' })
    blade.deleteQuietlyFromOverride = true

    await blade.forceDelete()

    assert.deepEqual(blade.calls, ['app delete: true', 'base delete quietly'])
    assert.isTrue(blade.$isDeleted)
    assert.isFalse(blade.$forceDelete)
    assert.isNull(await Character.withTrashed().where('id', blade.id).first())
  })
})
