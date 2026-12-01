/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { copySoftDeletesMode, type ScopedQuery } from './mode.ts'

type ApplyQueryFlags = (this: ScopedQuery, clone: ScopedQuery) => void

const propagating = new WeakSet<ScopedQuery>()

/** Preserve the visibility mode and table alias after Lucid copies its query flags. */
export function wrapModePropagation(original: ApplyQueryFlags): ApplyQueryFlags {
  return function (this: ScopedQuery, clone: ScopedQuery) {
    // An override can call a wrapped super method. Copy the final flags once per clone.
    if (propagating.has(clone)) return original.call(this, clone)
    propagating.add(clone)
    try {
      original.call(this, clone)
      copySoftDeletesMode(this, clone)
      clone.tableAlias = this.tableAlias
    } finally {
      propagating.delete(clone)
    }
  }
}
