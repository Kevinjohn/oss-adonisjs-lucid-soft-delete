/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import type { BaseModel } from '@adonisjs/lucid/orm'
import { DateTime } from 'luxon'
import {
  E_MODEL_FORCE_DELETED,
  E_MODEL_NOT_PERSISTED,
  E_MODEL_UNKNOWN_DELETION_STATE,
} from './errors.ts'

type LifecycleModel = InstanceType<typeof BaseModel> & { deletedAt?: DateTime | null }

type DeletionState =
  | { kind: 'unpersisted' }
  | { kind: 'persisted_active' }
  | { kind: 'persisted_trashed_clean' }
  | { kind: 'persisted_trashed_dirty' }
  | { kind: 'unknown_projection' }
  | { kind: 'force_deleted' }

type DeleteIntent = { kind: 'soft' } | { kind: 'force' }

type DeleteOperation =
  { kind: 'physical' } | { kind: 'skip' } | { kind: 'missing' } | { kind: 'soft' }

type DeleteScope = { operation?: { model: LifecycleModel; intent: DeleteIntent } }

const deleteScope = new AsyncLocalStorage<DeleteScope>()

export function isForceDeleting(model: LifecycleModel): boolean {
  const operation = deleteScope.getStore()?.operation
  return operation?.model === model && operation.intent.kind === 'force'
}

export function hasDeletionTime(model: LifecycleModel): boolean {
  return model.deletedAt !== null && model.deletedAt !== undefined
}

function resolveDeletionState(model: LifecycleModel): DeletionState {
  if (!model.$isPersisted) return { kind: 'unpersisted' }
  if (model.$isDeleted) return { kind: 'force_deleted' }
  if (!model.$isLocal && !Object.hasOwn(model.$attributes, 'deletedAt')) {
    return { kind: 'unknown_projection' }
  }
  if (!hasDeletionTime(model)) return { kind: 'persisted_active' }
  return Object.hasOwn(model.$dirty, 'deletedAt')
    ? { kind: 'persisted_trashed_dirty' }
    : { kind: 'persisted_trashed_clean' }
}

/** Restore the previous value only when Lucid did not complete its write. */
export async function persistDeletedAt(
  model: LifecycleModel,
  { deletedAt, skipHooks = false }: { deletedAt: DateTime | null; skipHooks?: boolean }
): Promise<void> {
  const previous = model.deletedAt
  const hadDeletedAt = Object.hasOwn(model.$attributes, 'deletedAt')
  const hadOwnDeletedAt = Object.hasOwn(model, 'deletedAt')
  const originalsBeforeSave = model.$original
  model.deletedAt = deletedAt
  try {
    if (skipHooks) await model.saveQuietly()
    else await model.save()
  } catch (error) {
    // Lucid replaces $original after a successful database write, before its after-save hooks.
    // This observes the write inside the current transaction, which the caller may still roll back.
    if (model.$original === originalsBeforeSave) {
      if (hadDeletedAt || hadOwnDeletedAt) model.deletedAt = previous
      if (!hadDeletedAt) delete model.$attributes.deletedAt
      if (!hadOwnDeletedAt) delete model.deletedAt
    }
    throw error
  }
}

async function resolveProjectedDelete(model: LifecycleModel): Promise<DeleteOperation> {
  const Model = model.constructor as typeof BaseModel
  const client = Model.$adapter.modelClient(model)
  const deletedAtColumn = Model.$getColumn('deletedAt')!.columnName
  const primaryKeyColumn = Model.$getColumn(Model.primaryKey)?.columnName ?? Model.primaryKey
  const primaryKeyValue = Model.selfAssignPrimaryKey
    ? model.$original[Model.primaryKey]
    : model.$primaryKeyValue
  const row = await client
    .getWriteClient()(Model.table)
    .select(deletedAtColumn)
    .where(primaryKeyColumn, primaryKeyValue)
    .first()
  if (row === undefined) return { kind: 'missing' }
  return row[deletedAtColumn] === null ? { kind: 'soft' } : { kind: 'skip' }
}

async function resolveDeleteOperation(
  model: LifecycleModel,
  intent: DeleteIntent
): Promise<DeleteOperation> {
  const state = resolveDeletionState(model)
  if (state.kind === 'unpersisted') throw new E_MODEL_NOT_PERSISTED()
  if (state.kind === 'force_deleted' || intent.kind === 'force') return { kind: 'physical' }

  switch (state.kind) {
    case 'persisted_active':
    case 'persisted_trashed_dirty':
      return { kind: 'soft' }
    case 'persisted_trashed_clean':
      return { kind: 'skip' }
    case 'unknown_projection':
      return resolveProjectedDelete(model)
  }
}

export async function deleteModel(
  model: LifecycleModel,
  intent: DeleteIntent,
  skipHooks: boolean,
  deletePhysically: () => Promise<void>
): Promise<void> {
  const scope: DeleteScope = { operation: { model, intent } }
  try {
    await deleteScope.run(scope, async () => {
      const operation = await resolveDeleteOperation(model, intent)
      switch (operation.kind) {
        case 'physical':
          return deletePhysically()
        case 'missing':
          model.$isDeleted = true
          return
        case 'skip':
          return
        case 'soft': {
          if (skipHooks) {
            return persistDeletedAt(model, { deletedAt: DateTime.local(), skipHooks: true })
          }

          // Lucid's physical path marks the instance deleted before it runs afterDelete.
          const Model = model.constructor as typeof BaseModel
          await Model.$hooks.runner('before:delete').run(model)
          await Model.$adapter.delete(model)
          await Model.$hooks.runner('after:delete').run(model)
        }
      }
    })
  } finally {
    // Async work spawned by a hook can outlive the delete call.
    scope.operation = undefined
  }
}

export async function restoreModel<T extends LifecycleModel>(
  model: T,
  skipHooks: boolean
): Promise<T> {
  const state = resolveDeletionState(model)
  switch (state.kind) {
    case 'unpersisted':
      throw new E_MODEL_NOT_PERSISTED()
    case 'force_deleted':
      throw new E_MODEL_FORCE_DELETED()
    case 'unknown_projection':
      throw new E_MODEL_UNKNOWN_DELETION_STATE()
    case 'persisted_trashed_clean':
    case 'persisted_trashed_dirty':
      await persistDeletedAt(model, { deletedAt: null, skipHooks })
      return model
    case 'persisted_active':
      return model
  }
}
