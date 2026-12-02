/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { DateTime } from 'luxon'
import { InvalidArgumentsException } from '@adonisjs/core/exceptions'
import type { LucidModel, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import {
  E_BULK_RECEIPT_DIVERGED,
  E_BULK_RECEIPT_REQUIRES_TRANSACTION,
  E_BULK_RECEIPT_UNSUPPORTED,
} from './errors.ts'
import { parseTableAlias, qualifyColumnReference } from './table_reference.ts'
import type { BulkReceipt, PrimaryKeyValue } from './types.ts'

type Query = ModelQueryBuilderContract<LucidModel>
type KnexLike = {
  _method?: string
  _statements: { grouping: string; type?: string }[]
  _single: { table?: unknown; limit?: unknown; offset?: unknown }
  client?: { transacting?: boolean }
}
type ReceiptStatement =
  | { kind: 'returning'; target: Query }
  | { kind: 'preselect'; selector: Query; reference: ReturnType<typeof qualifyColumnReference> }

const SUPPORTED_DIALECTS = new Set(['postgres', 'mysql', 'sqlite3', 'better-sqlite3'])
const REJECTED_GROUPINGS = new Set(['join', 'group', 'having', 'order', 'union'])
const RECEIPT_WRITE_CHUNK_SIZE = 500

/** Returns true for receipt mode. Throws InvalidArgumentsException for malformed options. */
export function requireValidReceiptMode(options: unknown): boolean {
  if (options === undefined) return false
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new InvalidArgumentsException('Bulk lifecycle options must be an object')
  }
  for (const key of Object.keys(options)) {
    if (key !== 'receipt')
      throw new InvalidArgumentsException(`Unknown bulk lifecycle option "${key}"`)
  }
  const receipt = (options as { receipt?: unknown }).receipt
  if (receipt !== undefined && typeof receipt !== 'boolean') {
    throw new InvalidArgumentsException('Bulk lifecycle option "receipt" must be a boolean')
  }
  return receipt === true
}

/** Dialect, transaction, relation-type and query-shape checks. Runs on `this` before any clone or statement. */
export function assertReceiptSupported(query: Query): void {
  const dialect = query.client.dialect.name
  if (!SUPPORTED_DIALECTS.has(dialect))
    throw new E_BULK_RECEIPT_UNSUPPORTED(`the ${dialect} dialect`)
  const knexQuery = query.knexQuery as unknown as KnexLike
  if (knexQuery.client?.transacting !== true) throw new E_BULK_RECEIPT_REQUIRES_TRANSACTION()
  const type = (query as unknown as { relation?: { type?: string } }).relation?.type
  if (type === 'hasOne' || type === 'belongsTo') {
    throw new E_BULK_RECEIPT_UNSUPPORTED(
      `${type} relation builders; query the related model by its IDs instead`
    )
  }
  // Lucid applies these later and does not retain them on relation-builder clones.
  const groupConstraints = (
    query as unknown as { groupConstraints?: { limit?: unknown; orderBy?: unknown } }
  ).groupConstraints
  if (groupConstraints?.limit !== undefined || groupConstraints?.orderBy !== undefined) {
    throw new E_BULK_RECEIPT_UNSUPPORTED('groupLimit or groupOrderBy clauses')
  }
  const flags = query as unknown as {
    hasAggregates?: boolean
    hasGroupBy?: boolean
    hasUnion?: boolean
  }
  if (
    knexQuery._statements.some(
      (statement) =>
        statement.grouping === 'columns' &&
        (statement.type === 'aggregate' || statement.type === 'aggregateRaw')
    ) ||
    flags.hasGroupBy ||
    flags.hasUnion
  ) {
    throw new E_BULK_RECEIPT_UNSUPPORTED('aggregate, group by or union queries')
  }
  if (knexQuery._statements.some((statement) => REJECTED_GROUPINGS.has(statement.grouping))) {
    throw new E_BULK_RECEIPT_UNSUPPORTED('joins, group by, having, order by or union clauses')
  }
  if (
    (knexQuery._single.limit !== undefined && knexQuery._single.limit !== null) ||
    (knexQuery._single.offset !== undefined && knexQuery._single.offset !== null)
  ) {
    throw new E_BULK_RECEIPT_UNSUPPORTED('limit or offset clauses')
  }
  const table = knexQuery._single.table
  if (typeof table !== 'string' && !parseTableAlias(table)) {
    throw new E_BULK_RECEIPT_UNSUPPORTED('raw or sub-query from clauses')
  }
}

