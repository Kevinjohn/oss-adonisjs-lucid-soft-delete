/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import type { DateTime } from 'luxon'
import type { NormalizeConstructor } from '@adonisjs/core/types/helpers'
import type { LucidModel, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { BaseModel } from '@adonisjs/lucid/orm'
import type { SOFT_DELETES } from './guard.ts'

export type {} from './types/querybuilder.ts'

/**
 * Raw driver value of the model's primary key. A bigint from the driver is converted with String().
 * Supported keys are numeric, string and binary; boolean primary keys are not supported.
 */
export type PrimaryKeyValue = number | string | Uint8Array

export interface BulkReceiptOptions {
  /** When true, the method returns the changed primary keys rather than just the count. Requires a caller-owned transaction. */
  receipt?: boolean
}

/** The mutation observed inside the caller's transaction; not durable until it commits. */
export interface BulkReceipt {
  /** Rows the write changed. Equals ids.length. */
  count: number
  /** Primary-key values of the changed rows. Set semantics: no defined order, no duplicates. */
  ids: PrimaryKeyValue[]
}

export type RestoreReceipt = BulkReceipt
export type ForceDeleteReceipt = BulkReceipt

export interface SoftDeleteReceipt extends BulkReceipt {
  /**
   * The instant the written literal denotes in luxon's default zone (`Settings.defaultZone`,
   * the process zone unless the application changes it), truncated to the dialect's date-time
   * format precision (milliseconds on PostgreSQL, seconds elsewhere). null when count is 0.
   */
  deletedAt: DateTime | null
}

export type SoftDeletesModel = LucidModel & {
  readonly [SOFT_DELETES]: true
}

/**
 * Instance lifecycle methods and state provided by `withSoftDeletes`.
 *
 * Instance methods act on the loaded state. They save by primary key with Lucid's
 * last-writer-wins `save()` and do not re-check the row: a `restore()` after another process
 * purged the row resolves and runs its save hooks. When the caller needs confirmation, lock the
 * row inside a transaction and act on that instance, or use builder `restore({ receipt: true })`.
 *
 * Lucid's `lockForUpdate()` keeps the default filter, so it rejects a trashed instance with
 * Lucid's `E_MODEL_DELETED` without calling its callback. Lock a trashed row with
 * `withTrashed()` inside a transaction, as in the example, and restore that instance.
 *
 * @example
 * ```ts
 * await User.transaction(async (trx) => {
 *   const locked = await User.query({ client: trx })
 *     .withTrashed()
 *     .where('id', 42)
 *     .forUpdate()
 *     .firstOrFail()
 *   await locked.restore()
 * })
 * ```
 */
export interface SoftDeletesInstance {
  /** Deletion time; null is active, while undefined can mean an omitted projection. */
  deletedAt?: DateTime | null
  /** True when the loaded deletion time is non-null. Does not query the database. */
  readonly trashed: boolean
  /** True while running a force-delete operation on this instance in the current async context. */
  readonly $forceDelete: boolean
  /**
   * Clears the deletion timestamp of a persisted instance through the normal save hooks.
   * A trashed row whose `deletedAt` was set to null in memory is saved. Acts on the loaded
   * state and does not re-check the row; see `SoftDeletesInstance`.
   *
   * @example
   * ```ts
   * await user.restore()
   * ```
   */
  restore(): Promise<this>
  /**
   * Clears the deletion timestamp of a persisted instance without running model hooks.
   * A trashed row whose `deletedAt` was set to null in memory is saved. Acts on the loaded
   * state and does not re-check the row; see `SoftDeletesInstance`.
   *
   * @example
   * ```ts
   * await user.restoreQuietly()
   * ```
   */
  restoreQuietly(): Promise<this>
  /**
   * Physically deletes the instance.
   * Rejects with `E_NESTED_FORCE_DELETE`, before any write, when a hook of the same instance's
   * soft delete calls it before that delete is written (`beforeDelete`, `beforeUpdate` or
   * `beforeSave`). Call `forceDelete()` instead of `delete()`, or force-delete from `afterDelete`.
   *
   * @example
   * ```ts
   * await user.forceDelete()
   * ```
   */
  forceDelete(): Promise<void>
  /**
   * Physically deletes the instance without running model hooks.
   * Rejects with `E_NESTED_FORCE_DELETE` in the same cases as `forceDelete()`.
   *
   * @example
   * ```ts
   * await user.forceDeleteQuietly()
   * ```
   */
  forceDeleteQuietly(): Promise<void>
}

/**
 * Static members `withSoftDeletes` adds to the model class. `withTrashed()`, `onlyTrashed()` and
 * `disableIgnore()` select a read mode; `ignoreDeleted()` and `ignoreDeletedPaginate()` are the
 * model fetch hooks, not application API.
 * Select the mode on the root query or a relation query; a sub-query callback such as `where`,
 * `whereIn`, `whereExists` or `union` rejects with `E_NESTED_READ_MODE`.
 */
export interface SoftDeletesStatics {
  readonly [SOFT_DELETES]: true
  ignoreDeleted<Model extends LucidModel>(query: ModelQueryBuilderContract<Model>): void
  ignoreDeletedPaginate<Model extends LucidModel>(
    queries: [ModelQueryBuilderContract<Model>, ModelQueryBuilderContract<Model>]
  ): void
  /**
   * Switches an existing query to include active and trashed rows and returns it.
   *
   * @example
   * ```ts
   * const record = await User.disableIgnore(User.query()).where('id', 42).first()
   * ```
   */
  disableIgnore<Model extends LucidModel, Result>(
    this: Model,
    query: ModelQueryBuilderContract<Model, Result>
  ): ModelQueryBuilderContract<Model, Result>
  /**
   * Starts a query that includes active and trashed rows.
   *
   * @example
   * ```ts
   * const record = await User.withTrashed().where('id', 42).first()
   * ```
   */
  withTrashed<Model extends LucidModel>(
    this: Model
  ): ModelQueryBuilderContract<Model, InstanceType<Model>>
  /**
   * Starts a query that includes only trashed rows.
   *
   * @example
   * ```ts
   * const record = await User.onlyTrashed().where('id', 42).first()
   * ```
   */
  onlyTrashed<Model extends LucidModel>(
    this: Model
  ): ModelQueryBuilderContract<Model, InstanceType<Model>>
}

/**
 * The class `withSoftDeletes(superclass)` returns: the superclass statics plus `SoftDeletesStatics`,
 * constructing instances with `SoftDeletesInstance` and the overridden Lucid delete methods.
 */
export type SoftDeletesConstructor<T extends NormalizeConstructor<typeof BaseModel>> = Omit<
  T,
  'constructor'
> &
  SoftDeletesStatics & {
    new (...args: any[]): InstanceType<T> &
      SoftDeletesInstance & {
        /**
         * Marks a persisted instance as deleted through the normal model hooks.
         * A hook that force-deletes the same instance before the soft-delete write rejects
         * this call with `E_NESTED_FORCE_DELETE` and nothing is written. Acts on the loaded
         * state and does not re-check the row; see `SoftDeletesInstance`.
         *
         * @example
         * ```ts
         * await user.delete()
         * ```
         */
        delete(): Promise<void>
        /**
         * Marks a persisted instance as deleted without running model hooks. Acts on the loaded
         * state and does not re-check the row; see `SoftDeletesInstance`.
         *
         * @example
         * ```ts
         * await user.deleteQuietly()
         * ```
         */
        deleteQuietly(): Promise<void>
      }
  }
