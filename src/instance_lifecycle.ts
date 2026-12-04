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
  E_NESTED_FORCE_DELETE,
} from './errors.ts'

type LifecycleModel = InstanceType<typeof BaseModel> & { deletedAt?: DateTime | null }

type DeletionState =
  | { kind: 'unpersisted' }
  | { kind: 'persisted_active' }
  | { kind: 'persisted_trashed_clean' }
  | { kind: 'persisted_trashed_dirty' }
  | { kind: 'persisted_restore_pending' }
  | { kind: 'unknown_projection' }
  | { kind: 'force_deleted' }

type DeleteMethod = 'delete' | 'deleteQuietly'

type DeleteIntent =
  | {
      kind: 'soft'
      resetDeletedFlag: boolean
      /** Lucid's `$original` when the soft-delete save started; Lucid replaces it after the write. */
      originalsBeforeWrite?: LifecycleModel['$original']
    }
  | { kind: 'force'; delegation: 'pending' | 'consumed' }

type DeleteOperation =
  { kind: 'physical' } | { kind: 'skip' } | { kind: 'missing' } | { kind: 'soft' }

type DeleteScope = {
  parent?: DeleteScope
  operation?: { model: LifecycleModel; intent: DeleteIntent }
}

const deleteScope = new AsyncLocalStorage<DeleteScope>()

function getDeleteIntent(model: LifecycleModel): DeleteIntent | undefined {
  for (let scope = deleteScope.getStore(); scope; scope = scope.parent) {
    if (scope.operation?.model === model) return scope.operation.intent
  }
}

async function withDeleteIntent(
  model: LifecycleModel,
  intent: DeleteIntent,
  deleteInstance: () => Promise<void>
): Promise<void> {
  const scope: DeleteScope = { parent: deleteScope.getStore(), operation: { model, intent } }
  try {
    await deleteScope.run(scope, deleteInstance)
  } finally {
    // Async work spawned by a hook can outlive the delete call.
    scope.operation = undefined
  }
}

export function isForceDeleting(model: LifecycleModel): boolean {
  return getDeleteIntent(model)?.kind === 'force'
}

/** True from the start of a soft delete until Lucid has written its timestamp. */
function isBeforeSoftDeleteWrite(model: LifecycleModel): boolean {
  const intent = getDeleteIntent(model)
  if (intent?.kind !== 'soft') return false
  const { originalsBeforeWrite } = intent
  return originalsBeforeWrite === undefined || originalsBeforeWrite === model.$original
}

export function hasDeletionTime(model: LifecycleModel): boolean {
  return model.deletedAt !== null && model.deletedAt !== undefined
}

/** A cleared deletedAt is unsaved when the row was loaded trashed, or loaded without the column. */
function hasPendingRestore(model: LifecycleModel): boolean {
  if (!Object.hasOwn(model.$dirty, 'deletedAt')) return false
  const original = model.$original.deletedAt
  return original === undefined ? !model.$isLocal : original !== null
}

function resolveDeletionState(model: LifecycleModel): DeletionState {
  if (!model.$isPersisted) return { kind: 'unpersisted' }
  if (model.$isDeleted) return { kind: 'force_deleted' }
  if (!model.$isLocal && !Object.hasOwn(model.$attributes, 'deletedAt')) {
    return { kind: 'unknown_projection' }
  }
  if (!hasDeletionTime(model)) {
    return hasPendingRestore(model)
      ? { kind: 'persisted_restore_pending' }
      : { kind: 'persisted_active' }
  }
  return Object.hasOwn(model.$dirty, 'deletedAt')
    ? { kind: 'persisted_trashed_dirty' }
    : { kind: 'persisted_trashed_clean' }
}

/** Restore the previous value only when Lucid did not complete its write. */
async function persistDeletedAt(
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

export async function saveSoftDelete(model: LifecycleModel): Promise<void> {
  const intent = getDeleteIntent(model)
  if (intent?.kind === 'soft') intent.originalsBeforeWrite = model.$original
  await persistDeletedAt(model, { deletedAt: DateTime.local() })
  if (intent?.kind === 'soft' && !model.$isDeleted) intent.resetDeletedFlag = true
}

function clearSoftDeletedFlag(model: LifecycleModel): void {
  const intent = getDeleteIntent(model)
  if (intent?.kind !== 'soft' || !intent.resetDeletedFlag) return
  intent.resetDeletedFlag = false
  model.$isDeleted = false
}

function installSoftDeleteHook(model: LifecycleModel): void {
  const Model = model.constructor as typeof BaseModel
  const hooks = Model.$hooks.all()
  const afterDelete = hooks.get('after:delete')
  if (afterDelete?.values().next().value === clearSoftDeletedFlag) return

  // Lucid sets $isDeleted before running afterDelete. Clear it before any application hook.
  hooks.set('after:delete', new Set([clearSoftDeletedFlag, ...(afterDelete ?? [])]))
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
    case 'persisted_restore_pending':
      return { kind: 'soft' }
    case 'persisted_trashed_clean':
      return { kind: 'skip' }
    case 'unknown_projection':
      return resolveProjectedDelete(model)
  }
}

async function executeDelete(
  model: LifecycleModel,
  intent: DeleteIntent,
  method: DeleteMethod,
  deleteFromBase: () => Promise<void>
): Promise<void> {
  const operation = await resolveDeleteOperation(model, intent)
  switch (operation.kind) {
    case 'physical':
      return deleteFromBase()
    case 'missing':
      model.$isDeleted = true
      return
    case 'skip':
      return
    case 'soft':
      if (method === 'deleteQuietly') {
        return persistDeletedAt(model, { deletedAt: DateTime.local(), skipHooks: true })
      }

      installSoftDeleteHook(model)
      try {
        await deleteFromBase()
      } finally {
        clearSoftDeletedFlag(model)
      }
  }
}

export async function deleteModel(
  model: LifecycleModel,
  method: DeleteMethod,
  deleteFromBase: () => Promise<void>
): Promise<void> {
  const operation = deleteScope.getStore()?.operation
  const activeIntent = operation?.model === model ? operation.intent : undefined
  if (activeIntent?.kind === 'force' && activeIntent.delegation === 'pending') {
    // Consume this scope's handoff before entering Lucid so hooks can start their own deletion.
    activeIntent.delegation = 'consumed'
    return executeDelete(model, activeIntent, method, deleteFromBase)
  }

  const intent: DeleteIntent = { kind: 'soft', resetDeletedFlag: false }
  return withDeleteIntent(model, intent, () => executeDelete(model, intent, method, deleteFromBase))
}

export async function forceDeleteModel(
  model: LifecycleModel,
  deleteFromModel: () => Promise<void>
): Promise<void> {
  // A physical delete inside an unwritten soft delete would leave Lucid saving a deleted instance.
  if (isBeforeSoftDeleteWrite(model)) throw new E_NESTED_FORCE_DELETE()
  return withDeleteIntent(model, { kind: 'force', delegation: 'pending' }, deleteFromModel)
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
    case 'persisted_restore_pending':
      await persistDeletedAt(model, { deletedAt: null, skipHooks })
      return model
    case 'persisted_active':
      return model
  }
}
