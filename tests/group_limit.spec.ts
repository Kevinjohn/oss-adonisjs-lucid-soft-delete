/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { test } from '@japa/runner'
import type { Assert } from '@japa/assert'
import { ModelQueryBuilder } from '@adonisjs/lucid/orm'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { createDatabase, createTables } from './helpers.ts'
import { RelationComment, RelationIndustry, RelationPost, RelationUser } from './helpers/models.ts'
import { extendModelQueryBuilder } from '../src/bindings/model_query_builder.ts'
import { applyScope } from '../src/scope.ts'

/**
 * The soft-delete filter must sit inside the `row_number()` subquery, before Lucid closes it as
 * `adonis_temp`, so trashed rows never consume a parent's limit.
 */
function assertFilterInsideGroupLimitSubquery(assert: Assert, sql: string): void {
  const filterAt = sql.search(/deleted_at.\s+is (not )?null/i)
  const subqueryEndsAt = sql.search(/\)\s+as .adonis_temp./i)
  assert.isAbove(filterAt, -1, 'no soft-delete filter in the group-limit SQL')
  assert.isAbove(subqueryEndsAt, -1, 'no adonis_temp wrapper in the group-limit SQL')
  assert.isBelow(filterAt, subqueryEndsAt, 'soft-delete filter is outside the row_number subquery')
}