/** Current local time truncated to what the dialect format can store. Count mode writes the same literal. */
export function readDeletionTimestamp(query: Query): DateTime {
  const now = DateTime.local()
  return /S/.test(query.client.dialect.dateTimeFormat) ? now : now.startOf('second')
}

/** The existing count normalization, shared by both modes. */
export function countAffectedRows(result: unknown[]): number {
  return typeof result[0] === 'number' ? result[0] : result.length
}

function convertDriverPrimaryKey(value: unknown): PrimaryKeyValue {
  return typeof value === 'bigint' ? value.toString() : (value as PrimaryKeyValue)
}

function prepareReceiptStatement(
  query: Query,
  primaryKeyAttribute: string,
  primaryKeyColumn: string
): ReceiptStatement {
  const dialect = query.client.dialect.name
  const target = query.clone()
  if (dialect === 'postgres') {
    // Lucid resolves the attribute to its column. Returned row keys use the column name.
    target.returning(primaryKeyAttribute)
    return { kind: 'returning', target }
  }

  const reference = qualifyColumnReference(query, { column: primaryKeyColumn })
  const knex = target.knexQuery as unknown as KnexLike
  // Lucid clones retain the update or delete method left by a prior count-mode write.
  knex._method = 'select'
  target.pojo().clearSelect().select(reference).orderBy(reference, 'asc')
  if (dialect === 'mysql') target.forUpdate()
  return { kind: 'preselect', selector: target, reference }
}

/**
 * Run `write` so the changed rows' primary keys are known. `query` already carries the scope
 * filter (or grouped caller predicates). Statements run on clones; `query` itself never executes.
 */
export async function executeWithReceipt(
  query: Query,
  write: (target: Query) => Promise<unknown[]>
): Promise<BulkReceipt> {
  const primaryKeyAttribute = query.model.primaryKey
  const primaryKeyColumn =
    query.model.$getColumn(primaryKeyAttribute)?.columnName ?? primaryKeyAttribute
  const statement = prepareReceiptStatement(query, primaryKeyAttribute, primaryKeyColumn)

  if (statement.kind === 'returning') {
    const rows = (await write(statement.target)) as Record<string, unknown>[]
    return {
      count: rows.length,
      ids: rows.map((row) => convertDriverPrimaryKey(row[primaryKeyColumn])),
    }
  }

  const { selector, reference } = statement
  const rows = (await selector.exec()) as unknown as Record<string, unknown>[]
  const ids = rows.map((row) => convertDriverPrimaryKey(row[primaryKeyColumn]))
  if (ids.length === 0) return { count: 0, ids }

  let affectedRowCount = 0
  for (let offset = 0; offset < ids.length; offset += RECEIPT_WRITE_CHUNK_SIZE) {
    const chunk = ids.slice(offset, offset + RECEIPT_WRITE_CHUNK_SIZE)
    const target = query.clone()
    // Lucid types omit binary bindings, though Knex accepts the raw driver values.
    target.whereIn(reference, chunk as string[])
    affectedRowCount += countAffectedRows(await write(target))
  }
  if (affectedRowCount !== ids.length)
    throw new E_BULK_RECEIPT_DIVERGED(ids.length, affectedRowCount)
  return { count: affectedRowCount, ids }
}
