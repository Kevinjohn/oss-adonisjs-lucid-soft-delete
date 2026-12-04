/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { E_NESTED_READ_MODE } from './errors.ts'

export type SoftDeletesMode = 'default' | 'with' | 'only'

export type ScopedQuery = {
  knexQuery?: object
  tableAlias?: string
}

type ModeSelection =
  { kind: 'explicit' | 'copied'; mode: SoftDeletesMode } | { kind: 'inherited'; query: object }

const SOFT_DELETES_MODE = Symbol.for('@kevinjohn/adonisjs-lucid-soft-delete/mode')
type ModeOwner = { [SOFT_DELETES_MODE]?: ModeSelection }

function modeOwner(query: object): ModeOwner {
  return ((query as ScopedQuery).knexQuery ?? query) as ModeOwner
}

export function setSoftDeletesMode<Query extends object>(
  query: Query,
  mode: SoftDeletesMode
): Query {
  // Lucid gives a sub-query callback (where, whereIn, whereExists, union, having) its own builder
  // with no link to its parent, so a mode set there would be ignored by the read scope and by forceDelete().
  if ((query as { isChildQuery?: boolean }).isChildQuery === true) throw new E_NESTED_READ_MODE()
  modeOwner(query)[SOFT_DELETES_MODE] = { kind: 'explicit', mode }
  return query
}

/**
 * Lucid clones the page query before running the hooks. The count follows the page's live mode
 * unless a hook selected a mode directly on the count.
 */
export function inheritSoftDeletesMode(query: object, source: object): void {
  const owner = modeOwner(query)
  if (owner[SOFT_DELETES_MODE]?.kind === 'explicit') return
  owner[SOFT_DELETES_MODE] = { kind: 'inherited', query: source }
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
  const selection = modeOwner(query)[SOFT_DELETES_MODE]
  modeOwner(clone)[SOFT_DELETES_MODE] =
    selection?.kind === 'explicit' ? { kind: 'copied', mode: selection.mode } : selection
}
