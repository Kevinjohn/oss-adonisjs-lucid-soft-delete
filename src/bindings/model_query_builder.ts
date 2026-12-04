import type { LucidModel, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'

// A standalone binding import also makes the registration visible to TypeScript.
export type {} from '../types/querybuilder.ts'

import {
  requireValidReceiptMode,
  assertReceiptSupported,
  readDeletionTimestamp,
  countAffectedRows,
  executeWithReceipt,
} from '../receipts.ts'
import { E_LIFECYCLE_WRITE_UNSUPPORTED, E_MODEL_SOFT_DELETE } from '../errors.ts'
import { assertSameProtocol, hasSoftDeletes } from '../guard.ts'
import type { BulkReceiptOptions, SoftDeletesModel } from '../types.ts'
import { getSoftDeletesMode, setSoftDeletesMode } from '../mode.ts'
import { installQueryBuilderPatch } from '../prototype_patch.ts'
import { qualifyColumnReference } from '../table_reference.ts'
import { addScopeFilter, groupCallerPredicates, hasRequiredEquality } from '../where_stack.ts'

/**
 * Raises exception when model not with soft delete, or when another package version composed it
 */
function assertSoftDeleteModel(model: LucidModel) {
  if (!hasSoftDeletes(model)) {
    throw new E_MODEL_SOFT_DELETE(model.name)
  }
  assertSameProtocol(model)
}

/**
 * Lucid redirects many-to-many writes to the pivot, and builds has-many-through writes with a
 * `select *` sub-query that no supported database accepts.
 */
function assertLifecycleWriteSupported(query: ModelQueryBuilderContract<LucidModel>) {
  assertSoftDeleteModel(query.model)
  if (!query.model.$getColumn('deletedAt')) throw new E_MODEL_SOFT_DELETE(query.model.name)
  const type = (query as unknown as { relation?: { type?: string } }).relation?.type
  if (type === 'manyToMany' || type === 'hasManyThrough') {
    throw new E_LIFECYCLE_WRITE_UNSUPPORTED(
      'many-to-many or has-many-through builders; query the related model by its IDs instead'
    )
  }
}

/**
 * Count mode compiles an update or delete, which PostgreSQL and SQLite run without the limit or
 * offset and MySQL honours. Reject them so the affected rows never depend on the dialect. A
 * has-many builder's `groupLimit()` becomes a plain limit only inside Lucid's `exec()`, so it is
 * read from `groupConstraints` here. A belongs-to builder rendered with `toSQL()` first
 * keeps Lucid's own `limit(1)`. Only allow the limit for a single-parent belongs-to targeting
 * the related model's own table by primary key.
 */
function assertSupportedRowWindow(query: ModelQueryBuilderContract<LucidModel>) {
  const single = (
    query.knexQuery as unknown as {
      _single: { limit?: unknown; offset?: unknown; table?: unknown; schema?: unknown }
    }
  )._single
  const { appliedConstraints, groupConstraints, parent, relation } = query as unknown as {
    appliedConstraints?: boolean
    groupConstraints?: { limit?: unknown }
    parent?: Record<string, unknown> | unknown[]
    relation?: {
      type: string
      localKey: string
      localKeyColumnName: string
      foreignKey: string
    }
  }
  const singleRow =
    single.limit === 1 &&
    relation?.type === 'belongsTo' &&
    relation.localKey === query.model.primaryKey &&
    !!parent &&
    !Array.isArray(parent) &&
    single.table === query.model.table &&
    single.schema === undefined &&
    // Lucid will not reapply the relation constraint after previewing a builder.
    (!appliedConstraints ||
      hasRequiredEquality(query, relation.localKeyColumnName, parent[relation.foreignKey]))
  if (
    (single.limit !== undefined && single.limit !== null && !singleRow) ||
    (single.offset !== undefined && single.offset !== null) ||
    groupConstraints?.limit !== undefined
  ) {
    throw new E_LIFECYCLE_WRITE_UNSUPPORTED('limit, offset or groupLimit clauses')
  }
  return singleRow
}

const REJECTED_COUNT_GROUPINGS = new Set(['join', 'group', 'having', 'union'])

/**
 * Knex drops joins from an update on PostgreSQL and SQLite, rewrites a PostgreSQL delete join to
 * `USING` with equality operators, and drops group by and union from every update or delete.
 * Reject them in count mode so the affected rows never depend on the dialect. Order by has no
 * row window to change, so it stays allowed.
 */
function assertSupportedCountQuery(query: ModelQueryBuilderContract<LucidModel>) {
  const statements = (query.knexQuery as unknown as { _statements: { grouping: string }[] })
    ._statements
  if (statements.some((statement) => REJECTED_COUNT_GROUPINGS.has(statement.grouping))) {
    throw new E_LIFECYCLE_WRITE_UNSUPPORTED('joins, group by, having or union clauses')
  }
  return assertSupportedRowWindow(query)
}

/**
 * Registers the soft-delete macros and query wrappers on a Lucid model query builder.
 * `withSoftDeletes()` calls this for Lucid's `ModelQueryBuilder` when a model composes the
 * mixin, and the package provider calls it during boot. A second call on the same builder
 * changes nothing. Call it directly for a custom builder class or a standalone Lucid setup.
 *
 * @example
 * ```ts
 * import { extendModelQueryBuilder } from '@kevinjohn/adonisjs-lucid-soft-delete/bindings'
 * import { ModelQueryBuilder } from '@adonisjs/lucid/orm'
 *
 * extendModelQueryBuilder(ModelQueryBuilder)
 * ```
 */
export function extendModelQueryBuilder(builder: any) {
  installQueryBuilderPatch(builder, macros)
}

const macros = {
  async restore(this: ModelQueryBuilderContract<LucidModel>, options?: BulkReceiptOptions) {
    const receipt = requireValidReceiptMode(options)
    assertLifecycleWriteSupported(this)
    if (receipt) assertReceiptSupported(this)
    else assertSupportedCountQuery(this)
    const column = this.model.$getColumn('deletedAt')!.columnName
    const target = receipt ? this.clone() : this
    addScopeFilter(target, 'whereNotNull', qualifyColumnReference(target, { column }))
    const write = (query: ModelQueryBuilderContract<LucidModel>) => query.update({ [column]: null })
    if (!receipt) return countAffectedRows(await write(target))
    return executeWithReceipt(target, write)
  },

  async softDelete(this: ModelQueryBuilderContract<LucidModel>, options?: BulkReceiptOptions) {
    const receipt = requireValidReceiptMode(options)
    assertLifecycleWriteSupported(this)
    if (receipt) assertReceiptSupported(this)
    else assertSupportedCountQuery(this)
    const column = this.model.$getColumn('deletedAt')!.columnName
    if (getSoftDeletesMode(this) === 'only')
      return receipt ? { count: 0, ids: [], deletedAt: null } : 0
    const target = receipt ? this.clone() : this
    addScopeFilter(target, 'whereNull', qualifyColumnReference(target, { column }))
    const deletedAt = readDeletionTimestamp(this)
    const values = { [column]: deletedAt.toFormat(this.client.dialect.dateTimeFormat) }
    const write = (query: ModelQueryBuilderContract<LucidModel>) => query.update(values)
    if (!receipt) return countAffectedRows(await write(target))
    const { count: affectedRowCount, ids } = await executeWithReceipt(target, write)
    return { count: affectedRowCount, ids, deletedAt: affectedRowCount === 0 ? null : deletedAt }
  },

  async forceDelete(this: ModelQueryBuilderContract<LucidModel>, options?: BulkReceiptOptions) {
    const receipt = requireValidReceiptMode(options)
    assertLifecycleWriteSupported(this)
    if (receipt) assertReceiptSupported(this)
    const clearRelationLimit = !receipt && assertSupportedCountQuery(this)
    const column = this.model.$getColumn('deletedAt')!.columnName
    const target = receipt || clearRelationLimit ? this.clone() : this
    if (clearRelationLimit) target.clearLimit()
    if (getSoftDeletesMode(target) === 'only') {
      addScopeFilter(target, 'whereNotNull', qualifyColumnReference(target, { column }))
    } else {
      groupCallerPredicates(target)
    }
    const write = (query: ModelQueryBuilderContract<LucidModel>) => query.delete()
    if (!receipt) return countAffectedRows(await write(target))
    return executeWithReceipt(target, write)
  },

  withTrashed(this: ModelQueryBuilderContract<SoftDeletesModel>) {
    assertSoftDeleteModel(this.model)
    return setSoftDeletesMode(this, 'with')
  },

  onlyTrashed(this: ModelQueryBuilderContract<SoftDeletesModel>) {
    assertSoftDeleteModel(this.model)

    return setSoftDeletesMode(this, 'only')
  },
}