test.group('Soft-delete scope with relation group limits', (group) => {
  group.setup(() => {
    extendModelQueryBuilder(ModelQueryBuilder)
  })

  test('reapplies one inner filter and updates it independently on a cloned wrapper', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const parent = await RelationUser.create({
      username: 'jessica-jones',
      email: 'jessica-jones@example.test',
    })
    const trashed = await RelationPost.create({ userId: parent.id, title: 'Daredevil' })
    const active = await RelationPost.create({ userId: parent.id, title: 'Luke Cage' })
    await trashed.delete()

    const relation = parent.related('posts').query().groupLimit(1).groupOrderBy('id', 'asc')
    const eagerBuilder = relation as unknown as {
      toKnex(): unknown
      getGroupLimitQuery(): ModelQueryBuilderContract<typeof RelationPost>
    }
    eagerBuilder.toKnex()
    const groupQuery = eagerBuilder.getGroupLimitQuery()
    applyScope(groupQuery)
    applyScope(groupQuery)

    const defaultSql = groupQuery.toQuery()
    assertFilterInsideGroupLimitSubquery(assert, defaultSql)
    assert.lengthOf(defaultSql.match(/deleted_at. is null/gi) ?? [], 1)
    const activeRows = await groupQuery
    assert.deepEqual(
      activeRows.map((post) => post.id),
      [active.id]
    )

    relation.onlyTrashed()
    const trashedRows = await groupQuery
    assert.deepEqual(
      trashedRows.map((post) => post.id),
      [trashed.id]
    )
    assert.lengthOf(groupQuery.toQuery().match(/deleted_at. is not null/gi) ?? [], 1)
    const clone = groupQuery.clone().withTrashed()
    assert.notInclude(clone.toQuery(), 'deleted_at')
    const allRows = await clone
    assert.deepEqual(
      allRows.map((post) => post.id),
      [trashed.id]
    )
    assert.match(groupQuery.toQuery(), /deleted_at. is not null/i)
  })

  test('shares the inner scope with another copy of the scope module', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const parent = await RelationUser.create({
      username: 'matt-murdock',
      email: 'matt-murdock@example.test',
    })
    const trashed = await RelationPost.create({ userId: parent.id, title: 'Elektra' })
    const active = await RelationPost.create({ userId: parent.id, title: 'Karen Page' })
    await trashed.delete()

    // A second module instance stands in for another installed copy of the package.
    const copyUrl = new URL('../src/scope.ts?copy=1', import.meta.url).href
    const copy = (await import(copyUrl)) as typeof import('../src/scope.ts')
    assert.notStrictEqual(copy.applyScope, applyScope)

    const relation = parent.related('posts').query().groupLimit(1).groupOrderBy('id', 'asc')
    const eagerBuilder = relation as unknown as {
      toKnex(): unknown
      getGroupLimitQuery(): ModelQueryBuilderContract<typeof RelationPost>
    }
    eagerBuilder.toKnex()
    const groupQuery = eagerBuilder.getGroupLimitQuery()
    copy.applyScope(groupQuery)

    const inner = (groupQuery.knexQuery as unknown as { _single: { table: object } })._single
      .table as Record<symbol, { mode?: string } | undefined>
    const groupLimitScope = Symbol.for('@kevinjohn/adonisjs-lucid-soft-delete/group-limit-scope')
    assert.equal(inner[groupLimitScope]?.mode, 'default')
    assert.lengthOf(groupQuery.toQuery().match(/deleted_at. is null/gi) ?? [], 1)
    const activeRows = await groupQuery
    assert.deepEqual(
      activeRows.map((post) => post.id),
      [active.id]
    )

    relation.onlyTrashed()
    const preview = groupQuery.toQuery()
    assert.lengthOf(preview.match(/deleted_at. is not null/gi) ?? [], 1)
    assert.notMatch(preview, /deleted_at. is null/i)
    const trashedRows = await groupQuery
    assert.deepEqual(
      trashedRows.map((post) => post.id),
      [trashed.id]
    )

    const clone = groupQuery.clone().withTrashed()
    assert.notInclude(clone.toQuery(), 'deleted_at')
    assert.match(groupQuery.toQuery(), /deleted_at. is not null/i)
  })

  test('scopes has-many rows before applying per-parent limits in each mode', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)

    const firstUser = new RelationUser()
    firstUser.fill({ username: 'first', email: 'first@example.test', managerId: null })
    await firstUser.save()

    const secondUser = new RelationUser()
    secondUser.fill({ username: 'second', email: 'second@example.test', managerId: null })
    await secondUser.save()

    async function createPost(
      userId: number,
      title: string,
      { trashed = false }: { trashed?: boolean } = {}
    ) {
      const post = new RelationPost()
      post.fill({ userId, title })
      await post.save()
      if (trashed) await post.delete()
      return post
    }

    const firstActiveOne = await createPost(firstUser.id, 'first-active-one')
    const firstDeleted = await createPost(firstUser.id, 'first-deleted', { trashed: true })
    const firstActiveTwo = await createPost(firstUser.id, 'first-active-two')
    await createPost(firstUser.id, 'first-active-three')

    const secondDeletedOne = await createPost(secondUser.id, 'second-deleted-one', {
      trashed: true,
    })
    const secondActiveOne = await createPost(secondUser.id, 'second-active-one')
    const secondDeletedTwo = await createPost(secondUser.id, 'second-deleted-two', {
      trashed: true,
    })
    const secondActiveTwo = await createPost(secondUser.id, 'second-active-two')

    const activeUsers = await RelationUser.query()
      .orderBy('id')
      .preload('posts', (posts) => posts.groupLimit(2).groupOrderBy('id', 'asc'))
    assert.deepEqual(
      activeUsers.map((user) => user.posts.map((post) => post.id)),
      [
        [firstActiveOne.id, firstActiveTwo.id],
        [secondActiveOne.id, secondActiveTwo.id],
      ]
    )

    const allUsers = await RelationUser.query()
      .orderBy('id')
      .preload('posts', (posts) => posts.groupLimit(3).groupOrderBy('id', 'asc').withTrashed())
    assert.deepEqual(
      allUsers.map((user) => user.posts.map((post) => post.id)),
      [
        [firstActiveOne.id, firstDeleted.id, firstActiveTwo.id],
        [secondDeletedOne.id, secondActiveOne.id, secondDeletedTwo.id],
      ]
    )

    const deletedUsers = await RelationUser.query()
      .orderBy('id')
      .preload('posts', (posts) => posts.groupLimit(2).groupOrderBy('id', 'asc').onlyTrashed())
    assert.deepEqual(
      deletedUsers.map((user) => user.posts.map((post) => post.id)),
      [[firstDeleted.id], [secondDeletedOne.id, secondDeletedTwo.id]]
    )
  })

  test('scopes many-to-many rows before applying per-parent limits in each mode', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)

    const firstUser = new RelationUser()
    firstUser.fill({ username: 'first-m2m', email: 'first-m2m@example.test', managerId: null })
    await firstUser.save()

    const secondUser = new RelationUser()
    secondUser.fill({ username: 'second-m2m', email: 'second-m2m@example.test', managerId: null })
    await secondUser.save()

    async function createIndustry(title: string, { trashed = false }: { trashed?: boolean } = {}) {
      const industry = new RelationIndustry()
      industry.fill({ title })
      await industry.save()
      if (trashed) await industry.delete()
      return industry
    }

    const firstActiveOne = await createIndustry('first-active-one')
    const firstDeleted = await createIndustry('first-deleted', { trashed: true })
    const firstActiveTwo = await createIndustry('first-active-two')
    const firstActiveThree = await createIndustry('first-active-three')

    const secondDeletedOne = await createIndustry('second-deleted-one', { trashed: true })
    const secondActiveOne = await createIndustry('second-active-one')
    const secondDeletedTwo = await createIndustry('second-deleted-two', { trashed: true })
    const secondActiveTwo = await createIndustry('second-active-two')

    await firstUser
      .related('industries')
      .attach([firstActiveOne.id, firstDeleted.id, firstActiveTwo.id, firstActiveThree.id])
    await secondUser
      .related('industries')
      .attach([secondDeletedOne.id, secondActiveOne.id, secondDeletedTwo.id, secondActiveTwo.id])

    const activeUsers = await RelationUser.query()
      .orderBy('id')
      .preload('industries', (industries) =>
        industries.groupLimit(2).groupOrderBy('industries.id', 'asc')
      )
    assert.deepEqual(
      activeUsers.map((user) => user.industries.map((industry) => industry.id)),
      [
        [firstActiveOne.id, firstActiveTwo.id],
        [secondActiveOne.id, secondActiveTwo.id],
      ]
    )

    const allUsers = await RelationUser.query()
      .orderBy('id')
      .preload('industries', (industries) =>
        industries.groupLimit(3).groupOrderBy('industries.id', 'asc').withTrashed()
      )
    assert.deepEqual(
      allUsers.map((user) => user.industries.map((industry) => industry.id)),
      [
        [firstActiveOne.id, firstDeleted.id, firstActiveTwo.id],
        [secondDeletedOne.id, secondActiveOne.id, secondDeletedTwo.id],
      ]
    )

    const deletedUsers = await RelationUser.query()
      .orderBy('id')
      .preload('industries', (industries) =>
        industries.groupLimit(2).groupOrderBy('industries.id', 'asc').onlyTrashed()
      )
    assert.deepEqual(
      deletedUsers.map((user) => user.industries.map((industry) => industry.id)),
      [[firstDeleted.id], [secondDeletedOne.id, secondDeletedTwo.id]]
    )
  })

  test('scopes has-many-through rows before applying per-parent limits in each mode', async ({
    assert,
  }) => {
    const queries: string[] = []
    const db = await createDatabase((event) => queries.push(event.sql))
    await createTables(db)

    async function createUser(username: string) {
      const user = new RelationUser()
      user.fill({ username, email: `${username}@example.test`, managerId: null })
      await user.save()
      const post = new RelationPost()
      post.fill({ userId: user.id, title: `${username}-post` })
      await post.save()
      return { user, post }
    }

    async function createComment(
      postId: number,
      body: string,
      { trashed = false }: { trashed?: boolean } = {}
    ) {
      const comment = new RelationComment()
      comment.fill({ postId, body })
      await comment.save()
      if (trashed) await comment.delete()
      return comment
    }

    const first = await createUser('first-hmt')
    const second = await createUser('second-hmt')

    const firstActiveOne = await createComment(first.post.id, 'first-active-one')
    const firstDeleted = await createComment(first.post.id, 'first-deleted', { trashed: true })
    const firstActiveTwo = await createComment(first.post.id, 'first-active-two')
    await createComment(first.post.id, 'first-active-three')

    const secondDeletedOne = await createComment(second.post.id, 'second-deleted-one', {
      trashed: true,
    })
    const secondActiveOne = await createComment(second.post.id, 'second-active-one')
    const secondDeletedTwo = await createComment(second.post.id, 'second-deleted-two', {
      trashed: true,
    })
    const secondActiveTwo = await createComment(second.post.id, 'second-active-two')

    queries.length = 0
    const activeUsers = await RelationUser.query()
      .orderBy('id')
      .preload('comments', (comments) => comments.groupLimit(2).groupOrderBy('comments.id', 'asc'))
    assert.deepEqual(
      activeUsers.map((user) => user.comments.map((comment) => comment.id)),
      [
        [firstActiveOne.id, firstActiveTwo.id],
        [secondActiveOne.id, secondActiveTwo.id],
      ]
    )
    const sql = queries.find((query) => query.includes('adonis_group_limit_counter'))
    assert.isDefined(sql)
    assertFilterInsideGroupLimitSubquery(assert, sql!)

    const allUsers = await RelationUser.query()
      .orderBy('id')
      .preload('comments', (comments) =>
        comments.groupLimit(3).groupOrderBy('comments.id', 'asc').withTrashed()
      )
    assert.deepEqual(
      allUsers.map((user) => user.comments.map((comment) => comment.id)),
      [
        [firstActiveOne.id, firstDeleted.id, firstActiveTwo.id],
        [secondDeletedOne.id, secondActiveOne.id, secondDeletedTwo.id],
      ]
    )

    const deletedUsers = await RelationUser.query()
      .orderBy('id')
      .preload('comments', (comments) =>
        comments.groupLimit(2).groupOrderBy('comments.id', 'asc').onlyTrashed()
      )
    assert.deepEqual(
      deletedUsers.map((user) => user.comments.map((comment) => comment.id)),
      [[firstDeleted.id], [secondDeletedOne.id, secondDeletedTwo.id]]
    )
  })

  test('qualifies group-limit scopes through literal-dot object and string aliases', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)

    const user = new RelationUser()
    user.fill({ username: 'aliased-limit', email: 'aliased-limit@example.test', managerId: null })
    await user.save()

    const deletedPosts = await RelationPost.createMany([
      { userId: user.id, title: 'deleted-one' },
      { userId: user.id, title: 'deleted-two' },
    ])
    await Promise.all(deletedPosts.map((post) => post.delete()))
    const activePosts = await RelationPost.createMany([
      { userId: user.id, title: 'active-one' },
      { userId: user.id, title: 'active-two' },
    ])

    const objectDefault = await RelationUser.query()
      .where('id', user.id)
      .preload('posts', (posts) =>
        posts.from({ 'post.rows': 'posts' }).groupLimit(2).groupOrderBy('id', 'asc')
      )
      .firstOrFail()
    assert.deepEqual(
      objectDefault.posts.map((post) => post.id),
      activePosts.map((post) => post.id)
    )

    const objectOnly = await RelationUser.query()
      .where('id', user.id)
      .preload('posts', (posts) =>
        posts.from({ 'post.rows': 'posts' }).groupLimit(2).groupOrderBy('id', 'asc').onlyTrashed()
      )
      .firstOrFail()
    assert.deepEqual(
      objectOnly.posts.map((post) => post.id),
      deletedPosts.map((post) => post.id)
    )

    const stringDefault = await RelationUser.query()
      .where('id', user.id)
      .preload('posts', (posts) =>
        posts.from('posts as post.rows').groupLimit(2).groupOrderBy('id', 'asc')
      )
      .firstOrFail()
    assert.deepEqual(
      stringDefault.posts.map((post) => post.id),
      activePosts.map((post) => post.id)
    )

    const stringOnly = await RelationUser.query()
      .where('id', user.id)
      .preload('posts', (posts) =>
        posts.from('posts as post.rows').groupLimit(2).groupOrderBy('id', 'asc').onlyTrashed()
      )
      .firstOrFail()
    assert.deepEqual(
      stringOnly.posts.map((post) => post.id),
      deletedPosts.map((post) => post.id)
    )
  })

  test('groups OR predicates before applying the group-limit soft-delete scope', async ({
    assert,
  }) => {
    const queries: string[] = []
    const db = await createDatabase((event) => queries.push(event.sql))
    await createTables(db)

    const user = new RelationUser()
    user.fill({ username: 'or-limit', email: 'or-limit@example.test', managerId: null })
    await user.save()

    const deletedMatch = new RelationPost()
    deletedMatch.fill({ userId: user.id, title: 'deleted-match' })
    await deletedMatch.save()
    await deletedMatch.delete()

    const activeMatch = new RelationPost()
    activeMatch.fill({ userId: user.id, title: 'active-match' })
    await activeMatch.save()

    const users = await RelationUser.query()
      .where('id', user.id)
      .preload('posts', (posts) =>
        posts
          .groupLimit(1)
          .groupOrderBy('id', 'asc')
          .where('title', 'deleted-match')
          .orWhere('title', 'active-match')
      )

    const sql = queries.find((query) => query.includes('adonis_group_limit_counter'))
    assert.isDefined(sql)
    assertFilterInsideGroupLimitSubquery(assert, sql!)
    assert.match(sql!, /where\s+\(.*\bor\b.*\)\s+and .*deleted_at.*is null/i)
    assert.deepEqual(
      users[0].posts.map((post) => post.id),
      [activeMatch.id]
    )

    const m2mUser = new RelationUser()
    m2mUser.fill({
      username: 'm2m-or-limit',
      email: 'm2m-or-limit@example.test',
      managerId: null,
    })
    await m2mUser.save()

    const deletedIndustry = new RelationIndustry()
    deletedIndustry.fill({ title: 'm2m-deleted-match' })
    await deletedIndustry.save()
    await deletedIndustry.delete()

    const activeIndustry = new RelationIndustry()
    activeIndustry.fill({ title: 'm2m-active-match' })
    await activeIndustry.save()
    await m2mUser.related('industries').attach([deletedIndustry.id, activeIndustry.id])

    queries.length = 0
    const m2mUsers = await RelationUser.query()
      .where('id', m2mUser.id)
      .preload('industries', (industries) =>
        industries
          .groupLimit(1)
          .groupOrderBy('industries.id', 'asc')
          .where('title', 'm2m-deleted-match')
          .orWhere('title', 'm2m-active-match')
      )

    const m2mSql = queries.find((query) => query.includes('adonis_group_limit_counter'))
    assert.isDefined(m2mSql)
    assertFilterInsideGroupLimitSubquery(assert, m2mSql!)
    assert.match(m2mSql!, /where\s+\(.*\bor\b.*\)\s+and .*deleted_at.*is null/i)
    assert.deepEqual(
      m2mUsers[0].industries.map((industry) => industry.id),
      [activeIndustry.id]
    )
  })
})
