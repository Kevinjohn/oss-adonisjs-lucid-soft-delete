/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file included with this source code.
 */

import { compose } from '@adonisjs/core/helpers'
import { InvalidArgumentsException } from '@adonisjs/core/exceptions'
import {
  BaseModel,
  beforeDelete,
  beforeFetch,
  beforeUpdate,
  column,
  ModelQueryBuilder,
} from '@adonisjs/lucid/orm'
import { getActiveTest, test } from '@japa/runner'
import { DateTime, Settings } from 'luxon'
import { randomUUID } from 'node:crypto'
import { errors, withSoftDeletes } from '../index.ts'
import { extendModelQueryBuilder } from '../src/bindings/model_query_builder.ts'
import { executeWithReceipt } from '../src/receipts.ts'
import { createDatabase, createSecondaryConnection, createTables, dbClient } from './helpers.ts'
import { CustomPost, RelationPost, RelationUser } from './helpers/models.ts'
import {
  cleanupReceiptLock,
  openReceiptConnection,
  openReceiptTransaction,
  ReceiptLockConnections,
  waitForReceiptLock,
} from './helpers/receipt_lock_wait.ts'

class LifecycleUser extends compose(BaseModel, withSoftDeletes) {
  static table = 'users'
  static hooksRun = 0
  @column({ isPrimary: true }) declare id: number
  @column() declare username: string
  @column() declare companyId: number
  @column.dateTime() declare updatedAt: DateTime
  @beforeDelete()
  @beforeUpdate()
  static trackHook() {
    this.hooksRun++
  }
}

class HandleUser extends compose(BaseModel, withSoftDeletes) {
  static table = 'users'
  static primaryKey = 'handle'
  @column({ isPrimary: true, columnName: 'username' }) declare handle: string
  @column() declare companyId: number
}

class BigKey extends compose(BaseModel, withSoftDeletes) {
  static table = 'big_keys'
  @column({ isPrimary: true }) declare id: number | string
  @column() declare label: string
}

class BinaryKey extends compose(BaseModel, withSoftDeletes) {
  static table = 'binary_keys'
  @column({ isPrimary: true }) declare id: Uint8Array
}

class FetchUser extends LifecycleUser {
  static table = 'users'
  static fetchHooksRun = 0
  @beforeFetch()
  static trackFetch() {
    this.fetchHooksRun++
  }
}

async function openTransaction(db: Awaited<ReturnType<typeof createDatabase>>) {
  const trx = await db.transaction()
  getActiveTest()?.cleanup(async () => {
    if (!trx.isCompleted) await trx.rollback()
  })
  return trx
}

async function withTransaction<T>(
  db: Awaited<ReturnType<typeof createDatabase>>,
  {
    run,
    commit = true,
  }: {
    run: (trx: Awaited<ReturnType<typeof db.transaction>>) => Promise<T>
    commit?: boolean
  }
) {
  const trx = await openTransaction(db)
  try {
    const result = await run(trx)
    if (commit) await trx.commit()
    else await trx.rollback()
    return result
  } catch (error) {
    if (!trx.isCompleted) await trx.rollback()
    throw error
  }
}

