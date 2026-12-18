/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import type { LucidModel, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { RawBuilderContract } from '@adonisjs/lucid/types/querybuilder'

type KnexBuilderLike = {
  client: { wrapIdentifier(value: string, queryContext?: unknown): string }
  queryContext(): unknown
}

export function parseTableAlias(table: unknown): string | undefined {
  if (typeof table === 'string') {
    const separatorIndex = table.search(/ as /i)
    if (separatorIndex === -1) return undefined
    return table.slice(separatorIndex + 4).trim() || undefined
  }
  if (table && typeof table === 'object' && !Array.isArray(table)) {
    const entries = Object.entries(table)
    if (entries.length === 1 && typeof entries[0][1] === 'string') {
      return entries[0][0].trim() || undefined
    }
  }
  return undefined
}

export function resolveTableReference(query: ModelQueryBuilderContract<LucidModel>): string {
  const table = (query.knexQuery as unknown as { _single?: { table?: unknown } })._single?.table
  // Lucid's model builder assigns a FROM table in its constructor. Its tableAlias cache can
  // outlive a later from() call, so the current FROM alone determines the qualifier.
  return parseTableAlias(table) ?? (typeof table === 'string' ? table : query.model.table)
}

type ColumnReferenceOptions = {
  column: string
  tableReference?: string
  isLiteralAlias?: boolean
  queryContext?: unknown
}

/**
 * Qualify a column while keeping a literal dot inside an alias as part of that identifier.
 * Knex splits dots in ordinary column strings into identifier segments, but its table alias
 * syntax quotes the alias as one identifier. Build a raw reference with the active dialect's
 * identifier wrapper so the two sides of that SQL reference stay consistent.
 */
export function qualifyColumnReference(
  query: ModelQueryBuilderContract<LucidModel>,
  {
    column,
    tableReference = resolveTableReference(query),
    isLiteralAlias = false,
    queryContext,
  }: ColumnReferenceOptions
): string | RawBuilderContract {
  if (!tableReference.includes('.')) return `${tableReference}.${column}`
  const knexQuery = query.knexQuery as unknown as KnexBuilderLike
  const queryTable = (query.knexQuery as unknown as { _single?: { table?: unknown } })._single
    ?.table
  const isTableAlias = isLiteralAlias || parseTableAlias(queryTable) === tableReference
  if (!isTableAlias) return `${tableReference}.${column}`

  const knexClient = knexQuery.client
  const context = queryContext ?? knexQuery.queryContext()
  return query.client.raw(
    `${knexClient.wrapIdentifier(tableReference.trim(), context)}.${knexClient.wrapIdentifier(column.trim(), context)}`
  )
}
