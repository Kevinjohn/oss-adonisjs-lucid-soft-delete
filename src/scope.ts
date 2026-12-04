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
import { E_MODEL_SOFT_DELETE } from './errors.ts'
import { getSoftDeletesMode, type SoftDeletesMode } from './mode.ts'
import {
  parseTableAlias,
  qualifyColumnReference,
  resolveTableReference,
} from './table_reference.ts'
import { regroupPredicateStack, setReadScope, type ReadScope } from './where_stack.ts'

type Query = ModelQueryBuilderContract<LucidModel>
type KnexBuilder = Query['knexQuery'] & {
  _method?: string
  _single?: { table?: unknown }
  _statements?: { grouping?: string; value?: unknown }[]
  whereNull(reference: ReturnType<RawBuilderContract['toKnex']>): void
  whereNotNull(reference: ReturnType<RawBuilderContract['toKnex']>): void
}

/**
 * Group-limit scope state lives on the scoped inner Knex builder under a global key, like the
 * mode, so every copy of this package loaded in one process reads the same state.
 */
const GROUP_LIMIT_SCOPE = Symbol.for('@kevinjohn/adonisjs-lucid-soft-delete/group-limit-scope')
type GroupLimitScope = { source: KnexBuilder; mode: SoftDeletesMode }
type ScopedKnexBuilder = KnexBuilder & { [GROUP_LIMIT_SCOPE]?: GroupLimitScope }

/**
 * Detect Lucid's group-limit path for has-many, many-to-many and has-many-through relations. Lucid
 * builds a `row_number()` subquery named `adonis_group_limit_counter` and executes a fresh outer
 * builder whose table is the inner Knex builder. The inner projection carries the window counter;
 * inspect that structure without rendering the query or reading bound data as SQL.
 */
function resolveGroupLimit(query: Query): KnexBuilder | undefined {
  const inner = (query.knexQuery as KnexBuilder)._single?.table
  if (
    !inner ||
    typeof inner !== 'object' ||
    typeof (inner as KnexBuilder).queryContext !== 'function'
  )
    return undefined
  const hasCounter = (inner as KnexBuilder)._statements?.some(
    (statement) =>
      statement.grouping === 'columns' &&
      Array.isArray(statement.value) &&
      statement.value.some(
        (column: unknown) =>
          typeof (column as { sql?: unknown })?.sql === 'string' &&
          /\bas adonis_group_limit_counter\b/i.test((column as { sql: string }).sql)
      )
  )
  if (!hasCounter) return undefined
  return inner as KnexBuilder
}

/** @throws E_MODEL_SOFT_DELETE if the model has no mapped deletion column. */
function requireDeletedAtColumnName(query: ModelQueryBuilderContract<LucidModel>): string {
  const column = query.model.$getColumn('deletedAt')?.columnName
  if (!column) throw new E_MODEL_SOFT_DELETE(query.model.name)
  return column
}

function resolveReadScope(query: Query, mode: SoftDeletesMode, inner?: KnexBuilder): ReadScope {
  if (mode === 'with') return { kind: 'with' }
  const column = requireDeletedAtColumnName(query)
  const alias = parseTableAlias(inner?._single?.table)
  const reference = qualifyColumnReference(query, {
    column,
    tableReference: alias ?? resolveTableReference(query),
    isLiteralAlias: alias !== undefined,
    queryContext: inner?.queryContext(),
  })
  return { kind: 'filtered', filter: mode === 'only' ? 'whereNotNull' : 'whereNull', reference }
}

function applyGroupLimitScope(query: Query, inner: ScopedKnexBuilder): void {
  const previous = inner[GROUP_LIMIT_SCOPE]
  const source = previous?.source ?? inner
  const mode = getSoftDeletesMode(query, source)
  if (previous?.mode === mode) return

  // Knex clones share the inner table. Build a scoped copy from Lucid's original so another
  // wrapper's mode can never change this query or erase a caller predicate.
  const scoped = source.clone() as ScopedKnexBuilder
  const scope = resolveReadScope(query, mode, source)
  if (scope.kind === 'filtered') {
    const { reference } = scope
    if (typeof reference === 'string') scoped[scope.filter](reference)
    else scoped[scope.filter](reference.toKnex(source.client))
  }
  scoped[GROUP_LIMIT_SCOPE] = { source, mode }
  query.knexQuery.from(scoped)
}

export function applyScope(query: Query): void {
  const inner = resolveGroupLimit(query)
  if (inner) return applyGroupLimitScope(query, inner)
  applySubQueryScope(query)
}

/**
 * Apply the current mode to the Lucid where stack. Relation subqueries use this directly
 * because Lucid renders them without running fetch hooks.
 */
export function applySubQueryScope(query: Query): void {
  setReadScope(query, resolveReadScope(query, getSoftDeletesMode(query)))
}

/** Apply an installed read scope again using the live mode, or preserve the caller groups. */
export function reapplyScopeFilter(query: Query): void {
  const knex = query.knexQuery as KnexBuilder
  // Lucid uses Knex's update method for increments and decrements as well.
  if (knex._method === 'del' || knex._method === 'update') return regroupPredicateStack(query)
  const table = knex._single?.table
  if (table && typeof table === 'object' && GROUP_LIMIT_SCOPE in table) {
    applyGroupLimitScope(query, table as ScopedKnexBuilder)
  }
  regroupPredicateStack(query, () => resolveReadScope(query, getSoftDeletesMode(query)))
}
