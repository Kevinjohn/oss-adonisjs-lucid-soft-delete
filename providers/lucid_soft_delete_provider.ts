import type {
  BulkReceiptOptions,
  ForceDeleteReceipt,
  RestoreReceipt,
  SoftDeleteReceipt,
  SoftDeletesModel,
} from '../src/types.ts'
import type { ApplicationService } from '@adonisjs/core/types'
import { extendModelQueryBuilder } from '../src/bindings/model_query_builder.ts'

export default class LucidSoftDeleteProvider {
  constructor(protected app: ApplicationService) {}

  async boot() {
    const { ModelQueryBuilder } = await this.app.import('@adonisjs/lucid/orm')
    extendModelQueryBuilder(ModelQueryBuilder)
  }
}

declare module '@adonisjs/lucid/types/model' {
  export interface ModelQueryBuilderContract<
    Model extends LucidModel,
    Result = InstanceType<Model>,
  > {
    /**
     * Includes active and trashed rows in this query.
     * Select the mode on the root query or a relation query; a sub-query callback such as `where`,
     * `whereIn`, `whereExists` or `union` rejects with `E_NESTED_READ_MODE`.
     *
     * @example
     * ```ts
     * const users = await query.withTrashed().exec()
     * ```
     */
    withTrashed(this: { model: SoftDeletesModel }): this
    /**
     * Includes only trashed rows in this query.
     * Select the mode on the root query or a relation query; a sub-query callback such as `where`,
     * `whereIn`, `whereExists` or `union` rejects with `E_NESTED_READ_MODE`.
     *
     * @example
     * ```ts
     * const users = await query.onlyTrashed().exec()
     * ```
     */
    onlyTrashed(this: { model: SoftDeletesModel }): this
    /**
     * Restores matching trashed rows without model hooks.
     * Count mode rejects joins, `groupBy`, `having` and unions with
     * `E_LIFECYCLE_WRITE_UNSUPPORTED`.
     *
     * @example
     * ```ts
     * const count = await query.where('id', 42).restore()
     * ```
     */
    restore(this: { model: SoftDeletesModel }, options?: { receipt?: false }): Promise<number>
    restore(this: { model: SoftDeletesModel }, options: { receipt: true }): Promise<RestoreReceipt>
    restore(
      this: { model: SoftDeletesModel },
      options: BulkReceiptOptions
    ): Promise<number | RestoreReceipt>
    /**
     * Marks matching active rows as deleted without model hooks.
     * Count mode rejects joins, `groupBy`, `having` and unions with
     * `E_LIFECYCLE_WRITE_UNSUPPORTED`.
     *
     * @example
     * ```ts
     * const count = await query.where('id', 42).softDelete()
     * ```
     */
    softDelete(this: { model: SoftDeletesModel }, options?: { receipt?: false }): Promise<number>
    softDelete(
      this: { model: SoftDeletesModel },
      options: { receipt: true }
    ): Promise<SoftDeleteReceipt>
    softDelete(
      this: { model: SoftDeletesModel },
      options: BulkReceiptOptions
    ): Promise<number | SoftDeleteReceipt>
    /**
     * Physically deletes matching rows without model hooks.
     * Count mode rejects joins, `groupBy`, `having` and unions with
     * `E_LIFECYCLE_WRITE_UNSUPPORTED`.
     *
     * @example
     * ```ts
     * const count = await query.onlyTrashed().where('id', 42).forceDelete()
     * ```
     */
    forceDelete(this: { model: SoftDeletesModel }, options?: { receipt?: false }): Promise<number>
    forceDelete(
      this: { model: SoftDeletesModel },
      options: { receipt: true }
    ): Promise<ForceDeleteReceipt>
    forceDelete(
      this: { model: SoftDeletesModel },
      options: BulkReceiptOptions
    ): Promise<number | ForceDeleteReceipt>
  }
}

declare module '@adonisjs/lucid/orm' {
  export interface ModelQueryBuilder {
    /**
     * Includes active and trashed rows in this query.
     * Select the mode on the root query or a relation query; a sub-query callback such as `where`,
     * `whereIn`, `whereExists` or `union` rejects with `E_NESTED_READ_MODE`.
     *
     * @example
     * ```ts
     * const users = await query.withTrashed().exec()
     * ```
     */
    withTrashed(this: this & { model: SoftDeletesModel }): this
    /**
     * Includes only trashed rows in this query.
     * Select the mode on the root query or a relation query; a sub-query callback such as `where`,
     * `whereIn`, `whereExists` or `union` rejects with `E_NESTED_READ_MODE`.
     *
     * @example
     * ```ts
     * const users = await query.onlyTrashed().exec()
     * ```
     */
    onlyTrashed(this: this & { model: SoftDeletesModel }): this
    /**
     * Restores matching trashed rows without model hooks.
     * Count mode rejects joins, `groupBy`, `having` and unions with
     * `E_LIFECYCLE_WRITE_UNSUPPORTED`.
     *
     * @example
     * ```ts
     * const count = await query.where('id', 42).restore()
     * ```
     */
    restore(
      this: this & { model: SoftDeletesModel },
      options?: { receipt?: false }
    ): Promise<number>
    restore(
      this: this & { model: SoftDeletesModel },
      options: { receipt: true }
    ): Promise<RestoreReceipt>
    restore(
      this: this & { model: SoftDeletesModel },
      options: BulkReceiptOptions
    ): Promise<number | RestoreReceipt>
    /**
     * Marks matching active rows as deleted without model hooks.
     * Count mode rejects joins, `groupBy`, `having` and unions with
     * `E_LIFECYCLE_WRITE_UNSUPPORTED`.
     *
     * @example
     * ```ts
     * const count = await query.where('id', 42).softDelete()
     * ```
     */
    softDelete(
      this: this & { model: SoftDeletesModel },
      options?: { receipt?: false }
    ): Promise<number>
    softDelete(
      this: this & { model: SoftDeletesModel },
      options: { receipt: true }
    ): Promise<SoftDeleteReceipt>
    softDelete(
      this: this & { model: SoftDeletesModel },
      options: BulkReceiptOptions
    ): Promise<number | SoftDeleteReceipt>
    /**
     * Physically deletes matching rows without model hooks.
     * Count mode rejects joins, `groupBy`, `having` and unions with
     * `E_LIFECYCLE_WRITE_UNSUPPORTED`.
     *
     * @example
     * ```ts
     * const count = await query.onlyTrashed().where('id', 42).forceDelete()
     * ```
     */
    forceDelete(
      this: this & { model: SoftDeletesModel },
      options?: { receipt?: false }
    ): Promise<number>
    forceDelete(
      this: this & { model: SoftDeletesModel },
      options: { receipt: true }
    ): Promise<ForceDeleteReceipt>
    forceDelete(
      this: this & { model: SoftDeletesModel },
      options: BulkReceiptOptions
    ): Promise<number | ForceDeleteReceipt>
  }
}
