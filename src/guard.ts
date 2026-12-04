/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import type { LucidModel } from '@adonisjs/lucid/types/model'
import { E_PACKAGE_VERSION_MISMATCH } from './errors.ts'
import type { SoftDeletesModel } from './types.ts'

export const SOFT_DELETES = Symbol.for('@kevinjohn/adonisjs-lucid-soft-delete')

/**
 * Version of the state this copy keeps under `Symbol.for` keys on models and query builders.
 * Bump it, and rename those keys, whenever one of their shapes changes. Internal: not exported
 * from the package root.
 */
export const PROTOCOL = Symbol.for('@kevinjohn/adonisjs-lucid-soft-delete/protocol')
export const PROTOCOL_VERSION = 1

/**
 * Reports whether a value carries the soft-delete marker that the `withSoftDeletes` mixin sets. A value
 * typed as a Lucid model narrows to `SoftDeletesModel`; any other value gains only the marker, so a
 * true result does not prove a Lucid model, and a plain object carrying the marker also passes. A
 * `deletedAt` column alone does not set the marker.
 *
 * @example
 * ```ts
 * import { hasSoftDeletes } from '@kevinjohn/adonisjs-lucid-soft-delete'
 * import type { LucidModel } from '@adonisjs/lucid/types/model'
 *
 * function queryAll(model: LucidModel) {
 *   return hasSoftDeletes(model) ? model.query().withTrashed() : model.query()
 * }
 * ```
 */
export function hasSoftDeletes<Model>(
  model: Model
): model is Model & Pick<SoftDeletesModel, typeof SOFT_DELETES> {
  if (model === null || (typeof model !== 'object' && typeof model !== 'function')) {
    return false
  }

  return (model as { [SOFT_DELETES]?: unknown })[SOFT_DELETES] === true
}

/**
 * Rejects a model carrying the soft-delete marker that another installed copy of this package
 * composed, whose mode and scope state this copy's macros and wrappers cannot read.
 *
 * @throws E_PACKAGE_VERSION_MISMATCH if the model's protocol version differs or is missing.
 */
export function assertSameProtocol(model: LucidModel): void {
  if ((model as { [PROTOCOL]?: unknown })[PROTOCOL] !== PROTOCOL_VERSION) {
    throw new E_PACKAGE_VERSION_MISMATCH(model.name)
  }
}
