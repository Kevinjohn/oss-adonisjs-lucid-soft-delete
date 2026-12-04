/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { Application } from '@adonisjs/core/app'
import { Emitter } from '@adonisjs/core/events'
import { LoggerFactory } from '@adonisjs/core/factories/logger'
import { compose } from '@adonisjs/core/helpers'
import { Database } from '@adonisjs/lucid/database'
import { BaseModel, ModelQueryBuilder, column } from '@adonisjs/lucid/orm'
import { withSoftDeletes } from '../../index.ts'

const app = new Application(new URL('.', import.meta.url), {
  environment: 'test',
  importer: (specifier) => import(specifier),
}).rcContents({
  providers: [() => import('../../providers/lucid_soft_delete_provider.ts')],
})
const describe = (target: object, key: PropertyKey) => Object.getOwnPropertyDescriptor(target, key)
const macros = ['withTrashed', 'onlyTrashed', 'softDelete', 'restore', 'forceDelete'] as const

for (const macro of macros) {
  assert.equal(typeof ModelQueryBuilder.prototype[macro], 'undefined', `${macro} before app boot`)
}

const db = new Database(
  {
    connection: 'sqlite',
    connections: { sqlite: { client: 'better-sqlite3', connection: { filename: ':memory:' } } },
  },
  new LoggerFactory().create(),
  new Emitter(app)
)
BaseModel.useAdapter(db.modelAdapter())

try {
  await app.init()
  await app.boot()

  for (const macro of macros) {
    assert.equal(typeof ModelQueryBuilder.prototype[macro], 'function', `${macro} after app boot`)
  }

  // Composing a model after boot registers again; the second registration changes nothing.
  const prototype = ModelQueryBuilder.prototype as unknown as Record<PropertyKey, unknown>
  const booted = new Map(Reflect.ownKeys(prototype).map((key) => [key, describe(prototype, key)]))
  class SoftRecord extends compose(BaseModel, withSoftDeletes) {
    static table = 'records'

    @column({ isPrimary: true })
    declare id: number
  }
  assert.deepEqual(Reflect.ownKeys(prototype), [...booted.keys()])
  for (const [key, before] of booted) {
    assert.ok(isDeepStrictEqual(describe(prototype, key), before), `${String(key)} changed`)
  }

  await db.connection().schema.createTable('records', (table) => {
    table.increments('id')
    table.timestamp('deleted_at').nullable()
  })
  await db.table('records').insert({ id: 1, deleted_at: null })

  assert.equal(await SoftRecord.query().where('id', 1).softDelete(), 1)
  assert.deepEqual(await SoftRecord.query(), [])
  const included = await SoftRecord.query().withTrashed().firstOrFail()
  const trashed = await SoftRecord.query().onlyTrashed().firstOrFail()
  assert.equal(included.id, 1)
  assert.equal(trashed.id, 1)
  assert.equal(await SoftRecord.query().where('id', 1).restore(), 1)
  const restored = await SoftRecord.query().firstOrFail()
  assert.equal(restored.id, 1)
  assert.equal(await SoftRecord.query().where('id', 1).forceDelete(), 1)
  assert.deepEqual(await SoftRecord.query().withTrashed(), [])
} finally {
  await db.manager.closeAll()
  await app.terminate()
}