test.group('Builder receipts', (group) => {
  group.setup(() => extendModelQueryBuilder(ModelQueryBuilder))

  test('count mode is unchanged by the receipt code path', async ({ assert }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql.toLowerCase()))
    await createTables(db)
    for (const entry of ['outside', 'inside'] as const) {
      const user = await LifecycleUser.create({ username: `count-${entry}` })
      const trx = entry === 'inside' ? await openTransaction(db) : undefined
      const calls = [
        (client?: typeof trx) =>
          LifecycleUser.query(client ? { client } : {})
            .where('id', user.id)
            .softDelete(),
        (client?: typeof trx) =>
          LifecycleUser.query(client ? { client } : {})
            .where('id', user.id)
            .restore(),
        (client?: typeof trx) =>
          LifecycleUser.query(client ? { client } : {})
            .where('id', user.id)
            .forceDelete(),
      ]
      for (const call of calls) {
        const start = statements.length
        const result = await call(trx)
        assert.typeOf(result, 'number')
        assert.lengthOf(statements.slice(start), 1)
        assert.notInclude(statements.slice(start)[0], 'select')
      }
      if (trx) await trx.rollback()
    }
  })

  test('zero, one and many rows per operation with ids as a set', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    await withTransaction(db, {
      run: async (trx) => {
        await trx
          .table('users')
          .insert([
            { username: 'receipt-one' },
            { username: 'receipt-two' },
            { username: 'receipt-three' },
          ])
        const rows = await LifecycleUser.query({ client: trx }).orderBy('id')
        const empty = await LifecycleUser.query({ client: trx })
          .where('id', -1)
          .softDelete({ receipt: true })
        assert.deepEqual(empty, { count: 0, ids: [], deletedAt: null })
        const one = await LifecycleUser.query({ client: trx })
          .where('id', rows[0].id)
          .softDelete({ receipt: true })
        assert.equal(one.count, 1)
        assert.sameMembers(one.ids, [rows[0].id])
        assert.isTrue(DateTime.isDateTime(one.deletedAt))
        assert.equal(one.count, one.ids.length)
        const many = await LifecycleUser.query({ client: trx })
          .whereIn('id', [rows[1].id, rows[2].id])
          .withTrashed()
          .softDelete({ receipt: true })
        assert.equal(many.count, 2)
        assert.sameMembers(many.ids, [rows[1].id, rows[2].id])
        assert.equal(many.count, many.ids.length)
        const restored = await LifecycleUser.query({ client: trx })
          .whereIn(
            'id',
            rows.map((row) => row.id)
          )
          .restore({ receipt: true })
        assert.equal(restored.count, 3)
        assert.sameMembers(
          restored.ids,
          rows.map((row) => row.id)
        )
        assert.equal(restored.count, restored.ids.length)
        await LifecycleUser.query({ client: trx })
          .whereIn('id', [rows[0].id, rows[1].id])
          .softDelete()
        const purged = await LifecycleUser.query({ client: trx })
          .whereIn('id', [rows[0].id, rows[1].id])
          .onlyTrashed()
          .forceDelete({ receipt: true })
        assert.equal(purged.count, 2)
        assert.sameMembers(purged.ids, [rows[0].id, rows[1].id])
        assert.equal(purged.count, purged.ids.length)
      },
    })
  })

  test('onlyTrashed softDelete returns an empty receipt without a statement', async ({
    assert,
  }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const user = await LifecycleUser.create({ username: 'only-empty' })
    const trx = await openTransaction(db)
    const start = statements.length
    const result = await LifecycleUser.query({ client: trx })
      .where('id', user.id)
      .onlyTrashed()
      .softDelete({ receipt: true })
    assert.deepEqual(result, { count: 0, ids: [], deletedAt: null })
    assert.lengthOf(statements.slice(start), 0)
    await trx.rollback()
  })

  test("deletedAt equals the stored value at the dialect's precision", async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const previousNow = Settings.now
    Settings.now = () => Date.UTC(2026, 9, 27, 12, 30, 0, 789)
    try {
      const row = await LifecycleUser.create({ username: 'timestamp-precision' })
      const trx = await openTransaction(db)
      const receipt = await LifecycleUser.query({ client: trx })
        .where('id', row.id)
        .softDelete({ receipt: true })
      const fetched = await LifecycleUser.query({ client: trx })
        .withTrashed()
        .where('id', row.id)
        .firstOrFail()
      assert.equal(fetched.deletedAt!.toMillis(), receipt.deletedAt!.toMillis())
      assert.equal(receipt.deletedAt!.millisecond, dbClient === 'pg' ? 789 : 0)
      await trx.rollback()
    } finally {
      Settings.now = previousNow
    }
  })

  test('mixed active and trashed selections and tenant predicates', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const users = await LifecycleUser.createMany([
      { username: 'tenant-one-active', companyId: 1 },
      { username: 'tenant-one-trashed', companyId: 1 },
      { username: 'tenant-two-active', companyId: 2 },
      { username: 'tenant-two-trashed', companyId: 2 },
    ])
    await LifecycleUser.query().where('id', users[1].id).softDelete()
    await LifecycleUser.query().where('id', users[3].id).softDelete()
    const trx = await openTransaction(db)
    const deleted = await LifecycleUser.query({ client: trx })
      .where('company_id', 1)
      .softDelete({ receipt: true })
    assert.sameMembers(deleted.ids, [users[0].id])
    const restored = await LifecycleUser.query({ client: trx })
      .where('company_id', 1)
      .restore({ receipt: true })
    assert.sameMembers(restored.ids, [users[0].id, users[1].id])
    await LifecycleUser.query({ client: trx })
      .whereIn('id', [users[0].id, users[1].id])
      .softDelete()
    const purged = await LifecycleUser.query({ client: trx })
      .where('company_id', 1)
      .onlyTrashed()
      .forceDelete({ receipt: true })
    assert.sameMembers(purged.ids, [users[0].id, users[1].id])
    const otherTenant = await trx.from('users').where('company_id', 2)
    assert.lengthOf(otherTenant, 2)
    assert.isNull(otherTenant[0].deleted_at)
    assert.isNotNull(otherTenant[1].deleted_at)
    await trx.rollback()
  })

  test('grouped OR, whereIn and an aliased base table', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const rows = await LifecycleUser.createMany([
      { username: 'group-a', companyId: 1 },
      { username: 'group-b', companyId: 1 },
      { username: 'group-other', companyId: 2 },
      { username: 'group-unmatched', companyId: 1 },
    ])
    const trx = await openTransaction(db)
    const query = LifecycleUser.query({ client: trx })
      .from('users as selected')
      .where('company_id', 1)
      .whereIn(
        'id',
        rows.slice(0, 3).map((row) => row.id)
      )
      .where((nested) => nested.where('username', 'group-a').orWhere('username', 'group-b'))
    const receipt = await query.softDelete({ receipt: true })
    assert.sameMembers(receipt.ids, [rows[0].id, rows[1].id])
    assert.lengthOf(await trx.from('users').whereNull('deleted_at'), 2)
    const purged = await LifecycleUser.query({ client: trx })
      .from('users as selected')
      .whereIn('id', receipt.ids as number[])
      .onlyTrashed()
      .forceDelete({ receipt: true })
    assert.equal(purged.count, 2)
    assert.sameMembers(purged.ids, receipt.ids)
    await trx.rollback()
  })

  test('custom primary key attribute mapped to a different column', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    await HandleUser.createMany([
      { handle: 'one', companyId: 1 },
      { handle: 'two', companyId: 1 },
    ])
    const trx = await openTransaction(db)
    const receipt = await HandleUser.query({ client: trx }).softDelete({ receipt: true })
    assert.sameMembers(receipt.ids, ['one', 'two'])
    await trx.rollback()
  })

  test('bigint primary keys keep driver precision', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const id = dbClient === 'pg' ? '9007199254740993' : '4000000000'
    await db.table('big_keys').insert({ id, label: 'precision' })
    const trx = await openTransaction(db)
    const receipt = await BigKey.query({ client: trx }).softDelete({ receipt: true })
    assert.deepEqual(receipt.ids, dbClient === 'pg' ? ['9007199254740993'] : [4000000000])
    await trx.rollback()
  })

  test('binary primary keys retain their driver representation in receipts', async ({ assert }) => {
    if (dbClient !== 'sqlite') return
    const db = await createDatabase()
    await db.connection().schema.createTable('binary_keys', (table) => {
      table.binary('id').primary()
      table.timestamp('deleted_at', { useTz: true })
    })
    const key = Buffer.from([1, 2, 3])
    await db.table('binary_keys').insert({ id: key })
    const trx = await openTransaction(db)
    const receipt = await BinaryKey.query({ client: trx }).softDelete({ receipt: true })
    assert.equal(receipt.count, 1)
    assert.isTrue(Buffer.isBuffer(receipt.ids[0]))
    assert.deepEqual(receipt.ids[0], key)
    await trx.rollback()
  })

  test('renamed deletedAt column and bypassed prepare', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    await db.table('posts').insert({ title: 'custom-receipt' })
    const trx = await openTransaction(db)
    const deleted = await CustomPost.query({ client: trx }).softDelete({ receipt: true })
    assert.equal(deleted.count, 1)
    const row = await trx.from('posts').firstOrFail()
    assert.isNotNull(row.deletedAt)
    assert.isNull(row.deleted_at)
    const purged = await CustomPost.query({ client: trx })
      .onlyTrashed()
      .forceDelete({ receipt: true })
    assert.equal(purged.count, 1)
    await trx.rollback()
  })

  test('hooks, updatedAt and fetch hooks stay untouched', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const users = await FetchUser.createMany([
      { username: 'hooks-receipt-update' },
      { username: 'hooks-receipt-delete' },
    ])
    const stamp = DateTime.utc(2020, 1, 1).toFormat(db.connection().dialect.dateTimeFormat)
    await db.from('users').update({ updated_at: stamp })
    const before = await db.from('users').where('id', users[0].id).firstOrFail()
    LifecycleUser.hooksRun = 0
    FetchUser.hooksRun = 0
    FetchUser.fetchHooksRun = 0
    const trx = await openTransaction(db)
    await FetchUser.query({ client: trx }).where('id', users[0].id).softDelete({ receipt: true })
    await FetchUser.query({ client: trx }).where('id', users[0].id).restore({ receipt: true })
    await FetchUser.query({ client: trx }).where('id', users[1].id).forceDelete({ receipt: true })
    assert.equal(LifecycleUser.hooksRun, 0)
    assert.equal(FetchUser.hooksRun, 0)
    assert.equal(FetchUser.fetchHooksRun, 0)
    const persisted = await trx.from('users').where('id', users[0].id).firstOrFail()
    assert.equal(String(persisted.updated_at), String(before.updated_at))
    assert.isNull(await trx.from('users').where('id', users[1].id).first())
    await trx.rollback()
  })

  test('default-mode restore selects trashed rows on the preselect path', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const rows = await LifecycleUser.createMany([
      { username: 'restore-a' },
      { username: 'restore-b' },
      { username: 'restore-active' },
    ])
    await LifecycleUser.query().whereIn('id', [rows[0].id, rows[1].id]).softDelete()
    const trx = await openTransaction(db)
    const receipt = await LifecycleUser.query({ client: trx }).restore({ receipt: true })
    assert.equal(receipt.count, 2)
    assert.sameMembers(receipt.ids, [rows[0].id, rows[1].id])
    await trx.rollback()
  }).skip(dbClient === 'pg', 'single-statement RETURNING path')

  test('reused, cloned and mode-switched builders', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const row = await LifecycleUser.create({ username: 'reuse-receipt' })
    const trx = await openTransaction(db)
    const builder = LifecycleUser.query({ client: trx }).where('id', row.id)
    const first = await builder.softDelete({ receipt: true })
    assert.equal(first.count, 1)
    assert.deepEqual(await builder.softDelete({ receipt: true }), {
      count: 0,
      ids: [],
      deletedAt: null,
    })
    assert.notMatch(builder.toQuery(), /deleted_at. is null/i)
    const cloned = await builder.clone().softDelete({ receipt: true })
    assert.equal(cloned.count, 0)
    assert.equal(await builder.softDelete(), 0)
    const purged = await builder.onlyTrashed().forceDelete({ receipt: true })
    assert.equal(purged.count, 1)
    const withTrashed = builder.withTrashed()
    const sql = withTrashed.toQuery()
    const empty = await withTrashed.forceDelete({ receipt: true })
    assert.equal(empty.count, 0)
    assert.equal(withTrashed.toQuery(), sql)
    await trx.table('users').insert({ username: 'reuse-count-first' })
    const second = await LifecycleUser.query({ client: trx })
      .where('username', 'reuse-count-first')
      .firstOrFail()
    const reverse = LifecycleUser.query({ client: trx }).where('id', second.id)
    assert.equal(await reverse.softDelete(), 1)
    const secondReceipt = await reverse.softDelete({ receipt: true })
    assert.equal(secondReceipt.count, 0)
    await trx.rollback()
  })

  test('a receipt preserves the caller Knex write method after a count operation', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const karen = await LifecycleUser.create({ username: 'karen-page' })
    const matt = await LifecycleUser.create({ username: 'matt-murdock' })
    const trx = await openTransaction(db)

    const update = LifecycleUser.query({ client: trx }).where('id', karen.id)
    assert.equal(await update.softDelete(), 1)
    assert.equal(update.knexQuery.toSQL().method, 'update')
    assert.deepEqual(await update.restore({ receipt: true }), { count: 1, ids: [karen.id] })
    assert.equal(update.knexQuery.toSQL().method, 'update')

    const deletion = LifecycleUser.query().useTransaction(trx).where('id', matt.id)
    assert.equal(await deletion.onlyTrashed().forceDelete(), 0)
    assert.equal(deletion.knexQuery.toSQL().method, 'del')
    const receipt = await deletion.withTrashed().softDelete({ receipt: true })
    assert.deepEqual(receipt.ids, [matt.id])
    assert.equal(deletion.knexQuery.toSQL().method, 'del')
    const updated = await trx.from('users').where('id', matt.id).firstOrFail()
    assert.exists(updated.deleted_at)

    await trx.rollback()
    const persisted = await db.from('users').where('id', matt.id).firstOrFail()
    assert.isNull(persisted.deleted_at)
  })

  test('receipts preserve the caller SQL and its installed read filter through every write', async ({
    assert,
  }) => {
    const db = await createDatabase()
    await createTables(db)
    const trx = await openTransaction(db)
    const row = await LifecycleUser.create({ username: 'karen-page' }, { client: trx })
    const bystander = await LifecycleUser.create({ username: 'foggy-nelson' }, { client: trx })
    const builder = LifecycleUser.query({ client: trx })
      .where('id', row.id)
      .orWhere('username', row.username)
      .onlyTrashed()
    assert.deepEqual(await builder, [])
    const readSql = builder.toQuery()

    const deletion = await builder.clone().withTrashed().softDelete({ receipt: true })
    assert.deepEqual(deletion.ids, [row.id])
    assert.equal(builder.toQuery(), readSql)
    const deletedRows = await builder
    assert.deepEqual(
      deletedRows.map((user) => user.id),
      [row.id]
    )

    const restoration = await builder.restore({ receipt: true })
    assert.deepEqual(restoration.ids, [row.id])
    assert.equal(builder.toQuery(), readSql)

    const all = builder.withTrashed()
    const allSql = all.toQuery()
    const purge = await all.forceDelete({ receipt: true })
    assert.deepEqual(purge.ids, [row.id])
    assert.equal(all.toQuery(), allSql)
    const remaining = await LifecycleUser.query({ client: trx })
    assert.deepEqual(
      remaining.map((user) => user.id),
      [bystander.id]
    )
    await trx.rollback()
  })

  test('has-many builders retain the parent predicate; other relation shapes reject', async ({
    assert,
  }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql.toLowerCase()))
    await createTables(db)
    const parent = await RelationUser.create({ username: 'receipt-parent' })
    const other = await RelationUser.create({ username: 'receipt-other' })
    const posts = await RelationPost.createMany([
      { userId: parent.id, title: 'selected' },
      { userId: other.id, title: 'other' },
    ])
    const trx = await openTransaction(db)
    const related = parent.related('posts').query().useTransaction(trx)
    const first = await related.softDelete({ receipt: true })
    assert.equal(first.count, 1)
    assert.sameMembers(first.ids, [posts[0].id])
    const second = await related.softDelete({ receipt: true })
    assert.equal(second.count, 0)
    const start = statements.length
    await assert.rejects(
      () => parent.related('profile').query().useTransaction(trx).softDelete({ receipt: true }),
      errors.E_BULK_RECEIPT_UNSUPPORTED
    )
    assert.lengthOf(statements.slice(start), 0)
    await assert.rejects(
      () => posts[0].related('user').query().useTransaction(trx).softDelete({ receipt: true }),
      errors.E_BULK_RECEIPT_UNSUPPORTED
    )
    await assert.rejects(
      () => parent.related('industries').query().useTransaction(trx).softDelete({ receipt: true }),
      /many-to-many/
    )
    await assert.rejects(
      () => parent.related('comments').query().useTransaction(trx).softDelete({ receipt: true }),
      /has-many-through/
    )
    const persisted = await trx.from('posts').where('id', posts[1].id).firstOrFail()
    assert.isNull(persisted.deleted_at)
    await trx.rollback()
  })

  test('has-many group limits and ordering reject receipt writes before any statement', async ({
    assert,
  }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const parent = await RelationUser.create({ username: 'grouped-receipt-parent' })
    const posts = await RelationPost.createMany([
      { userId: parent.id, title: 'active' },
      { userId: parent.id, title: 'trashed' },
    ])
    await posts[1].delete()
    const trx = await openTransaction(db)
    const before = await trx.from('posts').orderBy('id')
    const query = () => parent.related('posts').query().useTransaction(trx)
    const shapes: Array<(builder: ReturnType<typeof query>) => ReturnType<typeof query>> = [
      (builder) => builder.groupLimit(1),
      (builder) => builder.groupOrderBy('id', 'desc'),
      (builder) => builder.groupLimit(1).groupOrderBy('id', 'desc'),
      (builder) => builder.groupLimit(0),
    ]
    for (const operation of ['forceDelete', 'softDelete', 'restore'] as const) {
      for (const shape of shapes) {
        const start = statements.length
        await assert.rejects(
          () => shape(query())[operation]({ receipt: true }),
          errors.E_BULK_RECEIPT_UNSUPPORTED
        )
        assert.lengthOf(statements.slice(start), 0)
      }
    }
    assert.deepEqual(await trx.from('posts').orderBy('id'), before)
    await trx.rollback()
  })

  test('unsupported query shapes reject before any statement', async ({ assert }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const trx = await openTransaction(db)
    const base = LifecycleUser.query({ client: trx })
    const shapes: Array<(query: typeof base) => typeof base> = [
      (q) => q.join('posts', 'posts.user_id', 'users.id'),
      (q) => q.groupBy('id'),
      (q) => q.orderBy('id'),
      (q) => q.limit(1),
      (q) => q.limit(0),
      (q) => q.offset(1),
      (q) => q.offset(0),
      (q) => q.count('* as total'),
      (q) => q.from(db.from('users').as('sub')),
    ]
    for (const shape of shapes) {
      const start = statements.length
      await assert.rejects(
        () => shape(LifecycleUser.query({ client: trx })).softDelete({ receipt: true }),
        errors.E_BULK_RECEIPT_UNSUPPORTED
      )
      assert.lengthOf(statements.slice(start), 0)
    }
    await trx.rollback()
  })

  test('receipt mode accepts cleared windows and aggregate projections', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const user = await LifecycleUser.create({ username: 'cleared-receipt' })
    const trx = await openTransaction(db)
    for (const shape of ['limit', 'offset', 'aggregate'] as const) {
      const query = LifecycleUser.query({ client: trx }).where('id', user.id)
      if (shape === 'limit') query.limit(1).clearLimit()
      else if (shape === 'offset') query.offset(1).clearOffset()
      else query.count('* as total').clearSelect()
      const receipt = await query.softDelete({ receipt: true })
      assert.deepEqual(receipt.ids, [user.id])
      await LifecycleUser.query({ client: trx }).where('id', user.id).restore()
    }
    await trx.rollback()
  })

  test('receipt mode requires a transaction on every dialect', async ({ assert, cleanup }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const user = await LifecycleUser.create({ username: 'transaction-required' })
    const start = statements.length
    await assert.rejects(
      () => LifecycleUser.query().where('id', user.id).softDelete({ receipt: true }),
      errors.E_BULK_RECEIPT_REQUIRES_TRANSACTION
    )
    assert.lengthOf(statements.slice(start), 0)
    const unchanged = await db.from('users').where('id', user.id).firstOrFail()
    assert.isNull(unchanged.deleted_at)
    for (const mode of ['client', 'useTransaction'] as const) {
      const trx = await openTransaction(db)
      const query =
        mode === 'client'
          ? LifecycleUser.query({ client: trx })
          : LifecycleUser.query().useTransaction(trx)
      const receipt = await query.where('id', user.id).softDelete({ receipt: true })
      assert.equal(receipt.count, 1)
      await trx.rollback()
    }
    await db.beginGlobalTransaction()
    cleanup(async () => {
      await db.rollbackGlobalTransaction().catch(() => {})
    })
    const receipt = await LifecycleUser.query().where('id', user.id).softDelete({ receipt: true })
    assert.equal(receipt.count, 1)
    await db.rollbackGlobalTransaction()
  })

  test('options are validated', async ({ assert }) => {
    const statements: string[] = []
    const db = await createDatabase((event) => statements.push(event.sql))
    await createTables(db)
    const user = await LifecycleUser.create({ username: 'options' })
    const trx = await openTransaction(db)
    for (const options of ['yes', { reciept: true }, { receipt: 'true' }, []] as unknown[]) {
      const start = statements.length
      await assert.rejects(
        () =>
          LifecycleUser.query({ client: trx })
            .where('id', user.id)
            .softDelete(options as never),
        InvalidArgumentsException
      )
      assert.lengthOf(statements.slice(start), 0)
    }
    assert.typeOf(
      await LifecycleUser.query({ client: trx }).where('id', user.id).softDelete({}),
      'number'
    )
    assert.typeOf(
      await LifecycleUser.query({ client: trx })
        .where('id', user.id)
        .softDelete({ receipt: false }),
      'number'
    )
    await trx.rollback()
  })

  test('commit persists and rollback reverts a receipted write', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    for (const entry of ['client', 'useTransaction'] as const) {
      for (const operation of ['softDelete', 'restore', 'forceDelete'] as const) {
        for (const commit of [false, true]) {
          const row = await LifecycleUser.create({
            username: `commit-rollback-${entry}-${operation}-${commit}`,
          })
          if (operation !== 'softDelete')
            await LifecycleUser.query().where('id', row.id).softDelete()
          const trx = await openTransaction(db)
          const query =
            entry === 'client'
              ? LifecycleUser.query({ client: trx })
              : LifecycleUser.query().useTransaction(trx)
          const receipt = await query.where('id', row.id)[operation]({ receipt: true })
          assert.equal(receipt.count, 1)
          const inside = await trx.from('users').where('id', row.id).first()
          if (operation === 'forceDelete') assert.isNull(inside)
          else assert.equal(inside?.deleted_at !== null, operation === 'softDelete')
          if (commit) await trx.commit()
          else await trx.rollback()
          const persisted = await db.from('users').where('id', row.id).first()
          if (operation === 'forceDelete') assert.equal(persisted !== null, !commit)
          else
            assert.equal(
              persisted?.deleted_at !== null,
              operation === 'softDelete' ? commit : !commit
            )
        }
      }
    }
  })

  test('named connections', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    await createSecondaryConnection(db)
    await db.table('users').insert({ id: 10, username: 'secondary', deleted_at: null })
    await db.connection('secondary').schema.createTable('users', (table) => {
      table.increments()
      table.string('username')
      table.timestamp('deleted_at', { useTz: true })
    })
    await db
      .connection('secondary')
      .table('users')
      .insert({ id: 10, username: 'secondary', deleted_at: null })
    const trx = await db.connection('secondary').transaction()
    getActiveTest()?.cleanup(async () => {
      if (!trx.isCompleted) await trx.rollback()
    })
    const receipt = await LifecycleUser.query({ connection: 'secondary', client: trx })
      .where('id', 10)
      .softDelete({ receipt: true })
    assert.equal(receipt.count, 1)
    const primaryRow = await db.from('users').where('username', 'secondary').firstOrFail()
    assert.isNull(primaryRow.deleted_at)
    await trx.rollback()
  })

  test('database failures propagate and leave no partial receipt', async ({ assert }) => {
    const queries: Array<{ sql: string; error?: unknown }> = []
    const db = await createDatabase((event) => {
      const queryEvent = event as typeof event & { error?: unknown }
      queries.push({ sql: event.sql, error: queryEvent.error })
    })
    await createTables(db)
    if (dbClient === 'sqlite') await db.rawQuery('PRAGMA foreign_keys = ON').exec()
    await db.table('books').insert({ id: 1, name: 'receipt-book' })
    await db.table('authors').insert({ id: 1, name: 'receipt-author' })
    await db.table('author_book').insert({ book_id: 1, author_id: 1 })
    class Book extends compose(BaseModel, withSoftDeletes) {
      static table = 'books'
      @column({ isPrimary: true }) declare id: number
    }
    const trx = await openTransaction(db)
    let receipt: unknown
    let caught: unknown
    try {
      receipt = await Book.query({ client: trx }).forceDelete({ receipt: true })
    } catch (error) {
      caught = error
    }
    assert.isUndefined(receipt)
    assert.instanceOf(caught, Error)
    const expectedCode = {
      pg: '23503',
      mysql: 'ER_ROW_IS_REFERENCED_2',
      sqlite: 'SQLITE_CONSTRAINT_FOREIGNKEY',
    }[dbClient]
    assert.equal((caught as Error & { code?: string }).code, expectedCode)
    if (dbClient === 'mysql') {
      const errno = (caught as Error & { errno?: number }).errno
      if (errno !== undefined) assert.equal(errno, 1451)
    }
    const failedBookDelete = queries.find(
      ({ sql, error }) =>
        /^\s*delete\s+from\s+(?:"books"|`books`|\[books\]|books)(?=\s|$)/i.test(sql) &&
        error !== undefined
    )
    if (!failedBookDelete) throw new Error('expected a failed DELETE against books')
    assert.equal((failedBookDelete.error as Error & { code?: string }).code, expectedCode)
    await trx.rollback()
    assert.lengthOf(await db.from('books'), 1)
  })

  test('the count divergence check throws with both counts', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    const rows = await LifecycleUser.createMany([
      { username: 'diverge-a' },
      { username: 'diverge-b' },
    ])
    const trx = await openTransaction(db)
    const query = LifecycleUser.query({ client: trx }).whereIn(
      'id',
      rows.map((row) => row.id)
    )
    let caught: unknown
    try {
      await executeWithReceipt(query, async (target) => {
        await target.update({ deleted_at: '2026-10-27 00:00:00' } as never)
        return [0]
      })
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, errors.E_BULK_RECEIPT_DIVERGED)
    assert.equal((caught as errors.BulkReceiptDivergedException).expected, 2)
    assert.equal((caught as errors.BulkReceiptDivergedException).actual, 0)
    await trx.rollback()
    assert.lengthOf(await db.from('users').whereNull('deleted_at'), 2)
  }).skip(dbClient === 'pg', 'single-statement RETURNING path')

  test('MySQL: a predicate that changes between select and write diverges', async ({ assert }) => {
    const db = await createDatabase()
    await createTables(db)
    await db
      .table('users')
      .insert([{ username: 'mysql-diverge-a' }, { username: 'mysql-diverge-b' }])
    const trx = await openTransaction(db)
    await trx.rawQuery('SET @n = 0')
    let caught: unknown
    try {
      await LifecycleUser.query({ client: trx })
        .whereRaw('(@n := @n + 1) <= 2')
        .softDelete({ receipt: true })
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, errors.E_BULK_RECEIPT_DIVERGED)
    assert.equal((caught as errors.BulkReceiptDivergedException).expected, 2)
    assert.equal((caught as errors.BulkReceiptDivergedException).actual, 0)
    await trx.rollback()
    assert.lengthOf(await db.from('users').whereNull('deleted_at'), 2)
  }).skip(dbClient !== 'mysql')

  test('concurrent writer sees the committed receipt', async ({ assert }) => {
    if (dbClient === 'sqlite')
      throw new Error('receipt lock observation requires a server database')
    const db = await createDatabase()
    await createTables(db)
    const rows = await LifecycleUser.createMany([
      { username: 'concurrent-a' },
      { username: 'concurrent-b' },
    ])
    const ids = rows.map((row) => row.id)
    const connections = new ReceiptLockConnections(dbClient)
    let receipt: { deletedAt: DateTime | null } | undefined
    let primaryError: unknown
    try {
      const blocker = await openReceiptConnection(db, connections)
      const competitor = await openReceiptConnection(db, connections)
      const observer = await openReceiptConnection(db, connections)
      const trxB = await connections.wait(openReceiptTransaction(db, competitor))
      const trxA = await connections.wait(openReceiptTransaction(db, blocker))
      let transactionError: unknown
      let b: Promise<unknown> | undefined
      try {
        const deleted = await connections.wait(
          LifecycleUser.query({ client: trxA }).whereIn('id', ids).softDelete({ receipt: true })
        )
        receipt = deleted
        assert.equal(deleted.count, 2)
        const blockerSessionResult = await connections.wait(
          trxA
            .rawQuery(
              dbClient === 'pg' ? 'SELECT pg_backend_pid() AS id' : 'SELECT CONNECTION_ID() AS id'
            )
            .exec()
        )
        const blockerSession =
          dbClient === 'pg'
            ? (blockerSessionResult as { rows: Array<{ id: number | string }> }).rows
            : (blockerSessionResult as [Array<{ id: number | string }>, unknown])[0]
        assert.lengthOf(blockerSession, 1)
        const blockerId = Number(blockerSession[0].id)
        assert.isFinite(blockerId)
        const marker = `receipt_lock_wait_${randomUUID().replaceAll('-', '')}`
        const secondQuery = LifecycleUser.query({ client: trxB })
          .whereIn('id', ids)
          .whereRaw(`1 = 1 /* ${marker} */`)
        let outcome:
          { status: 'resolved'; count: number } | { status: 'rejected'; error: unknown } | undefined
        const write = secondQuery.softDelete().then(
          (count) => (outcome = { status: 'resolved', count }),
          (error: unknown) => (outcome = { status: 'rejected', error })
        )
        b = write
        await waitForReceiptLock(db, {
          client: dbClient,
          connections,
          connection: observer,
          marker,
          blockerId,
          hasSettled: () => outcome !== undefined,
        })
        await connections.wait(trxA.commit())
        const settled = await connections.wait(write)
        if (settled.status === 'rejected') throw settled.error
        assert.equal(settled.count, 0)
      } catch (error) {
        transactionError = error
      }
      await cleanupReceiptLock(transactionError, [
        async () => {
          if (!trxA.isCompleted) await connections.wait(trxA.rollback())
        },
        async () => {
          if (!trxB.isCompleted) await connections.wait(trxB.rollback())
        },
        async () => {
          if (b) await connections.wait(b)
        },
      ])
    } catch (error) {
      primaryError = error
    }
    await connections.close(primaryError)
    const persisted = await db.from('users').whereIn('id', ids)
    assert.lengthOf(persisted, 2)
    assert.isTrue(persisted.every((row) => row.deleted_at !== null))
    assert.isTrue(
      persisted.every((row) => String(row.deleted_at) === String(receipt!.deletedAt!.toJSDate()))
    )
  })
    .skip(dbClient === 'sqlite', 'knex opens one SQLite connection')
    .timeout(20_000)

  test('closing receipt transports aborts a blocked writer and releases the blocker lock', async ({
    assert,
  }) => {
    if (dbClient === 'sqlite') throw new Error('server database required')
    const db = await createDatabase()
    await createTables(db)
    const row = await LifecycleUser.create({ username: 'transport-disposal' })
    const owner = new ReceiptLockConnections(dbClient, 1_000)
    let primaryError: unknown
    let blocked: Promise<unknown> | undefined
    let blockerId = 0
    let competitorId = 0
    const sessionId = async (connection: Awaited<ReturnType<typeof openReceiptConnection>>) => {
      const result = await owner.wait(
        db
          .connection()
          .knexRawQuery(
            dbClient === 'pg' ? 'SELECT pg_backend_pid() AS id' : 'SELECT CONNECTION_ID() AS id'
          )
          .connection(connection)
      )
      return Number(dbClient === 'pg' ? result.rows[0].id : result[0][0].id)
    }
    try {
      const blocker = await openReceiptConnection(db, owner)
      const competitor = await openReceiptConnection(db, owner)
      const observer = await openReceiptConnection(db, owner)
      const trxB = await owner.wait(openReceiptTransaction(db, competitor))
      blockerId = await sessionId(blocker)
      competitorId = await sessionId(competitor)
      const trx = await owner.wait(openReceiptTransaction(db, blocker))
      await owner.wait(
        LifecycleUser.query({ client: trx }).where('id', row.id).softDelete({ receipt: true })
      )
      const marker = `receipt_lock_wait_${randomUUID().replaceAll('-', '')}`
      const query = LifecycleUser.query({ client: trxB })
        .where('id', row.id)
        .whereRaw(`1 = 1 /* ${marker} */`)
      let settled = false
      blocked = query.softDelete().then(
        () => {
          settled = true
        },
        (error: unknown) => {
          settled = true
          return error
        }
      )
      await waitForReceiptLock(db, {
        client: dbClient,
        connections: owner,
        connection: observer,
        marker,
        blockerId,
        hasSettled: () => settled,
      })
      // Expire while the actual driver still has a pending write and an open blocker transaction.
      await assert.rejects(() => owner.wait(new Promise<never>(() => {})), owner.error.message)
    } catch (error) {
      primaryError = error
    }
    await owner.close(primaryError)
    if (blocked) assert.instanceOf(await blocked, Error)
    const persisted = await db.from('users').where('id', row.id).firstOrFail()
    assert.isNull(persisted.deleted_at)
    // Taking a write lock proves server rollback completed, rather than only local rejection.
    await db.from('users').where('id', row.id).update({ username: 'lock-released' })
    // A server session can release its locks before it leaves the session view, so poll briefly.
    const deadline = Date.now() + 2000
    let sessions: unknown[] = []
    while (true) {
      const result = await db
        .rawQuery(
          dbClient === 'pg'
            ? 'SELECT pid AS id FROM pg_stat_activity WHERE pid IN (?, ?)'
            : 'SELECT PROCESSLIST_ID AS id FROM performance_schema.threads WHERE PROCESSLIST_ID IN (?, ?)',
          [blockerId, competitorId]
        )
        .exec()
      sessions = dbClient === 'pg' ? result.rows : result[0]
      if (sessions.length === 0 || Date.now() >= deadline) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.lengthOf(sessions, 0)
  })
    .skip(dbClient === 'sqlite', 'requires server transports')
    .timeout(20_000)

  test('receipt lock cleanup preserves the primary error and runs every cleanup', async ({
    assert,
  }) => {
    const primaryError = new Error('lock observation failed')
    const rollbackError = new Error('rollback failed')
    const completed: string[] = []

    let caught: unknown
    try {
      await cleanupReceiptLock(primaryError, [
        async () => {
          completed.push('rollback')
          throw rollbackError
        },
        async () => {
          completed.push('competitor')
        },
      ])
    } catch (error) {
      caught = error
    }
    assert.instanceOf(caught, AggregateError)
    assert.deepEqual((caught as AggregateError).errors, [primaryError, rollbackError])
    assert.equal((caught as AggregateError).cause, primaryError)
    assert.deepEqual(completed, ['rollback', 'competitor'])
  })
})
