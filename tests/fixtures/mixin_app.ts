/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import assert from 'node:assert/strict'
import { Application } from '@adonisjs/core/app'
import { Emitter } from '@adonisjs/core/events'
import { LoggerFactory } from '@adonisjs/core/factories/logger'
import { compose } from '@adonisjs/core/helpers'
import { Database } from '@adonisjs/lucid/database'
import { BaseModel, ModelQueryBuilder, beforeFetch, column, hasMany } from '@adonisjs/lucid/orm'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import { withSoftDeletes } from '../../index.ts'

// No provider is registered or booted in this process: composing the models must install the patch.
assert.equal(typeof ModelQueryBuilder.prototype.withTrashed, 'undefined', 'patch before compose')

const app = new Application(new URL('.', import.meta.url), {
  environment: 'test',
  importer: (specifier) => import(specifier),
})
const db = new Database(
  {
    connection: 'sqlite',
    connections: { sqlite: { client: 'better-sqlite3', connection: { filename: ':memory:' } } },
  },
  new LoggerFactory().create(),
  new Emitter(app)
)
BaseModel.useAdapter(db.modelAdapter())

class Member extends compose(BaseModel, withSoftDeletes) {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare teamId: number

  @column()
  declare name: string
}

class Note extends compose(BaseModel, withSoftDeletes) {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare body: string

  // Runs after the mixin's fetch hook, so its OR must be regrouped under the scope.
  @beforeFetch()
  static appendOr(query: ModelQueryBuilderContract<typeof Note>) {
    query.orWhere('body', 'hooked')
  }
}

class Team extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @hasMany(() => Member)
  declare members: HasMany<typeof Member>
}

const checks: Record<string, () => Promise<void>> = {
  'query().withTrashed() exists': async () => {
    assert.equal(typeof Member.query().withTrashed, 'function')
  },
  'plain parent withCount excludes a trashed child': async () => {
    const team = await Team.query().withCount('members').firstOrFail()
    assert.equal(Number(team.$extras.members_count), 1)
  },
  'plain parent whereHas does not match through a trashed child': async () => {
    const teams = await Team.query().whereHas('members', (query) => query.where('name', 'gone'))
    assert.deepEqual(teams, [])
  },
  'onlyTrashed().clone() keeps the mode': async () => {
    const rows = await Member.onlyTrashed().clone()
    assert.deepEqual(
      rows.map((row) => row.name),
      ['gone']
    )
  },
  'a hook-appended orWhere is regrouped under the scope': async () => {
    assert.deepEqual(await Note.query(), [])
  },
}

const failures: string[] = []
try {
  await db.connection().schema.createTable('teams', (table) => table.increments('id'))
  await db.connection().schema.createTable('members', (table) => {
    table.increments('id')
    table.integer('team_id')
    table.string('name')
    table.timestamp('deleted_at').nullable()
  })
  await db.connection().schema.createTable('notes', (table) => {
    table.increments('id')
    table.string('body')
    table.timestamp('deleted_at').nullable()
  })
  await db.table('teams').insert({ id: 1 })
  const trashedAt = '2026-01-01 00:00:00'
  await db.table('members').multiInsert([
    { id: 1, team_id: 1, name: 'kept', deleted_at: null },
    { id: 2, team_id: 1, name: 'gone', deleted_at: trashedAt },
  ])
  await db.table('notes').insert({ id: 1, body: 'hooked', deleted_at: trashedAt })

  for (const [name, check] of Object.entries(checks)) {
    try {
      await check()
    } catch (error) {
      failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
} finally {
  await db.manager.closeAll()
}

if (failures.length > 0) {
  process.stderr.write(`${failures.join('\n')}\n`)
  process.exitCode = 1
}
