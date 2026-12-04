/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { compose } from '@adonisjs/core/helpers'
import { BaseModel, column, ModelQueryBuilder } from '@adonisjs/lucid/orm'
import { test } from '@japa/runner'
import { errors, withSoftDeletes } from '../index.ts'
import { extendModelQueryBuilder } from '../src/bindings/model_query_builder.ts'
import { applySubQueryScope } from '../src/scope.ts'
import { createDatabase, createTables, dbClient } from './helpers.ts'
import { RelationPost, RelationUser } from './helpers/models.ts'

class User extends compose(BaseModel, withSoftDeletes) {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare username: string

  @column()
  declare email: string
}

async function createUser(username: string, { trashed = false }: { trashed?: boolean } = {}) {
  const user = new User()
  user.username = username
  user.email = `${username}@example.test`
  await user.save()
  if (trashed) await user.delete()
  return user
}

test.group('Read scope', (group) => {
  group.setup(() => {
    extendModelQueryBuilder(ModelQueryBuilder)
  })

  test('groups a user OR expression before applying the default scope', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    await createUser('trashed-first', { trashed: true })
    const active = await createUser('active-second')

    const rows = await User.query()
      .where('username', 'trashed-first')
      .orWhere('username', 'active-second')

    assert.deepEqual(
      rows.map((row) => row.id),
      [active.id]
    )
  })

  test('treats a marker-valued alias predicate as ordinary data', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const target = await createUser('adonis_group_limit_counter')
    await createUser('deleted', { trashed: true })
    let rendered = 0
    const query = User.query()
      .from({ u: 'users' })
      .where('u.username', 'adonis_group_limit_counter')
      .where((subquery) => {
        rendered++
        subquery.where('u.id', target.id)
      })
    const rows = await query
    assert.deepEqual(
      rows.map((user) => user.id),
      [target.id]
    )
    assert.equal(rendered, 1)
  })

  test('scopes an unaliased view to its exposed deletion column', async ({ assert, cleanup }) => {
    const db = await createDatabase()
    await createTables(db)
    await createUser('view-active')
    await createUser('view-trashed', { trashed: true })

    const client = db.connection()
    await client.rawQuery('create view archived_users as select * from users')
    cleanup(() => client.rawQuery('drop view archived_users'))
    const active = await User.query().from('archived_users')
    const trashed = await User.onlyTrashed().from('archived_users')
    assert.deepEqual(
      active.map((row) => row.username),
      ['view-active']
    )
    assert.deepEqual(
      trashed.map((row) => row.username),
      ['view-trashed']
    )
  }).skip(dbClient !== 'sqlite', 'SQLite view regression')

  test('follows the last alias when a builder replaces its FROM', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const target = await createUser('last-alias')
    await createUser('deleted', { trashed: true })
    const query = User.query().from({ prior: 'users' }).from('users as current')
    const rows = await query
    const clonedRows = await query.clone()
    assert.deepEqual(
      rows.map((user) => user.id),
      [target.id]
    )
    assert.deepEqual(
      clonedRows.map((user) => user.id),
      [target.id]
    )
    assert.equal(await query.where('current.id', target.id).softDelete(), 1)
  })

  test('drops a previous alias when a builder returns to its unaliased table', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const target = await createUser('alias-removed')
    await createUser('deleted', { trashed: true })
    const query = User.query().from({ prior: 'users' }).from('users')
    const rows = await query
    const clonedRows = await query.clone()
    assert.deepEqual(
      rows.map((user) => user.id),
      [target.id]
    )
    assert.deepEqual(
      clonedRows.map((user) => user.id),
      [target.id]
    )
    assert.equal(await query.where('users.id', target.id).softDelete(), 1)
  })

  test('groups a user OR expression in only-trashed mode', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const trashed = await createUser('trashed-first', { trashed: true })
    await createUser('active-second')

    const rows = await User.onlyTrashed()
      .where('username', 'trashed-first')
      .orWhere('username', 'active-second')

    assert.deepEqual(
      rows.map((row) => row.id),
      [trashed.id]
    )
  })

  test('groups nested OR expressions before applying the default scope', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const trashed = await createUser('nested-trashed', { trashed: true })
    const active = await createUser('nested-active')

    const rows = await User.query().where((query) =>
      query.where('username', trashed.username).orWhere('username', active.username)
    )

    assert.deepEqual(
      rows.map((row) => row.id),
      [active.id]
    )
  })

  test('with-trashed mode preserves both branches of an OR expression', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const trashed = await createUser('with-trashed-branch', { trashed: true })
    const active = await createUser('with-active-branch')

    const rows = (await User.withTrashed()
      .where('username', trashed.username)
      .orWhere('username', active.username)) as User[]

    assert.sameMembers(
      rows.map((row) => row.id),
      [trashed.id, active.id]
    )
  })

  test('groups OR expressions inside whereHas callbacks', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const parent = new RelationUser()
    parent.fill({ username: 'parent', email: 'parent@example.test', managerId: null })
    await parent.save()

    const trashedPost = new RelationPost()
    trashedPost.fill({ userId: parent.id, title: 'trashed-branch' })
    await trashedPost.save()
    await trashedPost.delete()
    const activePost = new RelationPost()
    activePost.fill({ userId: parent.id, title: 'active-branch' })
    await activePost.save()

    const trashedOnlyParent = new RelationUser()
    trashedOnlyParent.fill({
      username: 'trashed-only-parent',
      email: 'trashed-only-parent@example.test',
      managerId: null,
    })
    await trashedOnlyParent.save()
    const trashedOnlyPost = new RelationPost()
    trashedOnlyPost.fill({ userId: trashedOnlyParent.id, title: 'trashed-branch' })
    await trashedOnlyPost.save()
    await trashedOnlyPost.delete()

    const parents = await RelationUser.query().whereHas('posts', (query) =>
      query.where('title', 'trashed-branch').orWhere('title', 'active-branch')
    )

    assert.deepEqual(
      parents.map((row) => row.id),
      [parent.id]
    )
  })

  test('with-trashed mode adds no filter and survives a clone', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const trashed = await createUser('trashed', { trashed: true })
    const active = await createUser('active')

    const rows = (await User.withTrashed().orderBy('id').clone()) as User[]

    assert.deepEqual(
      rows.map((row) => row.id),
      [trashed.id, active.id]
    )
  })

  test('only-trashed mode survives a clone', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const trashed = await createUser('trashed', { trashed: true })
    await createUser('active')

    const rows = await User.onlyTrashed().clone()

    assert.deepEqual(
      rows.map((row) => row.id),
      [trashed.id]
    )
  })

  test('only-trashed clone applies exactly one not-null predicate', async ({ assert }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const trashed = await createUser('only-clone-trashed', { trashed: true })
    await createUser('only-clone-active')
    statements.length = 0

    const rows = await User.onlyTrashed().clone()
    const selects = statements.filter((sql) => /^select/i.test(sql.trim()))
    const scopedSelect = selects.at(-1)?.toLowerCase() ?? ''

    assert.deepEqual(
      rows.map((row) => row.id),
      [trashed.id]
    )
    assert.equal((scopedSelect.match(/deleted_at[^,)]*is not null/g) ?? []).length, 1)
  })

  test('captured SQL groups user OR terms before the deleted-at predicate', async ({ assert }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    await createUser('sql-trashed', { trashed: true })
    const active = await createUser('sql-active')
    statements.length = 0

    const rows = await User.query()
      .where('username', 'sql-trashed')
      .orWhere('username', 'sql-active')

    const select = statements.find((sql) => /^select/i.test(sql.trim()))?.toLowerCase() ?? ''
    const firstPredicate = select.indexOf('username')
    const deletedPredicate = select.indexOf('deleted_at')

    assert.deepEqual(
      rows.map((row) => row.id),
      [active.id]
    )
    assert.isTrue(select.slice(0, firstPredicate).includes('('))
    assert.isTrue(deletedPredicate > firstPredicate)
    assert.match(select.slice(deletedPredicate), /deleted_at["`]?\s+is null/)
  })

  test('pagination count inherits with-trashed mode', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    await createUser('trashed', { trashed: true })
    await createUser('active')

    const page = await User.withTrashed().paginate(1, 10)

    assert.equal(page.total, 2)
    assert.lengthOf(page.all(), 2)
  })

  test('scopes literal-dot aliases for object and string base-table references', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const trashed = await createUser('trashed', { trashed: true })
    const active = await createUser('active')

    const objectAlias = await User.query()
      .from({ 'user.rows': 'users' })
      .where('username', 'active')
    const stringAlias = await User.query().from('users as user.rows').where('username', 'active')
    const escapedAliasName = 'user.rows"archive`v1'
    const escapedAliasQuery = User.query()
      .from(`users as ${escapedAliasName}`)
      .where('username', 'active')
    const escapedAlias = await escapedAliasQuery

    assert.deepEqual(
      objectAlias.map((row) => row.id),
      [active.id]
    )
    assert.deepEqual(
      stringAlias.map((row) => row.id),
      [active.id]
    )
    assert.deepEqual(
      escapedAlias.map((row) => row.id),
      [active.id]
    )
    const knexClient = (
      escapedAliasQuery.knexQuery as unknown as {
        client: { wrapIdentifier(value: string): string }
      }
    ).client
    assert.include(
      escapedAliasQuery.toQuery(),
      `${knexClient.wrapIdentifier(escapedAliasName)}.${knexClient.wrapIdentifier('deleted_at')}`
    )

    const defaultAliased = await User.query().from('users as user.rows').where('username', 'active')
    const onlyTrashedQuery = User.onlyTrashed()
      .from('users as user.rows')
      .whereIn('username', ['trashed', 'active'])
    const trashedOnly = await onlyTrashedQuery.clone()
    const onlyTrashedPage = await onlyTrashedQuery.paginate(1, 10)
    const withTrashed = User.withTrashed()
      .from('users as user.rows')
      .whereIn('username', ['trashed', 'active'])
      .orderBy('id')
    const cloned = await withTrashed.clone()
    const page = await withTrashed.paginate(1, 10)

    assert.deepEqual(
      defaultAliased.map((row) => row.id),
      [active.id]
    )
    assert.deepEqual(
      trashedOnly.map((row) => row.id),
      [trashed.id]
    )
    assert.equal(onlyTrashedPage.total, 1)
    assert.deepEqual(
      onlyTrashedPage.all().map((row) => row.id),
      [trashed.id]
    )
    assert.sameMembers(
      cloned.map((row) => row.id),
      [active.id, trashed.id]
    )
    assert.equal(page.total, 2)
    assert.deepEqual(
      page.all().map((row) => row.id),
      [trashed.id, active.id]
    )
  })

  test('applies subquery scope through a literal-dot alias', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)

    const active = await RelationPost.create({ userId: 42, title: 'active-child' })
    const trashed = await RelationPost.create({ userId: 42, title: 'trashed-child' })
    await trashed.delete()

    const scopedSubquery = RelationPost.query()
      .from({ ' post.rows ': 'posts' })
      .where('userId', 42)
      .select('id')
    applySubQueryScope(scopedSubquery)
    const selected = await RelationPost.withTrashed().whereIn('id', scopedSubquery)

    assert.deepEqual(
      selected.map((row) => row.id),
      [active.id]
    )
  })

  test('qualifies the base table in a self join', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    await createUser('trashed', { trashed: true })
    const active = await createUser('active')

    const rows = await User.query()
      .join('users as other', 'other.id', 'users.id')
      .select('users.*')
      .orderBy('users.id')

    assert.deepEqual(
      rows.map((row) => row.id),
      [active.id]
    )
  })

  test('refreshes an existing trashed instance by identity', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const trashed = await createUser('trashed', { trashed: true })

    await trashed.refresh()

    assert.isTrue(trashed.trashed)
    assert.isNotNull(trashed.deletedAt)
  })

  test('lockForUpdate keeps the default filter; a with-trashed locked fetch restores', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const trashed = await createUser('locked-trashed', { trashed: true })
    let calls = 0

    let error: unknown
    try {
      await trashed.lockForUpdate(async () => {
        calls++
      })
    } catch (caught) {
      error = caught
    }

    assert.equal((error as { code?: string } | undefined)?.code, 'E_MODEL_DELETED')
    assert.equal(calls, 0)

    const restored = await User.transaction(async (trx) => {
      const locked = await User.query({ client: trx })
        .withTrashed()
        .where(User.primaryKey, trashed.id)
        .forUpdate()
        .firstOrFail()
      return locked.restore()
    })

    assert.isFalse(restored.trashed)
    const stored = await User.findOrFail(trashed.id)
    assert.isNull(stored.deletedAt)
  })

  test('refreshing a force-deleted instance raises Lucid’s missing-row error', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const deleted = await createUser('force-deleted')
    await deleted.forceDelete()

    await assert.rejects(() => deleted.refresh())
  })

  test('relation builder clone and preload callback preserve with-trashed mode', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const parent = new RelationUser()
    parent.fill({
      username: 'relation-parent',
      email: 'relation-parent@example.test',
      managerId: null,
    })
    await parent.save()
    const active = new RelationPost()
    active.fill({ userId: parent.id, title: 'active-child' })
    await active.save()
    const trashed = new RelationPost()
    trashed.fill({ userId: parent.id, title: 'trashed-child' })
    await trashed.save()
    await trashed.delete()

    const relatedPosts = await parent.related('posts').query().withTrashed().clone()
    const preloaded = await RelationUser.query()
      .where('id', parent.id)
      .preload('posts', (query) => query.withTrashed())
      .firstOrFail()

    assert.sameMembers(
      relatedPosts.map((post) => post.id),
      [active.id, trashed.id]
    )
    assert.sameMembers(
      preloaded.posts.map((post) => post.id),
      [active.id, trashed.id]
    )
  })

  test('rejects a read mode selected inside a sub-query callback', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    await createUser('active')
    await createUser('trashed', { trashed: true })

    const shapes = [
      () => User.query().where((query) => query.onlyTrashed()),
      () => User.query().where((query) => query.withTrashed()),
      () => User.query().where((query) => User.disableIgnore(query)),
      () => User.query().whereIn('id', (query) => query.onlyTrashed().select('id')),
      () => User.query().whereExists((query) => query.withTrashed().select('id')),
      () => User.query().union((query) => query.onlyTrashed().select('*')),
    ]
    for (const run of shapes) {
      const error = await run().then(
        () => undefined,
        (reason: unknown) => reason
      )
      assert.instanceOf(error, errors.E_NESTED_READ_MODE)
      assert.equal((error as { code: string }).code, 'E_NESTED_READ_MODE')
    }
  })

  test('keeps read modes selected on preload and whereHas relation queries', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const parent = new RelationUser()
    parent.fill({ username: 'mode-parent', email: 'mode-parent@example.test', managerId: null })
    await parent.save()
    const active = new RelationPost()
    active.fill({ userId: parent.id, title: 'active-child' })
    await active.save()
    const trashed = new RelationPost()
    trashed.fill({ userId: parent.id, title: 'trashed-child' })
    await trashed.save()
    await trashed.delete()

    const preloaded = await RelationUser.query()
      .where('id', parent.id)
      .preload('posts', (query) => query.withTrashed())
      .firstOrFail()
    const parents = await RelationUser.query().whereHas('posts', (query) =>
      query.onlyTrashed().where('title', 'trashed-child')
    )

    assert.sameMembers(
      preloaded.posts.map((post) => post.id),
      [active.id, trashed.id]
    )
    assert.deepEqual(
      parents.map((row) => row.id),
      [parent.id]
    )
  })

  test('does not mutate a builder when SQL is previewed before execution', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    await createUser('trashed', { trashed: true })
    const active = await createUser('active')
    const query = User.query().where('username', 'trashed').orWhere('username', 'active')

    query.toQuery()
    const rows = await query.exec()

    assert.deepEqual(
      rows.map((row) => row.id),
      [active.id]
    )
  })

  test('keeps several caller where groups when a builder executes more than once', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    await createUser('group-a')
    const b = await createUser('group-b')
    await createUser('group-trashed', { trashed: true })
    await createUser('group-outside')

    const query = User.query()
      .where('username', 'group-a')
      .orWhere('username', 'group-b')
      .orWhere('username', 'group-trashed')
      .wrapExisting()
      .whereNot('username', 'group-a')

    for (let run = 0; run < 2; run++) {
      const rows = await query
      assert.deepEqual(
        rows.map((row) => row.id),
        [b.id]
      )
    }
    const sql = query.toQuery()
    assert.equal((sql.match(/deleted_at/g) ?? []).length, 1)
    assert.match(sql, /\)\) and [`"]users[`"]\.[`"]deleted_at[`"] is null$/)
  })

  test('keeps grouped with-trashed predicates through preview, reuse and a write', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const target = await createUser('group-target')
    const bystander = await createUser('group-bystander')
    const trashed = await createUser('group-trashed', { trashed: true })

    const query = User.query()
      .where('id', target.id)
      .wrapExisting()
      .where('username', target.username)
      .withTrashed()
    query.toQuery()
    for (let run = 0; run < 2; run++) {
      const rows = await query
      assert.deepEqual(
        rows.map((user) => user.id),
        [target.id]
      )
    }
    assert.equal(await query.softDelete(), 1)
    const allRows = await User.query().withTrashed().orderBy('id')
    assert.deepEqual(
      allRows.map((user) => [user.id, Boolean(user.deletedAt)]),
      [
        [target.id, true],
        [bystander.id, false],
        [trashed.id, true],
      ]
    )
  })

  test('keeps caller predicates when a builder executes more than once', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const owner = await createUser('owner')
    const other = await createUser('other')
    await createUser('trashed-owner', { trashed: true })
    const ownPost = await RelationPost.create({ userId: owner.id, title: 'own' })
    await RelationPost.create({ userId: other.id, title: 'other' })

    const loadedOwner = await RelationUser.findOrFail(owner.id)
    const relatedQuery = loadedOwner.related('posts').query()
    const userQuery = User.query().where('username', 'owner').orWhere('username', 'trashed-owner')
    const pageQuery = User.query().where('username', 'other')

    for (let run = 0; run < 2; run++) {
      const posts = await relatedQuery
      const users = await userQuery
      assert.deepEqual(
        posts.map((post) => post.id),
        [ownPost.id]
      )
      assert.deepEqual(
        users.map((user) => user.id),
        [owner.id]
      )
    }
    const page = await pageQuery.paginate(1)
    const first = await pageQuery.firstOrFail()
    assert.deepEqual(
      page.all().map((user) => user.id),
      [other.id]
    )
    assert.equal(first.id, other.id)
    assert.equal((userQuery.toQuery().match(/deleted_at/g) ?? []).length, 1)
  })

  test('keeps a predicate added after a run outside the earlier OR', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const owner = await createUser('reuse-owner')
    const other = await createUser('reuse-other')
    const query = User.query().where('id', other.id).orWhere('id', owner.id)

    await query
    const users = await query.where('username', 'reuse-owner')
    assert.deepEqual(
      users.map((user) => user.id),
      [owner.id]
    )
  })

  test('switching an executed builder to with-trashed drops the earlier filter', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const active = await createUser('switch-active')
    const trashed = await createUser('switch-trashed', { trashed: true })
    const query = User.query().whereIn('id', [active.id, trashed.id])

    const scoped = await query
    const all = (await query.withTrashed()) as User[]

    assert.deepEqual(
      scoped.map((row) => row.id),
      [active.id]
    )
    assert.sameMembers(
      all.map((row) => row.id),
      [active.id, trashed.id]
    )
    assert.notInclude(query.toQuery(), 'deleted_at')
  })

  test('switching an executed builder to only-trashed replaces the earlier filter', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const active = await createUser('switch-active')
    const trashed = await createUser('switch-trashed', { trashed: true })
    const query = User.query().whereIn('id', [active.id, trashed.id])

    await query
    const rows = (await query.onlyTrashed()) as User[]

    assert.deepEqual(
      rows.map((row) => row.id),
      [trashed.id]
    )
    assert.equal((query.toQuery().match(/deleted_at/g) ?? []).length, 1)
  })

  test('replays the live mode after a fetch when SQL previews and pojo reads skip hooks', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const active = await createUser('kamala-khan')
    const trashed = await createUser('carol-danvers', { trashed: true })
    await createUser('jessica-drew')
    const query = User.query().where('id', active.id).orWhere('id', trashed.id).orderBy('id')
    await query

    const only = query.clone().onlyTrashed()
    assert.match(only.toQuery(), /deleted_at. is not null/i)
    assert.match(query.toQuery(), /deleted_at. is null/i)
    const onlyRows = await only.pojo<{ id: number }>()
    assert.deepEqual(
      onlyRows.map((row) => row.id),
      [trashed.id]
    )

    query.withTrashed()
    assert.notInclude(query.toQuery(), 'deleted_at')
    const allRows = await query.pojo<{ id: number }>()
    assert.deepEqual(
      allRows.map((row) => row.id),
      [active.id, trashed.id]
    )

    query.onlyTrashed()
    const trashedRows = await query
    assert.deepEqual(
      trashedRows.map((row) => row.id),
      [trashed.id]
    )
  })
})
