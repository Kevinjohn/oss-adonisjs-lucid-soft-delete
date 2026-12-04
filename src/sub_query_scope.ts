/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import type { LucidModel, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { assertSameProtocol, hasSoftDeletes } from './guard.ts'
import { applySubQueryScope, reapplyScopeFilter } from './scope.ts'

type SubQueryLike = ModelQueryBuilderContract<LucidModel> & {
  /** `true` on Lucid's relation sub-query builders; absent on plain model builders. */
  isRelatedSubQuery?: boolean
  /** `true` for the nested builder Lucid hands to a sub-query callback (`where`, `whereIn`, `union`). */
  isChildQuery?: boolean
}

type ApplyWhere = (this: SubQueryLike) => void

/**
 * Scope relation sub-queries whose related model uses soft deletes. Every way Lucid renders a
 * sub-query (`toKnex()`, `toSQL()`) flushes `whereStack` through `applyWhere()`, after
 * `prepare()` has added the relation constraint. Wrapping that method on the model query
 * builder prototype catches every relation type without reaching Lucid's unexported sub-query
 * classes. For other non-child builders, reapply an existing hook-installed filter after
 * later hooks have appended predicates. Both paths first reject a model composed by another
 * package version.
 */
export function wrapSubQueryScope(original: ApplyWhere): ApplyWhere {
  return function (this: SubQueryLike) {
    if (!this.isChildQuery && hasSoftDeletes(this.model)) {
      assertSameProtocol(this.model)
      if (this.isRelatedSubQuery === true) applySubQueryScope(this)
      else reapplyScopeFilter(this)
    }
    original.call(this)
  }
}
