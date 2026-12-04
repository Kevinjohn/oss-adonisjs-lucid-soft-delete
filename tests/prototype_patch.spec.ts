/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { InvalidArgumentsException } from '@adonisjs/core/exceptions'
import { ModelQueryBuilder } from '@adonisjs/lucid/orm'
import { test } from '@japa/runner'
import { extendModelQueryBuilder } from '../src/bindings/model_query_builder.ts'
import { getSoftDeletesMode, setSoftDeletesMode } from '../src/mode.ts'
import { applyScope } from '../src/scope.ts'
import { createDatabase, createTables } from './helpers.ts'
import { RelationUser } from './helpers/models.ts'

test.group('Query builder patch', () => {
  class Builder {
    static macro(name: string, value: unknown) {
      Object.assign(this.prototype, { [name]: value })
    }

    applyQueryFlags() {}
    applyWhere() {}
  }

  test('a subclass reuses its inherited wrappers and macros', ({ assert }) => {
    class ParentBuilder extends Builder {}
    class ChildBuilder extends ParentBuilder {}
    extendModelQueryBuilder(ParentBuilder)

    extendModelQueryBuilder(ChildBuilder)

    assert.strictEqual(
      ChildBuilder.prototype.applyQueryFlags,
      ParentBuilder.prototype.applyQueryFlags
    )
    assert.strictEqual(ChildBuilder.prototype.applyWhere, ParentBuilder.prototype.applyWhere)
    assert.deepEqual(Reflect.ownKeys(ChildBuilder.prototype), ['constructor'])
  })

  test('a second package copy keeps the first copy wrappers and macros', async ({ assert }) => {
    class IsolatedBuilder extends Builder {}
    extendModelQueryBuilder(IsolatedBuilder)
    const prototype = IsolatedBuilder.prototype as unknown as Record<PropertyKey, unknown>
    const first = new Map(Reflect.ownKeys(prototype).map((key) => [key, prototype[key as string]]))
    const copy = new URL('../src/bindings/model_query_builder.ts?copy=1', import.meta.url).href
    const second = (await import(copy)) as {
      extendModelQueryBuilder: typeof extendModelQueryBuilder
    }
    assert.notStrictEqual(second.extendModelQueryBuilder, extendModelQueryBuilder)

    second.extendModelQueryBuilder(IsolatedBuilder)

    assert.deepEqual(Reflect.ownKeys(prototype), [...first.keys()])
    for (const [key, value] of first) {
      assert.strictEqual(prototype[key as string], value, `${String(key)} changed`)
    }
  })

  test('a failure preparing the second wrapper leaves a clean prototype and allows retry', ({
    assert,
  }) => {
    class IsolatedBuilder extends Builder {}
    const setupError = new Error('Cannot read applyWhere')
    let state: 'throws' | 'missing' | 'ready' = 'throws'
    Object.defineProperty(IsolatedBuilder.prototype, 'applyWhere', {
      configurable: true,
      get() {
        if (state === 'throws') throw setupError
        return state === 'ready' ? Builder.prototype.applyWhere : undefined
      },
    })
    const before = Object.getOwnPropertyDescriptors(IsolatedBuilder.prototype)

    assert.throws(() => extendModelQueryBuilder(IsolatedBuilder), setupError.message)
    assert.deepEqual(Object.getOwnPropertyDescriptors(IsolatedBuilder.prototype), before)

    state = 'missing'
    assert.throws(
      () => extendModelQueryBuilder(IsolatedBuilder),
      InvalidArgumentsException,
      'Expected a query builder method: applyWhere'
    )
    assert.deepEqual(Object.getOwnPropertyDescriptors(IsolatedBuilder.prototype), before)

    state = 'ready'
    extendModelQueryBuilder(IsolatedBuilder)
    assert.notStrictEqual(IsolatedBuilder.prototype.applyWhere, Builder.prototype.applyWhere)
    assert.property(IsolatedBuilder.prototype, 'forceDelete')
  })

  test('a macro that throws after registering restores the original descriptors and allows retry', ({
    assert,
  }) => {
    const setupError = new Error('Cannot install softDelete')
    let fail = true
    class IsolatedBuilder extends Builder {
      static override macro(name: string, value: unknown) {
        super.macro(name, value)
        if (name === 'softDelete' && fail) throw setupError
      }

      restore() {
        return 'original restore'
      }
    }

    const before = Object.getOwnPropertyDescriptors(IsolatedBuilder.prototype)
    assert.throws(() => extendModelQueryBuilder(IsolatedBuilder), setupError.message)
    assert.deepEqual(Object.getOwnPropertyDescriptors(IsolatedBuilder.prototype), before)

    fail = false
    extendModelQueryBuilder(IsolatedBuilder)
    assert.notStrictEqual(IsolatedBuilder.prototype.restore, before.restore.value)
    assert.property(IsolatedBuilder.prototype, 'forceDelete')
  })

  test('a failure defining the second wrapper rolls back the first wrapper', ({ assert }) => {
    class IsolatedBuilder extends Builder {
      override applyWhere() {}
    }

    const setupError = new Error('Cannot define applyWhere')
    let fail = true
    const target = IsolatedBuilder.prototype
    const builder = {
      prototype: new Proxy(target, {
        defineProperty(prototype, name, descriptor) {
          if (fail && name === 'applyWhere') throw setupError
          return Reflect.defineProperty(prototype, name, descriptor)
        },
      }),
      macro: Builder.macro,
    }
    const before = Object.getOwnPropertyDescriptors(target)

    assert.throws(() => extendModelQueryBuilder(builder), setupError.message)
    assert.deepEqual(Object.getOwnPropertyDescriptors(target), before)

    fail = false
    extendModelQueryBuilder(builder)
    assert.notStrictEqual(target.applyWhere, before.applyWhere.value)
    assert.property(target, 'forceDelete')
  })

  test('subclass overrides retain their behavior and preserve mode, aliases and read scope', async ({
    assert,
  }) => {
    class CustomBuilder extends ModelQueryBuilder {
      flagsApplied = 0
      aliasWrites = 0
      whereApplied = 0

      protected override applyQueryFlags(clone: ModelQueryBuilder) {
        this.flagsApplied++
        let currentAlias: string | undefined
        Object.defineProperty(clone, 'tableAlias', {
          get: () => currentAlias,
          set: (alias: string | undefined) => {
            currentAlias = alias
            this.aliasWrites++
          },
        })
        super.applyQueryFlags(clone)
      }

      protected override applyWhere() {
        this.whereApplied++
        this.orWhere('username', 'matt-murdock')
        super.applyWhere()
      }
    }

    extendModelQueryBuilder(ModelQueryBuilder)
    extendModelQueryBuilder(CustomBuilder)
    const db = await createDatabase()
    await createTables(db)
    for (const username of ['karen-page', 'matt-murdock', 'foggy-nelson']) {
      const user = await RelationUser.create({ username, email: `${username}@example.test` })
      if (username !== 'matt-murdock') await user.delete()
    }
    const source = RelationUser.query()
    const query = new CustomBuilder(source.knexQuery, RelationUser, source.client)
    setSoftDeletesMode(query, 'only')
    query.where('username', 'karen-page')
    query.from('users as aliases')
    Object.assign(query, { tableAlias: 'aliases' })

    const clone = query.clone()
    assert.equal(query.flagsApplied, 1)
    assert.equal(query.aliasWrites, 1)
    assert.equal(getSoftDeletesMode(clone), 'only')
    assert.propertyVal(clone, 'tableAlias', 'aliases')

    applyScope(query)
    const rows = await query.exec()
    assert.deepEqual(
      rows.map((user) => user.$attributes.username),
      ['karen-page']
    )
    assert.equal(query.whereApplied, 1)
  })
})
