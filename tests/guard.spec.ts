/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { compose } from '@adonisjs/core/helpers'
import { BaseModel, column, hasMany, ModelQueryBuilder } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { errors } from '../index.ts'
import { extendModelQueryBuilder } from '../src/bindings/model_query_builder.ts'
import { withSoftDeletes } from '../src/mixin.ts'
import { hasSoftDeletes, PROTOCOL, PROTOCOL_VERSION, SOFT_DELETES } from '../src/guard.ts'
import { createDatabase, createTables } from './helpers.ts'

class ProtocolPost extends compose(BaseModel, withSoftDeletes) {
  static table = 'posts'
  @column({ isPrimary: true }) declare id: number
  @column() declare title: string
  @column() declare userId: number
}

/** Stands in for a model composed by an older copy with another protocol version. */
class OlderPost extends ProtocolPost {
  static table = 'posts'
  static [PROTOCOL] = 0
}

/** Stands in for a model composed by a pre-protocol copy, which sets no protocol static. */
class UnversionedPost extends compose(BaseModel, withSoftDeletes) {
  static table = 'posts'
  @column({ isPrimary: true }) declare id: number
  @column() declare title: string
  @column() declare userId: number
}
Reflect.deleteProperty(Object.getPrototypeOf(UnversionedPost), PROTOCOL)

class PlainAuthor extends BaseModel {
  static table = 'users'
  @column({ isPrimary: true }) declare id: number
  @column() declare username: string
  @hasMany(() => ProtocolPost, { foreignKey: 'userId' })
  declare posts: HasMany<typeof ProtocolPost>
  @hasMany(() => OlderPost, { foreignKey: 'userId' })
  declare olderPosts: HasMany<typeof OlderPost>
  @hasMany(() => UnversionedPost, { foreignKey: 'userId' })
  declare unversionedPosts: HasMany<typeof UnversionedPost>
}

type Database = Awaited<ReturnType<typeof createDatabase>>

/** Seeds one author with one active and one trashed post. */
async function seedPosts(db: Database) {
  const { id: userId } = await PlainAuthor.create({ username: 'author' })
  const deletedAt = DateTime.utc().toFormat(db.connection().dialect.dateTimeFormat)
  await db.table('posts').multiInsert([
    { title: 'active', user_id: userId, deleted_at: null },
    { title: 'trashed', user_id: userId, deleted_at: deletedAt },
  ])
}

async function postStates(db: Database) {
  const rows = await db.from('posts').select('title', 'deleted_at').orderBy('title')
  return rows.map((row) => [row.title, row.deleted_at === null ? 'active' : 'trashed'])
}

test.group('Soft-delete capability guard', () => {
  test('recognizes a model composed with withSoftDeletes', ({ assert }) => {
    class User extends compose(BaseModel, withSoftDeletes) {}
    User.boot()

    assert.isTrue(hasSoftDeletes(User))
  })

  test('does not recognize BaseModel', ({ assert }) => {
    assert.isFalse(hasSoftDeletes(BaseModel))
  })

  test('does not infer the capability from a deletedAt column', ({ assert }) => {
    class HandRolled extends BaseModel {
      @column.dateTime()
      declare deletedAt: DateTime | null
    }
    HandRolled.boot()

    assert.isTrue(HandRolled.$hasColumn('deletedAt'))
    assert.isFalse(hasSoftDeletes(HandRolled))
  })

  test('rejects non-model values safely', ({ assert }) => {
    assert.isFalse(hasSoftDeletes(null))
    assert.isFalse(hasSoftDeletes(undefined))
    assert.isFalse(hasSoftDeletes('model'))
    assert.isFalse(hasSoftDeletes({ deletedAt: true }))
  })

  test('requires the marker to be exactly true', ({ assert }) => {
    const marker = Symbol.for('@kevinjohn/adonisjs-lucid-soft-delete')

    assert.isFalse(hasSoftDeletes({ [marker]: 1 }))
    assert.isFalse(hasSoftDeletes({ [marker]: 'true' }))
    assert.isTrue(hasSoftDeletes({ [marker]: true }))
  })
})

