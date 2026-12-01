/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

export const SOFT_DELETES_MODE = 'softDeletesMode' as const
export type SoftDeletesMode = 'default' | 'with' | 'only'

export type ScopedQuery = {
  knexQuery?: object
  tableAlias?: string
}

type ModeStorage = { [SOFT_DELETES_MODE]?: SoftDeletesMode }

function modeStorage(query: object): ModeStorage {
  return ((query as ScopedQuery).knexQuery ?? query) as ModeStorage
}

export function setSoftDeletesMode<Query extends object>(
  query: Query,
  mode: SoftDeletesMode
): Query {
  modeStorage(query)[SOFT_DELETES_MODE] = mode
  return query
}

export function getSoftDeletesMode(query: object, fallback: object = query): SoftDeletesMode {
  return (
    modeStorage(query)[SOFT_DELETES_MODE] ?? modeStorage(fallback)[SOFT_DELETES_MODE] ?? 'default'
  )
}

export function copySoftDeletesMode(query: object, clone: object): void {
  modeStorage(clone)[SOFT_DELETES_MODE] = modeStorage(query)[SOFT_DELETES_MODE]
}
