import { DateTime } from 'luxon'
import type { NormalizeConstructor } from '@adonisjs/core/types/helpers'
import type { LucidModel, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { column, beforeFind, beforeFetch, beforePaginate } from '@adonisjs/lucid/orm'
import type { BaseModel } from '@adonisjs/lucid/orm'
import { getSoftDeletesMode, setSoftDeletesMode } from './mode.ts'
import { applyScope } from './scope.ts'
import {
  deleteModel,
  hasDeletionTime,
  isForceDeleting,
  persistDeletedAt,
  restoreModel,
} from './instance_lifecycle.ts'
import { SOFT_DELETES } from './guard.ts'
import type { SoftDeletesConstructor } from './types.ts'

type ScopedModelQueryBuilder<
  Model extends LucidModel,
  Result = InstanceType<Model>,
> = ModelQueryBuilderContract<Model, Result> & { softDeletesMode?: 'default' | 'with' | 'only' }

/**
 * Composes a Lucid model with the soft-delete lifecycle and read filter.
 * Model fetch hooks exclude deleted rows by default. Register the provider for the
 * builder macros and prototype wrappers. Applications own authorisation and transactions.
 *
 * @example
 * ```ts
 * import { withSoftDeletes } from '@kevinjohn/adonisjs-lucid-soft-delete'
 * import { compose } from '@adonisjs/core/helpers'
 * import { UserSchema } from '#database/schema'
 *
 * export default class User extends compose(UserSchema, withSoftDeletes) {}
 * ```
 */
export function withSoftDeletes<T extends NormalizeConstructor<typeof BaseModel>>(
  superclass: T
): SoftDeletesConstructor<T> {
  class ModelWithSoftDeletes extends superclass {
    declare static $hooks: LucidModel['$hooks']
    static [SOFT_DELETES] = true as const

    @beforeFind()
    @beforeFetch()
    static ignoreDeleted<Model extends typeof ModelWithSoftDeletes>(
      query: ScopedModelQueryBuilder<Model, InstanceType<Model>>
    ): void {
      applyScope(query)
    }

    @beforePaginate()
    static ignoreDeletedPaginate<Model extends typeof ModelWithSoftDeletes>([countQuery, query]: [
      ScopedModelQueryBuilder<Model, InstanceType<Model>>,
      ScopedModelQueryBuilder<Model, InstanceType<Model>>,
    ]): void {
      setSoftDeletesMode(countQuery, getSoftDeletesMode(query))
      this.ignoreDeleted(countQuery)
    }

    static disableIgnore<Model extends typeof ModelWithSoftDeletes, Result = InstanceType<Model>>(
      this: Model,
      query: ScopedModelQueryBuilder<Model, Result>
    ): ScopedModelQueryBuilder<Model, Result> {
      return setSoftDeletesMode(query, 'with')
    }

    /**
     * Fetch all models without filter by deleted_at
     */
    static withTrashed<Model extends typeof ModelWithSoftDeletes>(
      this: Model
    ): ScopedModelQueryBuilder<Model, InstanceType<Model>> {
      const query = this.query() as ScopedModelQueryBuilder<Model, InstanceType<Model>>
      return this.disableIgnore(query)
    }

    /**
     * Fetch models only with deleted_at
     */
    static onlyTrashed<Model extends typeof ModelWithSoftDeletes>(
      this: Model
    ): ScopedModelQueryBuilder<Model, InstanceType<Model>> {
      const query = this.query() as ScopedModelQueryBuilder<Model, InstanceType<Model>>

      return setSoftDeletesMode(query, 'only')
    }

    get $forceDelete(): boolean {
      return isForceDeleting(this)
    }

    /**
     * Soft deleted property
     */
    @column.dateTime()
    declare deletedAt?: DateTime | null

    /**
     * Computed trashed property
     */
    get trashed(): boolean {
      return hasDeletionTime(this)
    }

    /**
     * Override default $getQueryFor method
     */
    $getQueryFor(
      action: 'insert' | 'update' | 'delete' | 'refresh',
      client: QueryClientContract
    ): any {
      /**
       * Soft Delete
       */
      const softDelete = (): Promise<void> =>
        persistDeletedAt(this, { deletedAt: DateTime.local() })

      if (action === 'delete' && !isForceDeleting(this)) {
        return { del: softDelete, delete: softDelete }
      }
      if (action === 'insert') return super.$getQueryFor(action, client)
      const query = super.$getQueryFor(action, client)
      return action === 'refresh' ? setSoftDeletesMode(query, 'with') : query
    }

    /**
     * Override default delete method
     */
    async delete(): Promise<void> {
      return deleteModel(this, { kind: 'soft' }, false, () => super.delete())
    }

    async deleteQuietly(): Promise<void> {
      return deleteModel(this, { kind: 'soft' }, true, () => super.deleteQuietly())
    }

    /**
     * Restore model
     */
    async restore(): Promise<this> {
      return restoreModel(this, false)
    }

    /**
     * Restore model without running model hooks
     */
    async restoreQuietly(): Promise<this> {
      return restoreModel(this, true)
    }

    /**
     * Force delete model
     */
    async forceDelete(): Promise<void> {
      return deleteModel(this, { kind: 'force' }, false, () => super.delete())
    }

    /**
     * Force delete model without running model hooks
     */
    async forceDeleteQuietly(): Promise<void> {
      return deleteModel(this, { kind: 'force' }, true, () => super.deleteQuietly())
    }
  }
  return ModelWithSoftDeletes as unknown as SoftDeletesConstructor<T>
}