test.group('Package version handshake', (group) => {
  group.setup(() => extendModelQueryBuilder(ModelQueryBuilder))

  for (const [label, Legacy] of [
    ['an older protocol', OlderPost],
    ['no protocol', UnversionedPost],
  ] as const) {
    test(`builder macros reject a model with ${label} before writing`, async ({ assert }) => {
      const db = await createDatabase()
      await createTables(db)
      await seedPosts(db)
      const mismatch = errors.E_PACKAGE_VERSION_MISMATCH

      assert.throws(() => Legacy.query().withTrashed(), mismatch)
      assert.throws(() => Legacy.query().onlyTrashed(), mismatch)
      await assert.rejects(() => Legacy.onlyTrashed().forceDelete(), mismatch)
      await assert.rejects(() => Legacy.query().softDelete(), mismatch)
      await assert.rejects(() => Legacy.onlyTrashed().restore(), mismatch)
      assert.deepEqual(await postStates(db), [
        ['active', 'active'],
        ['trashed', 'trashed'],
      ])
    })

    test(`reads reject a model with ${label}`, async ({ assert }) => {
      const db = await createDatabase()
      await createTables(db)
      await seedPosts(db)
      const mismatch = errors.E_PACKAGE_VERSION_MISMATCH
      const relation = Legacy === OlderPost ? 'olderPosts' : 'unversionedPosts'

      await assert.rejects(() => Legacy.query().exec(), mismatch)
      await assert.rejects(
        async () =>
          PlainAuthor.query()
            .whereHas(relation, () => {})
            .exec(),
        mismatch
      )
    })

    test(`instance updates and deletes reject a model with ${label}`, async ({ assert }) => {
      const db = await createDatabase()
      await createTables(db)
      const post = await Legacy.create({ title: 'created' })
      const mismatch = errors.E_PACKAGE_VERSION_MISMATCH

      post.title = 'changed'
      await assert.rejects(() => post.save(), mismatch)
      await assert.rejects(() => post.delete(), mismatch)
      await assert.rejects(() => post.forceDelete(), mismatch)
      assert.deepEqual(await postStates(db), [['created', 'active']])
    })
  }

  test('a model from this version runs every macro and read', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    await seedPosts(db)

    const all = await ProtocolPost.query().withTrashed().orderBy('title')
    const trashed = await ProtocolPost.query().onlyTrashed()
    assert.deepEqual(
      all.map((post) => post.title),
      ['active', 'trashed']
    )
    assert.deepEqual(
      trashed.map((post) => post.title),
      ['trashed']
    )
    assert.lengthOf(await PlainAuthor.query().whereHas('posts', (query) => query.onlyTrashed()), 1)
    assert.equal(await ProtocolPost.query().where('title', 'active').softDelete(), 1)
    assert.equal(await ProtocolPost.query().onlyTrashed().restore(), 2)
    assert.equal(await ProtocolPost.query().where('title', 'trashed').forceDelete(), 1)
    assert.deepEqual(await postStates(db), [['active', 'active']])
  })

  test('lifecycle writes require deletedAt metadata before validating query shape', async ({
    assert,
  }) => {
    class MissingDeletedAtPost extends BaseModel {
      static table = 'posts'
      static readonly [SOFT_DELETES] = true
      static readonly [PROTOCOL] = PROTOCOL_VERSION
      @column({ isPrimary: true }) declare id: number
      @column() declare title: string
    }

    const db = await createDatabase()
    await createTables(db)
    await seedPosts(db)

    assert.isTrue(hasSoftDeletes(MissingDeletedAtPost))
    await assert.rejects(
      () => MissingDeletedAtPost.query().limit(1).softDelete(),
      errors.E_MODEL_SOFT_DELETE
    )

    assert.deepEqual(await postStates(db), [
      ['active', 'active'],
      ['trashed', 'trashed'],
    ])
  })
})
