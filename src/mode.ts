/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

export type SoftDeletesMode = 'default' | 'with' | 'only'

export type ScopedQuery = {
  knexQuery?: object
  tableAlias?: string
}

type ModeSelection =
  { kind: 'explicit'; mode: SoftDeletesMode } | { kind: 'inherited'; query: object }

const SOFT_DELETES_MODE = Symbol.for('@kevinjohn/adonisjs-lucid-soft-delete/mode')
type ModeOwner = { [SOFT_DELETES_MODE]?: ModeSelection }

function modeOwner(query: object): ModeOwner {
  return ((query as ScopedQuery).knexQuery ?? query) as ModeOwner
}

export function setSoftDeletesMode<Query extends object>(
  query: Query,
  mode: SoftDeletesMode
): Query {
  modeOwner(query)[SOFT_DELETES_MODE] = { kind: 'explicit', mode }
  return query
}

/** Lucid executes the count after the main fetch hooks, which can still change its source mode. */
export function inheritSoftDeletesMode(query: object, source: object): void {
  modeOwner(query)[SOFT_DELETES_MODE] = { kind: 'inherited', query: source }
}

function readMode(query: object): SoftDeletesMode | undefined {
  const selection = modeOwner(query)[SOFT_DELETES_MODE]
  if (selection?.kind === 'inherited') return readMode(selection.query)
  return selection?.mode
}

export function getSoftDeletesMode(query: object, fallback?: object): SoftDeletesMode {
  return readMode(query) ?? (fallback && readMode(fallback)) ?? 'default'
}

export function copySoftDeletesMode(query: object, clone: object): void {
  modeOwner(clone)[SOFT_DELETES_MODE] = modeOwner(query)[SOFT_DELETES_MODE]
}
