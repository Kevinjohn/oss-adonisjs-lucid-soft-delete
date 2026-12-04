/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { DateTime } from 'luxon'
import { compose } from '@adonisjs/core/helpers'
import { BaseModel, column, ModelQueryBuilder } from '@adonisjs/lucid/orm'
import { test } from '@japa/runner'
import { withSoftDeletes } from '../src/mixin.ts'
import { extendModelQueryBuilder } from '../src/bindings/model_query_builder.ts'
import { createDatabase, createTables } from './helpers.ts'
import { UserSchema } from './fixtures/schema_user.ts'

class User extends compose(UserSchema, withSoftDeletes) {}

const removedAtReads: unknown[] = []

class RemovedAtPostSchema extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare title: string

  @column.dateTime({
    columnName: 'removed_at',
    serializeAs: null,
    consume: (value: unknown) => {
      removedAtReads.push(value)
      if (value instanceof Date) return DateTime.fromJSDate(value)
      return typeof value === 'string' ? DateTime.fromSQL(value) : value
    },
  })
  declare deletedAt: DateTime | null
}

class RemovedAtPost extends compose(RemovedAtPostSchema, withSoftDeletes) {
  static table = 'posts'
}

class PlainColumnPostSchema extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare title: string

  @column({ serializeAs: null })
  declare deletedAt: DateTime | null
}

class PlainColumnPost extends compose(PlainColumnPostSchema, withSoftDeletes) {
  static table = 'posts'
}

test.group('Generated schema classes with soft deletes', (group) => {
  group.setup(() => {
    extendModelQueryBuilder(ModelQueryBuilder)
  })

  test('finds, soft-deletes, and restores a generated-schema model', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)

    const user = new User()
    user.username = 'schema-user'
    user.email = 'schema-user@example.test'
    await user.save()

    const found = await User.findOrFail(user.id)
    assert.equal(found.username, 'schema-user')
    assert.isFalse(found.trashed)

    await found.delete()
    assert.isTrue(found.trashed)
    assert.isNull(await User.find(user.id))

    const restored = await User.withTrashed().where('id', user.id).firstOrFail()
    await restored.restore()

    assert.isNull(restored.deletedAt)
    const visibleAgain = await User.findOrFail(user.id)
    assert.equal(visibleAgain.id, user.id)
  })

  test('keeps a date-time deletedAt column declared on the schema class', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    removedAtReads.length = 0

    const post = await RemovedAtPost.create({ title: 'schema options' })
    await post.delete()

    assert.notProperty(post.serialize(), 'deletedAt')
    const stored = await db.from('posts').where('id', post.id).firstOrFail()
    assert.isNotNull(stored.removed_at)
    assert.isNull(stored.deleted_at)
    assert.isNull(await RemovedAtPost.find(post.id))

    const loaded = await RemovedAtPost.withTrashed().where('id', post.id).firstOrFail()
    assert.isTrue(loaded.trashed)
    assert.isTrue(DateTime.isDateTime(loaded.deletedAt))
    assert.isTrue(removedAtReads.some((value) => value !== null))
    assert.notProperty(loaded.serialize(), 'deletedAt')
  })

  test('makes a plain deletedAt schema column a date-time column', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)

    const post = await PlainColumnPost.create({ title: 'plain column' })
    await post.delete()

    assert.notProperty(post.serialize(), 'deletedAt')
    const stored = await db.from('posts').where('id', post.id).firstOrFail()
    assert.isNotNull(stored.deleted_at)
    assert.isNull(await PlainColumnPost.find(post.id))

    const loaded = await PlainColumnPost.withTrashed().where('id', post.id).firstOrFail()
    assert.isTrue(DateTime.isDateTime(loaded.deletedAt))
    assert.isTrue(loaded.trashed)
    assert.notProperty(loaded.serialize(), 'deletedAt')
  })
})
