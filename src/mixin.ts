import type { DateTime } from 'luxon'
import type { NormalizeConstructor } from '@adonisjs/core/types/helpers'
import type { LucidModel, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import {
  column,
  beforeFind,
  beforeFetch,
  beforePaginate,
  ModelQueryBuilder,
} from '@adonisjs/lucid/orm'
import type { BaseModel } from '@adonisjs/lucid/orm'
import { inheritSoftDeletesMode, setSoftDeletesMode } from './mode.ts'
import { applyScope } from './scope.ts'
import {
  deleteModel,
  forceDeleteModel,
  hasDeletionTime,
  isForceDeleting,
  restoreModel,
  saveSoftDelete,
} from './instance_lifecycle.ts'
import { PROTOCOL, PROTOCOL_VERSION, SOFT_DELETES } from './guard.ts'
import { extendModelQueryBuilder } from './bindings/model_query_builder.ts'
import type { SoftDeletesConstructor } from './types.ts'

/**
 * Composes a Lucid model with the soft-delete lifecycle and read filter.
 * Model fetch hooks exclude deleted rows by default. Composing a model also registers the
 * builder macros and prototype wrappers on Lucid's `ModelQueryBuilder`, so relation sub-queries
 * and clones keep the filter when the provider is not registered. The provider stays the
 * documented install path and registers the same extensions at boot; registration runs once.
 * Applications own authorisation and transactions.
 * Install one copy of the package per Lucid instance. This version's provider and
 * `extendModelQueryBuilder` reject a model from another version with `E_PACKAGE_VERSION_MISMATCH`;
 * a provider from 0.8.0 or earlier has no check and cannot detect a newer model.
 *
 * The mixin adds the `deletedAt` date-time column. A `deletedAt` date-time column declared
 * on the composed class is kept with all its options. Any other inherited `deletedAt` column
 * becomes a date-time column that keeps its `columnName` and `serializeAs`.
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
  extendModelQueryBuilder(ModelQueryBuilder)

  class ModelWithSoftDeletes extends superclass {
    declare static $hooks: LucidModel['$hooks']
    static [SOFT_DELETES] = true as const
    static [PROTOCOL] = PROTOCOL_VERSION

    @beforeFind()
    @beforeFetch()
    static ignoreDeleted<Model extends typeof ModelWithSoftDeletes>(
      query: ModelQueryBuilderContract<Model, InstanceType<Model>>
    ): void {
      applyScope(query)
    }

    @beforePaginate()
    static ignoreDeletedPaginate<Model extends typeof ModelWithSoftDeletes>([countQuery, query]: [
      ModelQueryBuilderContract<Model, InstanceType<Model>>,
      ModelQueryBuilderContract<Model, InstanceType<Model>>,
    ]): void {
      inheritSoftDeletesMode(countQuery, query)
      this.ignoreDeleted(countQuery)
    }

    static disableIgnore<Model extends typeof ModelWithSoftDeletes, Result = InstanceType<Model>>(
      this: Model,
      query: ModelQueryBuilderContract<Model, Result>
    ): ModelQueryBuilderContract<Model, Result> {
      return setSoftDeletesMode(query, 'with')
    }

    /**
     * Fetch all models without filter by deleted_at
     */
    static withTrashed<Model extends typeof ModelWithSoftDeletes>(
      this: Model
    ): ModelQueryBuilderContract<Model, InstanceType<Model>> {
      const query = this.query() as ModelQueryBuilderContract<Model, InstanceType<Model>>
      return this.disableIgnore(query)
    }

    /**
     * Fetch models only with deleted_at
     */
    static onlyTrashed<Model extends typeof ModelWithSoftDeletes>(
      this: Model
    ): ModelQueryBuilderContract<Model, InstanceType<Model>> {
      const query = this.query() as ModelQueryBuilderContract<Model, InstanceType<Model>>

      return setSoftDeletesMode(query, 'only')
    }

    get $forceDelete(): boolean {
      return isForceDeleting(this)
    }

    /**
     * Soft deleted property. Its column is applied after the class body.
     */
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
      if (action === 'delete' && !isForceDeleting(this)) {
        const softDelete = () => saveSoftDelete(this)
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
      return deleteModel(this, 'delete', () => super.delete())
    }

    async deleteQuietly(): Promise<void> {
      return deleteModel(this, 'deleteQuietly', () => super.deleteQuietly())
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
      return forceDeleteModel(this, () => this.delete())
    }

    /**
     * Force delete model without running model hooks
     */
    async forceDeleteQuietly(): Promise<void> {
      return forceDeleteModel(this, () => this.deleteQuietly())
    }
  }

  const inherited = ModelWithSoftDeletes.$getColumn('deletedAt')
  if (inherited?.meta?.type !== 'datetime') {
    const options = inherited && {
      columnName: inherited.columnName,
      serializeAs: inherited.serializeAs,
    }
    column.dateTime(options)(ModelWithSoftDeletes.prototype, 'deletedAt')
  }
  return ModelWithSoftDeletes as unknown as SoftDeletesConstructor<T>
}
