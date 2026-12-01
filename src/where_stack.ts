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

const SCOPE_NODE = Symbol.for('@kevinjohn/adonisjs-lucid-soft-delete/scope-node')

type ScopePredicate = {
  filter: 'whereNull' | 'whereNotNull'
  reference: string | RawBuilderContract
}
export type ReadScope = { kind: 'with' } | ({ kind: 'filtered' } & ScopePredicate)
type InstalledScope =
  { kind: 'read'; installed: ReadScope } | { kind: 'write'; predicate: ScopePredicate }
type ScopeNode = { kind: 'replay'; groups: WhereNode[][] } | InstalledScope
type WhereNode = { method: string; args: unknown[]; [SCOPE_NODE]?: ScopeNode }
type Query = ModelQueryBuilderContract<LucidModel>
type KnexWhere = Record<string, (...args: unknown[]) => unknown>
type GroupedQuery = {
  whereStack: WhereNode[][]
  getWrappingMethod(method: string): { method: string; wrappingMethod: string }
}

/** Apply where groups the way Lucid's `applyWhere()` does, without draining them. */
function replayGroups(query: GroupedQuery, knexQuery: KnexWhere, groups: WhereNode[][]): void {
  if (groups.length === 1) {
    for (const { method, args } of groups[0]) knexQuery[method](...args)
    return
  }
  for (const [first, ...rest] of groups) {
    const { method, wrappingMethod } = query.getWrappingMethod(first.method)
    knexQuery[wrappingMethod]((subquery: KnexWhere) => {
      subquery[method](...first.args)
      for (const node of rest) subquery[node.method](...node.args)
    })
  }
}

/**
 * Collect the caller's where groups, unwrapping a replay node and dropping scope filters.
 * Predicates after a replay or scope node were siblings of that wrapped group, so they start a
 * new group instead of joining the caller's last one, where an AND would bind to its final OR.
 */
function collectGroups(grouped: GroupedQuery): WhereNode[][] {
  const groups: WhereNode[][] = []
  for (const collection of grouped.whereStack) {
    let target: WhereNode[] | undefined
    for (const node of collection) {
      const state = node[SCOPE_NODE]
      if (state) {
        if (state.kind === 'replay') groups.push(...state.groups.map((group) => [...group]))
        target = undefined
        continue
      }
      if (!target) groups.push((target = []))
      target.push(node)
    }
  }
  return groups
}

/** Recognise bound equalities whose operands cannot add SQL to the conjunction. */
function isBoundEquality({ method, args }: WhereNode): boolean {
  if (method !== 'where' || typeof args[0] !== 'string') return false
  if (args.length !== 2 && !(args.length === 3 && args[1] === '=')) return false
  const value = args.at(-1)
  return value === null || ['string', 'number', 'boolean', 'bigint'].includes(typeof value)
}

/** Whether the SQL must satisfy a direct caller equality, even in the presence of OR groups. */
export function hasRequiredEquality(query: Query, column: string, value: unknown): boolean {
  const groups = collectGroups(query as unknown as GroupedQuery)
  const isOrPredicate = (node: WhereNode) => node.method.startsWith('or')
  return (
    groups.every(([first]) => !isOrPredicate(first)) &&
    groups.some(
      (group) =>
        group.some(
          ({ method, args }) =>
            method === 'where' && args.length === 2 && args[0] === column && args[1] === value
        ) &&
        (group.length === 1 || group.every(isBoundEquality))
    )
  )
}

/** Keep the caller's groups in one non-draining where group. */
function rebuildStack(grouped: GroupedQuery, groups: WhereNode[][]): void {
  grouped.whereStack = [[]]
  if (groups.length) {
    grouped.whereStack[0].push({
      method: 'where',
      args: [(knexQuery: KnexWhere) => replayGroups(grouped, knexQuery, groups)],
      [SCOPE_NODE]: { kind: 'replay', groups },
    })
  }
}

/**
 * Add a scope predicate after the caller's predicates as one where group.
 * Lucid's `applyWhere()` empties `whereStack` when it holds several groups, which would drop the
 * caller's predicates when a builder runs twice. A filter from an earlier run is replaced.
 */
function setScopeNode(query: Query, state: InstalledScope, liveReadScope?: ReadScope): void {
  const grouped = query as unknown as GroupedQuery
  rebuildStack(grouped, collectGroups(grouped))
  const scope: ReadScope =
    state.kind === 'read'
      ? (liveReadScope ?? state.installed)
      : { kind: 'filtered', ...state.predicate }
  if (scope.kind === 'filtered') {
    query[scope.filter](scope.reference)
    grouped.whereStack[0].at(-1)![SCOPE_NODE] = state
    return
  }
  // Keep the installed read scope in Lucid's cloneable stack without adding a SQL predicate.
  grouped.whereStack[0].push({ method: 'where', args: [() => {}], [SCOPE_NODE]: state })
}

export function setReadScope(query: Query, scope: ReadScope): void {
  setScopeNode(query, { kind: 'read', installed: scope })
}

export function addScopeFilter(
  query: Query,
  filter: ScopePredicate['filter'],
  reference: ScopePredicate['reference']
): void {
  setScopeNode(query, { kind: 'write', predicate: { filter, reference } })
}

/** Group caller predicates so relation constraints survive Lucid draining the where stack. */
export function groupCallerPredicates(query: Query): void {
  const grouped = query as unknown as GroupedQuery
  rebuildStack(grouped, collectGroups(grouped))
}

/** Regroup appended predicates. A read may substitute its live scope for the installed scope. */
export function regroupPredicateStack(query: Query, readScope?: () => ReadScope): void {
  const grouped = query as unknown as GroupedQuery
  const nodes = grouped.whereStack.flat()
  const state = nodes
    .map((node) => node[SCOPE_NODE])
    .find((node): node is InstalledScope => node !== undefined && node.kind !== 'replay')
  if (state) {
    setScopeNode(query, state, state.kind === 'read' ? readScope?.() : undefined)
    return
  }
  if (grouped.whereStack.length > 1 || nodes.some((node) => node[SCOPE_NODE]?.kind === 'replay')) {
    rebuildStack(grouped, collectGroups(grouped))
  }
}
