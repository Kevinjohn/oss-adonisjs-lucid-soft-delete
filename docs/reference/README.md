# API reference

This reference documents the public API of `0.9.10`. Check the [README](../../README.md) for the supported runtime and dependency versions, installation steps, and the exact-version guidance.

## Contents

- [Choose an operation](#choose-an-operation)
- [withSoftDeletes composition](#withsoftdeletes-composition)
- [Model state](#model-state)
  - [`deletedAt`](#deletedat)
  - [`trashed`](#trashed)
  - [`$forceDelete` flag](#forcedelete-flag)
- [Read modes](#read-modes)
- [Instance lifecycle methods](#instance-lifecycle-methods)
  - [`delete()`](#delete)
  - [`deleteQuietly()`](#deletequietly)
  - [`restore()`](#restore)
  - [`restoreQuietly()`](#restorequietly)
  - [`forceDelete()`](#instance-forcedelete)
  - [`forceDeleteQuietly()`](#instance-forcedeletequietly)
- [Builder lifecycle methods](#builder-lifecycle-methods)
  - [`softDelete()`](#softdelete)
  - [`restore()`](#builder-restore)
  - [`forceDelete()`](#builder-forcedelete)
  - [Receipts](#receipts)
  - [`delete()` and `del()`](#delete-and-del)
- [Scope boundaries and query behavior](#scope-boundaries-and-query-behavior)
- [Relationship aggregates and existence queries](#relationship-aggregates-and-existence-queries)
- [Exports, guards, and TypeScript](#exports-guards-and-typescript)
- [Errors](#errors)
- [Non-goals](#non-goals)

## Choose an operation

| Your goal                                | Operation                                                   | What happens                                                                                                                            |
| ---------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Delete one recoverable record with hooks | `await user.delete()`                                       | Saves a deletion timestamp; ordinary model reads hide the row.                                                                          |
| Soft-delete a selected batch             | `await User.query().whereIn('id', ids).softDelete()`        | Changes matching active rows without instance hooks; returns a count; add `{ receipt: true }` inside a transaction for the changed ids. |
| Inspect the recycle bin                  | `await User.onlyTrashed()`                                  | Returns deleted model rows.                                                                                                             |
| Restore selected deleted rows            | `await User.onlyTrashed().whereIn('id', ids).restore()`     | Clears matching deletion timestamps; returns a count; add `{ receipt: true }` inside a transaction for the changed ids.                 |
| Permanently purge selected deleted rows  | `await User.onlyTrashed().whereIn('id', ids).forceDelete()` | Physically deletes matching trashed rows; active rows remain; add `{ receipt: true }` inside a transaction for the changed ids.         |

**Destructive-operation warning:** builder `delete()` and `del()` are physical deletes. Read modes such as `onlyTrashed()` do not make those writes a safe purge. Use the explicit lifecycle methods, preserve your application predicates, and read [instance lifecycle methods](#instance-lifecycle-methods) and [builder lifecycle methods](#builder-lifecycle-methods) before choosing between instance and bulk behavior. Soft deletion does not automatically cascade, enforce authorization, or erase retained personal data.

Receipts describe an uncommitted mutation and are not an audit log.

## withSoftDeletes composition

Use Node.js 24.11.1 or newer, AdonisJS core 7, Lucid 22, Luxon 3.x, and (for TypeScript applications) a supported compiler in `^5.9.3 || ^6.0.3`. This package's Luxon peer is `^3.0.0`. Lucid 22 requires `^3.4.4` in a compatible host. Install the provider through the configure command or register it in `adonisrc.ts`. Create a nullable timestamp column for every table whose model uses the mixin. See the [README](../../README.md#install) for installation and migration setup, or the [tutorial](../guide/getting-started.md) for a complete project example.

Compose `withSoftDeletes` with `BaseModel`:

```ts
import { compose } from '@adonisjs/core/helpers'
import { BaseModel, column } from '@adonisjs/lucid/orm'
import { withSoftDeletes } from '@kevinjohn/adonisjs-lucid-soft-delete'

export default class User extends compose(BaseModel, withSoftDeletes) {
  static table = 'users'

  @column({ isPrimary: true })
  declare id: number

  @column()
  declare email: string
}
```

This example assumes a configured provider and a `users.deleted_at` nullable timestamp. The mixin provides a `deletedAt` date-time column mapped to `deleted_at` by default. Override `columnName` when the database uses another name; see [model state](#model-state).

Unless stated otherwise, the examples below assume this `User` model is configured, `db` is the application's Lucid database service, `userId` identifies a persisted user, and `ids` is a caller-selected list of user IDs. Relation examples assume `User` has a `posts` relation. Each snippet shows the relevant call rather than repeating the application setup.

## Model state

### `deletedAt`

Optional `DateTime | null` instance property. `null` means active; a date-time means soft-deleted. A fetched projection that omitted this field has unknown state even though `trashed` reads as `false`.

When using a custom database column, map the mixin property rather than declaring a second property:

```ts
import type { DateTime } from 'luxon'
import { column } from '@adonisjs/lucid/orm'

// Inside the User class above.
@column.dateTime({ columnName: 'removed_at' })
declare deletedAt: DateTime | null
```

`serializeAs` controls only serialized output. The default serialized key is the model property name (`deletedAt`), even when `columnName` is `removed_at`. `trashed` is a computed getter and is not serialized as a column by default. A query projection that omits `deletedAt` must load it before `restore()`; see [restore](#restore).

A composed schema class that already declares `deletedAt`, such as a generated schema, keeps its date-time column with every option, including `columnName`, `serializeAs` and a custom `consume`. A plain `@column()` declaration becomes a date-time column that keeps its `columnName` and `serializeAs`.

Redeclaring the `deletedAt` decorator on the final model, for example to add the [UTC ISO serializer](../recipes/index.md#map-a-custom-deletion-column-and-serialize-utc-iso), replaces the whole column definition, so the column name and serialized key fall back to the naming strategy defaults. Repeat any `columnName` or `serializeAs` option from the original declaration in the new decorator.

### `trashed`

Read-only getter. It returns whether the loaded `deletedAt` value is neither `null` nor `undefined`; it does not query the database. An omitted projection reads as `false` because the getter sees `undefined`, not because the row is known to be active.

### `$forceDelete` flag

Read-only boolean for inspecting the deletion intent in model hooks. It is true inside a
`forceDelete()` or `forceDeleteQuietly()` operation on that instance. A nested `delete()` or
`deleteQuietly()` uses its own soft-delete intent.

## Read modes

Read modes are selected on the root model query or on the individual relation query that needs them:

```ts
const activeUsers = await User.query()
const everyUser = await User.withTrashed().orderBy('id')
const recycleBin = await User.onlyTrashed().orderBy('id')
```

`User.query()` starts in the default mode and the soft-delete read filter adds `deletedAt IS NULL` through model hooks. Static `User.withTrashed()` and the builder macro `.withTrashed()` include both active and trashed rows. Static `User.onlyTrashed()` and the builder macro `.onlyTrashed()` select rows with a non-null deletion time. Static methods return a model query builder; builder methods return that builder for chaining. The model must use the mixin. Composing a model with `withSoftDeletes` registers the builder macros and prototype wrappers on Lucid's `ModelQueryBuilder`; the provider registers the same extensions at boot.

The root mode does not switch related preload or aggregate modes. Select a mode in each relation callback, such as `preload('posts', (query) => query.withTrashed())`. A sub-query callback (`where`, `whereIn`, `whereExists`, `union` and the like) receives a nested builder that cannot carry a mode: `withTrashed()`, `onlyTrashed()` or `disableIgnore()` there rejects with `E_NESTED_READ_MODE`. See the [scope contract](scope-contract.md#related-model-queries) for relationship boundaries, aliases, and query paths that bypass model hooks.

The public `SoftDeletesStatics` contract also exposes `disableIgnore(query)`, which switches an existing query to include active and trashed rows and returns it, as in `User.disableIgnore(User.query())`. Its other two members, `ignoreDeleted(query)` and `ignoreDeletedPaginate([countQuery, query])`, are the mixin's Lucid fetch hooks; application queries do not call them.

## Instance lifecycle methods

Instance methods act on one model and use that instance's Lucid query client, including a named-connection client used to fetch it. Change the transaction with `useTransaction(trx)`. The package does not open a transaction. For a caller-owned transaction, fetch with `query({ client: trx })` or attach it with `useTransaction(trx)`; commit or roll back it yourself. A rollback does not rewind the in-memory model. See [transaction state](#caller-owned-transactions-and-model-state).

Await lifecycle operations before starting an independent mutation on the same instance. Separate
calls have independent delete intent, but they still share model attributes and persistence state.
Hooks can await a lifecycle operation on the instance when its current state allows it.

Instance methods act on the loaded state. Like Lucid's own `save()`, they write by primary key,
last writer wins, and do not re-check the row. A `restore()` on an instance whose row another
process purged after it was loaded resolves and runs its save hooks, although no row changed.
When the caller needs confirmation, lock the row inside a transaction and act on that instance,
or use builder [`restore({ receipt: true })`](#receipts):

```ts
await User.transaction(async (trx) => {
  const locked = await User.query({ client: trx })
    .withTrashed()
    .where('id', userId)
    .forUpdate()
    .firstOrFail()
  await locked.restore()
})
```

### `delete()`

Soft-deletes a persisted active instance by saving a local deletion timestamp. It also saves other dirty attributes on that write.

- **Eligible state:** Persisted, not physically deleted, active or trashed model; an unpersisted instance rejects with `E_MODEL_NOT_PERSISTED`. Lucid rejects a physically deleted instance through its deleted-instance check.
- **Return/no-op:** `Promise<void>`. If already trashed, not physically deleted, and `deletedAt` is unchanged, it skips the write and hooks; other dirty attributes remain dirty and are not saved by that no-op. If `deletedAt` is dirty on a persisted, non-deleted instance, it writes again with a new deletion timestamp.
- **Hooks:** On the soft-delete write, Lucid runs `beforeDelete` → `beforeUpdate` → `beforeSave` → database write → `afterUpdate` → `afterSave` → `afterDelete`. Hook and database errors propagate. An after-hook can fail after the write completed. In `afterDelete`, the instance reflects the saved soft-delete state and can be restored or force-deleted. A `beforeDelete`, `beforeUpdate` or `beforeSave` hook that force-deletes the same instance rejects with `E_NESTED_FORCE_DELETE` before any write; call `forceDelete()` instead of `delete()` when the row should be removed.
- **Dirty fields and timestamps:** Dirty fields are saved with the deletion timestamp. Configured automatic `updatedAt` advances. Lucid column `prepare` functions run.
- **Client:** Uses the instance's client; a caller transaction must be attached to the instance. A fetched projection without `deletedAt` reads that column through the instance's write client before deleting. It skips the write and hooks for a trashed or missing row and marks the instance physically deleted if the row is missing.

```ts
const user = await User.findOrFail(userId)
await user.delete()
```

Use `deleteQuietly()` when the same soft-delete save should omit hooks.

### `deleteQuietly()`

Takes the same active-to-trashed path as `delete()` using Lucid's quiet save methods.

- **Eligible state:** Persisted, not physically deleted, active or trashed model; an unpersisted instance rejects with `E_MODEL_NOT_PERSISTED`. Lucid rejects a physically deleted instance through its deleted-instance check.
- **Return/no-op:** `Promise<void>`. Repeating a delete on a trashed, non-deleted instance with unchanged `deletedAt` is a no-op; other dirty attributes remain unsaved on that no-op. If `deletedAt` is dirty on a persisted, non-deleted instance, it writes again with a new deletion timestamp.
- **Hooks:** No model hooks run. Errors from the persistence operation propagate.
- **Dirty fields and timestamps:** A soft-delete write saves other dirty fields and advances configured `updatedAt`; column `prepare` runs. The no-op writes nothing.
- **Client:** Uses the instance's client, including any caller transaction attached to it. A fetched projection without `deletedAt` reads that column through the instance's write client before deleting. It skips the write for a trashed or missing row and marks the instance physically deleted if the row is missing.

```ts
const user = await User.findOrFail(userId)
await user.deleteQuietly()
```

### `restore()`

Clears `deletedAt` on a persisted trashed instance.

- **Eligible state:** Persisted and not physically deleted, with `deletedAt` loaded for fetched instances. Unpersisted models reject with `E_MODEL_NOT_PERSISTED`; force-deleted instances reject with `E_MODEL_FORCE_DELETED`; fetched projections without the deletion property reject with `E_MODEL_UNKNOWN_DELETION_STATE`.
- **Return/no-op:** `Promise<this>`. An active persisted model returns itself without a write. A trashed model clears the timestamp and returns itself. A model whose `deletedAt` was loaded or saved non-null, or a fetched model loaded without `deletedAt`, is still saved after its `deletedAt` is set to `null` in memory.
- **Hooks:** The save uses Lucid's update/save hook order: `beforeUpdate` → `beforeSave` → database write → `afterUpdate` → `afterSave`. Errors propagate; an after-hook may fail after the write.
- **Dirty fields and timestamps:** A restore write also saves other dirty attributes, advances configured `updatedAt`, and uses column `prepare`. Active no-op restores do not save dirty fields; a locally created model that was never trashed (its `deletedAt` was never set or saved) is such a no-op after `deletedAt` is set to `null`.
- **Client:** Uses the instance's client and therefore honors an attached transaction.
- **Quiet behavior:** Use `restoreQuietly()` when the restore save should omit model hooks.

```ts
const deleted = await User.onlyTrashed().where('id', userId).firstOrFail()
await deleted.restore()
```

For a projection that is still persisted and was not force-deleted, refresh it to load the full row, or refetch with `withTrashed()` and the required columns:

```ts
const partial = await User.onlyTrashed().select('id').where('id', userId).firstOrFail()
await partial.refresh()
await partial.restore()
```

Refresh cannot recover a physically deleted row. Resolve unique-value conflicts before retrying. In PostgreSQL, roll back a failed transaction before retrying in a new transaction.

### `restoreQuietly()`

Clears `deletedAt` on a persisted trashed instance using Lucid's `saveQuietly()`.

- **Eligible state:** Identical to `restore()` (`E_MODEL_NOT_PERSISTED`, `E_MODEL_FORCE_DELETED`, `E_MODEL_UNKNOWN_DELETION_STATE`).
- **Return/no-op:** `Promise<this>`. An active persisted model returns itself without a write. A model whose `deletedAt` was loaded or saved non-null, or a fetched model loaded without `deletedAt`, is still saved after its `deletedAt` is set to `null` in memory.
- **Hooks:** No model hooks run. Errors from the persistence operation propagate.
- **Dirty fields and timestamps:** A restore write saves other dirty attributes, advances configured `updatedAt`, and uses column `prepare`. Active no-op restores write nothing; a locally created model that was never trashed (its `deletedAt` was never set or saved) is such a no-op after `deletedAt` is set to `null`.
- **Client:** Uses the instance's client and honors an attached transaction.

```ts
const deleted = await User.onlyTrashed().where('id', userId).firstOrFail()
await deleted.restoreQuietly()
```

### Instance `forceDelete()`

Physically deletes one persisted model through Lucid's instance delete path.

- **Eligible state:** Persisted active or trashed model; an unpersisted instance rejects with `E_MODEL_NOT_PERSISTED`. Database foreign-key constraints still apply.
- **Return/no-op:** `Promise<void>`. The row is removed on success; there is no successful no-op result for an already physically deleted record.
- **Hooks:** Runs `beforeDelete` → physical delete → `afterDelete`; it does not run update/save hooks. Hook and database errors propagate. An `afterDelete` error can follow a completed physical delete. Called from a hook of the same instance's `delete()` before the soft-delete write, it rejects with `E_NESTED_FORCE_DELETE` and deletes nothing.
- **Dirty fields and timestamps:** Other dirty attributes are not saved. `updatedAt` is not advanced and column `prepare` does not run for a model update because no model update occurs.
- **Client:** Uses the instance's client, including an attached caller transaction.

```ts
const user = await User.withTrashed().where('id', userId).firstOrFail()
await user.forceDelete()
```

If an outer transaction rolls back a physical delete, the database row returns but the retained instance remains marked deleted; discard it and fetch a new model.
Use `forceDeleteQuietly()` when the physical delete should omit model hooks.

### Instance `forceDeleteQuietly()`

Physically deletes one persisted model without running model hooks.

- **Eligible state:** Identical to `forceDelete()`. Unpersisted instances reject with `E_MODEL_NOT_PERSISTED`.
- **Return/no-op:** `Promise<void>`. Removes the row physically and marks the instance `$isDeleted`.
- **Hooks:** No model hooks run. Database errors propagate.

```ts
const user = await User.withTrashed().where('id', userId).firstOrFail()
await user.forceDeleteQuietly()
```

## Builder lifecycle methods

Builder lifecycle methods operate on matching database rows, not hydrated instances. They return affected counts where noted, never run model hooks, never update model `updatedAt`, and bypass custom column `prepare` functions. `softDelete()` formats its local Luxon timestamp for the query connection's dialect. Pass a caller-owned client with `User.query({ client: trx })` or attach it with `.useTransaction(trx)`; the package does not begin, commit, or roll back a transaction.

The lifecycle macros require a model composed with `withSoftDeletes` and a mapped `deletedAt` column. Missing model capability/column rejects with `E_MODEL_SOFT_DELETE`. Query and database errors propagate. Builder `restore()`, `softDelete()` and `forceDelete()` reject many-to-many and has-many-through relation builders before writing with `E_LIFECYCLE_WRITE_UNSUPPORTED`: Lucid redirects many-to-many writes to the pivot table and builds has-many-through writes with a sub-query the database rejects. Select related IDs and use a normal related-model query instead. A builder that has already run keeps the soft-delete filter from that run, so a later `delete()` on the same builder removes only the rows that run's mode selected. Start a new query for a bulk write.

### `softDelete()`

Sets the mapped deletion column for matching active rows.

- **Eligible rows:** Active matches in default or `withTrashed()` mode. In `onlyTrashed()` mode the method returns `0` without writing. Already trashed rows are excluded in other modes too.
- **Return/no-op:** `Promise<number>` affected count; zero when there are no active matches or mode is `onlyTrashed()`.
- **Hooks/state:** No model hooks or instance state changes. Does not update `updatedAt`; custom column `prepare` is bypassed.
- **Client/errors:** Uses the builder's client. Requires the mixin and mapped deletion column; rejects many-to-many and has-many-through relation builders before writing with `E_LIFECYCLE_WRITE_UNSUPPORTED`.
- **Receipt:** `softDelete({ receipt: true })` returns `SoftDeleteReceipt`; see [Receipts](#receipts).

```ts
const changed = await User.query().whereIn('id', ids).softDelete()
```

### Builder `restore()`

Clears the mapped deletion column on matching trashed rows, regardless of the builder's read mode.

- **Eligible rows:** Matches whose deletion column is non-null; active matches remain unchanged.
- **Return/no-op:** `Promise<number>` affected count, including `0` when nothing matched.
- **Hooks/state:** Direct bulk update. No model hooks or instance saves; `updatedAt` is unchanged and custom column `prepare` is bypassed.
- **Client/errors:** Uses the builder's client. A model without the mixin or mapped column rejects with `E_MODEL_SOFT_DELETE`; query errors propagate. Rejects many-to-many and has-many-through relation builders before writing with `E_LIFECYCLE_WRITE_UNSUPPORTED`; use a normal related-model query by IDs for relation-target lifecycle writes.
- **Receipt:** `restore({ receipt: true })` returns `RestoreReceipt`; see [Receipts](#receipts).

```ts
const restoredCount = await User.query().whereIn('id', ids).restore()
```

### Builder `forceDelete()`

Physically removes matching model rows.

- **Eligible rows:** In `onlyTrashed()` mode, only trashed matches; in default and `withTrashed()` modes, both active and trashed matches.
- **Return/no-op:** `Promise<number>` affected count, including `0` when nothing matched.
- **Hooks/state:** Direct physical delete. No model hooks, model state updates, or `updatedAt` changes.
- **Client/errors:** Uses the builder's client. Requires the mixin and mapped column; rejects many-to-many and has-many-through relation builders before writing with `E_LIFECYCLE_WRITE_UNSUPPORTED`. Database and foreign-key errors propagate.
- **Receipt:** `forceDelete({ receipt: true })` returns `ForceDeleteReceipt`; see [Receipts](#receipts).

```ts
const purgedCount = await User.query().onlyTrashed().whereIn('id', ids).forceDelete()
```

Use an explicit caller predicate or a trusted list of IDs; `forceDelete()` is destructive and default mode includes active matches. For an accepted single-row belongs-to query, `forceDelete()` removes the redundant limit from a clone before compiling the physical delete.

Count-mode lifecycle methods reject joins, `groupBy()`, `having()` and unions with `E_LIFECYCLE_WRITE_UNSUPPORTED` before any statement. Knex drops or rewrites these clauses in an update or delete differently on each dialect, so the affected rows would depend on the database. Filter through `whereHas()` or a `whereIn()` sub-query instead. `orderBy()` is accepted.

Count-mode lifecycle methods reject `limit()`, `offset()`, and `groupLimit()` because writes may ignore row windows. A single-parent belongs-to relation targeting the related model table by primary key may keep a limit of one, including the one Lucid adds during a SQL preview, while the relation key remains required by the query. After a SQL preview, the relation key may share its predicate group with additional `where(column, value)` or `where(column, '=', value)` filters that bind scalar values. Add other predicates before previewing the query.

Count-mode lifecycle methods do not support a preceding `returning()` modifier. Use [receipt mode](#receipts) when you need the primary keys of the affected rows.

### Receipts

Pass `{ receipt: true }` to a builder lifecycle method to return the primary keys of rows changed by the executed write. Receipt mode requires a caller-owned transaction client; assume `trx` is bound to that transaction in these examples. The comments show the resolved values after `await`:

```ts
await User.query({ client: trx }).whereIn('id', ids).softDelete() // number
await User.query({ client: trx }).whereIn('id', ids).softDelete({ receipt: true }) // SoftDeleteReceipt
await User.query({ client: trx }).whereIn('id', ids).restore({ receipt: true }) // RestoreReceipt
await User.query({ client: trx }).onlyTrashed().whereIn('id', ids).forceDelete({ receipt: true }) // ForceDeleteReceipt
```

`{}` and `{ receipt: false }` behave exactly like no argument. The count-mode SQL and return values do not change.

Receipt mode applies its lifecycle predicate to a clone of the caller's builder. The caller can
reuse its original predicates and read mode after the write.

Receipt options are read structurally; they are not required to be plain objects. A non-null, non-array object with no `receipt` value and no unknown own enumerable string keys behaves like `{}`. The parser reads `receipt` as a normal property, so an inherited boolean is accepted. The unknown-key check ignores symbol and non-enumerable keys.

```ts
const receipt = await db.transaction(async (trx) => {
  const result = await User.query({ client: trx }).whereIn('id', ids).softDelete({ receipt: true })
  for (const id of result.ids) {
    await trx.table('lifecycle_notes').insert({ tenant_id: 1, parent_id: id, action: 'softDelete' })
  }
  return result
})
```

The public types are:

```ts
import type { DateTime } from 'luxon'

/**
 * Raw driver value of the model's primary key. A bigint from the driver is converted with String().
 * Supported keys are numeric, string and binary; boolean primary keys are not supported.
 */
export type PrimaryKeyValue = number | string | Uint8Array

export interface BulkReceiptOptions {
  receipt?: boolean
}

export interface BulkReceipt {
  /** Rows the write changed. Equals ids.length. */
  count: number
  /** Primary-key values of the changed rows. Set semantics: no defined order, no duplicates. */
  ids: PrimaryKeyValue[]
}

export type RestoreReceipt = BulkReceipt
export type ForceDeleteReceipt = BulkReceipt

export interface SoftDeleteReceipt extends BulkReceipt {
  /**
   * The instant the written literal denotes in luxon's default zone (`Settings.defaultZone`,
   * the process zone unless the application changes it), truncated to the dialect's date-time
   * format precision (milliseconds on PostgreSQL, seconds elsewhere). null when count is 0.
   */
  deletedAt: DateTime | null
}
```

- `ids` and `count` describe the rows the executed statement changed, not the rows selected before it ran.
- The receipt describes an executed mutation inside the caller's transaction. It is not durable until the caller commits. It is not an audit log and does not authorise an undo.
- `deletedAt` is not unique per call and is not a recovery-group or ownership token. Two calls in the same second (or millisecond on PostgreSQL) produce equal values.
- Values in `ids` are raw driver values: PostgreSQL `bigint` arrives as a string; a driver configured to return `bigint` has it converted with `String()`. Binary keys remain `Uint8Array` values (Node buffers on SQLite); no `consume` function runs. Do not compare with `===` against `$primaryKeyValue` without normalizing.
- Boolean primary keys are not supported, and `PrimaryKeyValue` excludes `boolean`. The receipt mapper does not convert or reject a boolean that a driver decodes (for example a PostgreSQL `BOOL` key column), so such a value would reach `ids` with a type the declaration does not allow. Use numeric, string or binary keys with receipt mode.
- For SQLite integer keys outside JavaScript's safe integer range, configure lossless decoding on every connection before any key read. For `better-sqlite3`, enable `connection.defaultSafeIntegers(true)` in the connection setup; returned `bigint` keys are converted to strings in receipts. Apply this consistently to ordinary reads and transaction connections and verify key round trips in your application. A key already rounded to a JavaScript `number` cannot be recovered by receipt normalization; converting that rounded number to a string does not restore its original digits.
- Receipt mode requires a caller-owned transaction on every dialect (`Model.query({ client: trx })`, `.useTransaction(trx)`, or a global transaction). A non-transaction client rejects with `E_BULK_RECEIPT_REQUIRES_TRANSACTION` before any statement.
- Receipt mode never begins, commits or rolls back a transaction. Roll back the caller-owned transaction whenever a receipt-mode write fails, including on an ordinary database driver error or `E_BULK_RECEIPT_DIVERGED`. On MySQL and SQLite, earlier write chunks may have succeeded before a later chunk fails. Let the error escape a managed transaction callback so Lucid rolls it back. With a manually controlled transaction, roll it back before continuing.
- Cost: PostgreSQL runs one statement with `RETURNING`. MySQL and SQLite run a `SELECT … FOR UPDATE` (SQLite ignores `FOR UPDATE`) followed by chunked writes restricted to the selected keys (500 keys per `WHERE IN` chunk), and hold the row locks until the caller commits. All ids are held in memory.
- Unsupported in receipt mode, rejected with `E_BULK_RECEIPT_UNSUPPORTED` before any statement: dialects other than `postgres`, `mysql`, `sqlite3`, `better-sqlite3`; has-one and belongs-to relation builders (many-to-many and has-many-through are already rejected by `assertLifecycleWriteSupported`); builders with joins, `groupBy`, `having`, `orderBy`, active `limit` or `offset`, unions, active aggregates, or a raw/sub-query `from`. Cleared limits, offsets and aggregate projections are accepted.
- A prior `returning()` on the builder is overridden on PostgreSQL and ignored elsewhere.
- Triggers and foreign-key cascades are outside the receipt: it reports the target table's rows only.
- Hooks, `updatedAt`, custom `prepare`, relation rejection and mode selection rules are identical to count mode.

On has-many builders, the unsupported limit and ordering shapes also include `groupLimit()` and
`groupOrderBy()`. Receipt mode rejects these before cloning or executing any statement.

| Error                                 | Code                                  | Message                                                                                                | Constructor                                                                                     |
| ------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `E_BULK_RECEIPT_REQUIRES_TRANSACTION` | `E_BULK_RECEIPT_REQUIRES_TRANSACTION` | `Bulk lifecycle receipts require a caller-owned transaction client`                                    | `()`                                                                                            |
| `E_BULK_RECEIPT_UNSUPPORTED`          | `E_BULK_RECEIPT_UNSUPPORTED`          | `Bulk lifecycle receipts do not support ${reason}`                                                     | `(reason: string)`                                                                              |
| `E_BULK_RECEIPT_DIVERGED`             | `E_BULK_RECEIPT_DIVERGED`             | `Bulk lifecycle write changed ${actual} rows but ${expected} were selected; roll back the transaction` | `(expected: number, actual: number)`; exposes `expected` and `actual` as public readonly fields |

### `delete()` and `del()`

Lucid builder `delete()` and its alias `del()` are physical deletes. On a fresh builder, all matching active and trashed rows are eligible regardless of the selected read mode. A builder reused after a model fetch carries any soft-delete predicate installed during that fetch into ordinary writes, including `delete()`, `update()` and `increment()`. Start a fresh builder for an intentional bulk write and supply the desired predicates. They run no model hooks, update no model timestamps, and return Lucid's write result. Use builder `softDelete()` for bulk recoverable deletion, or instance `delete()` when model hooks and save semantics are required.

```ts
// Physical deletion, even though onlyTrashed() is a read mode:
await User.onlyTrashed().whereIn('id', ids).delete()
```

The [operation chooser](#choose-an-operation) puts the warning beside common choices. See [troubleshooting](../guide/troubleshooting.md#builder-delete-or-del-removed-rows-physically) for a diagnostic and recovery path.

## Scope boundaries and query behavior

Model fetch hooks apply the soft-delete read filter to the query's model. `pojo()`, raw database queries, joined models, and embedded subqueries do not automatically receive that filter. Joins and raw queries must add their own qualified deletion predicate when needed. `withTrashed()` affects the root model query only; choose a mode inside a preload or aggregate callback for the related model. OR grouping, aliases, group-limited preloads, and builder reuse have tested behavior and limitations documented in the [scope contract](scope-contract.md).

### Relationship aggregates and existence queries

`withCount`, `withAggregate`, `has`, `whereHas`, `doesntHave`, `loadCount`, and `loadAggregate` apply the read filter to a soft-deletable related model inside the subquery. A callback's `withTrashed()` or `onlyTrashed()` changes that relation's mode without changing the parent query. A related model without the mixin is left alone.

```ts
const users = await User.query()
  .withCount('posts')
  .withCount('posts', (query) => query.withTrashed().as('all_posts'))
  .withCount('posts', (query) => query.onlyTrashed().as('trashed_posts'))
  .whereHas('posts', (query) => query.withTrashed().where('title', 'archived'))
```

The first count includes active posts, the second includes both states, and the third counts only trashed posts. The `whereHas` callback changes which related posts qualify without changing the user query's root read mode. See the [scope contract](scope-contract.md#relationship-aggregates-and-existence-queries) for coverage and edge cases.

## Caller-owned transactions and model state

Instance operations use the model's current query client. Use `instance.useTransaction(trx)` or fetch it through `User.query({ client: trx })`. Builder methods use the builder's current client; use `User.query({ client: trx })` or `User.query().useTransaction(trx)`. The package never owns the transaction boundary.

After an outer rollback, the database state is reverted but the retained model's attributes and Lucid tracking state are not rewound. For a soft delete or restore rollback, discard or refresh a still-existing instance before reuse. For a force-delete rollback, the retained instance remains `$isDeleted` and `refresh()` rejects; discard it and refetch. An after-hook error can happen after a successful SQL write, so without an enclosing caller transaction that write may already be durable. Hooks do not provide a durability boundary.

## Exports, guards, and TypeScript

The package root exports:

| Export                                                                                                              | Purpose                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `errors`                                                                                                            | Namespace with every package exception under its class name and stable `E_*` code.                                                                                                                                                                                                                                     |
| `configure`                                                                                                         | The `node ace configure` hook. Registers the provider in `adonisrc.ts` through the host's Assembler codemods; a second run changes nothing.                                                                                                                                                                            |
| `withSoftDeletes`                                                                                                   | Model mixin.                                                                                                                                                                                                                                                                                                           |
| `SoftDeletesInstance`, `SoftDeletesStatics`, `SoftDeletesConstructor`                                               | `SoftDeletesInstance`: deletion state and the added `restore()`, `restoreQuietly()`, `forceDelete()`, and `forceDeleteQuietly()` methods. `SoftDeletesStatics`: the marker, read modes and fetch hooks. `SoftDeletesConstructor<T>`: the mixed model, with the overrides for Lucid’s `delete()` and `deleteQuietly()`. |
| `SOFT_DELETES`, `hasSoftDeletes`, `SoftDeletesModel`                                                                | Symbol marker, TypeScript type guard for the mixin capability, and marker-narrowed model type. A `deletedAt` column alone does not qualify a model.                                                                                                                                                                    |
| `E_MODEL_SOFT_DELETE`, `E_MODEL_FORCE_DELETED`, `E_MODEL_NOT_PERSISTED`, `E_MODEL_UNKNOWN_DELETION_STATE`           | Named exception classes and error-code definitions.                                                                                                                                                                                                                                                                    |
| `E_NESTED_READ_MODE`                                                                                                | Named exception class and error-code definition for a read mode set in a sub-query callback.                                                                                                                                                                                                                           |
| `E_NESTED_FORCE_DELETE`                                                                                             | Named exception class and error-code definition for a force delete started inside the same instance's soft delete.                                                                                                                                                                                                     |
| `E_LIFECYCLE_WRITE_UNSUPPORTED`, `LifecycleWriteUnsupportedException`                                               | The same constructor for unsupported lifecycle writes on many-to-many and has-many-through relation builders.                                                                                                                                                                                                          |
| `E_BULK_RECEIPT_REQUIRES_TRANSACTION`, `E_BULK_RECEIPT_UNSUPPORTED`, `E_BULK_RECEIPT_DIVERGED`                      | Named receipt exception classes and error-code definitions.                                                                                                                                                                                                                                                            |
| `E_PACKAGE_VERSION_MISMATCH`                                                                                        | Named exception class and error-code definition for a model from another installed package version.                                                                                                                                                                                                                    |
| `BulkReceiptOptions`, `BulkReceipt`, `PrimaryKeyValue`, `SoftDeleteReceipt`, `RestoreReceipt`, `ForceDeleteReceipt` | Receipt option and return types for bulk lifecycle methods.                                                                                                                                                                                                                                                            |

The package also exports `./types` and `./types/*` (receipt and query-builder types), `./bindings` (`extendModelQueryBuilder`, used by the provider) and `./lucid_soft_delete_provider`.

The entry point loads the package's TypeScript module augmentations. They add `withTrashed`, `onlyTrashed`, `restore`, `softDelete`, and `forceDelete` to both `ModelQueryBuilderContract` in `@adonisjs/lucid/types/model` and `ModelQueryBuilder` in `@adonisjs/lucid/orm`; lifecycle methods include `{ receipt: true }` overloads. Lifecycle methods are typed only when the builder model has the `SOFT_DELETES` marker. At runtime, composing a model with the mixin or booting the provider registers the builder macros.

Type the values in the model map as `LucidModel` (from `@adonisjs/lucid/types/model`) so a successful check yields a `SoftDeletesModel`. The example imports `hasSoftDeletes` and `SoftDeletesModel` from the package root:

<!-- source: ../../tests/types/model_check.spec.ts#lucid_model_map -->

```ts
const modelsByName = new Map<string, LucidModel>()

function findSoftDeletesModel(name: string): SoftDeletesModel | undefined {
  const model = modelsByName.get(name)
  if (model && hasSoftDeletes(model)) {
    return model
  }
  return undefined
}
```

When the type guard returns true, it adds the marker to the existing type. A value already typed as a Lucid constructor narrows to `SoftDeletesModel`. An `unknown` value gains only the marker: `model[SOFT_DELETES]` is typed `true`, but assigning the value to `SoftDeletesModel` or calling `model.query()` does not compile. The type guard checks the explicit marker set by the mixin. A coincidental `deletedAt` column or similarly named methods do not establish the capability. The former `ModelWithSoftDeletes` augmentation is not part of this API.

## Errors

Import code-named constructors such as `E_BULK_RECEIPT_DIVERGED` directly from the package
root, or access them through its `errors` namespace. Access the descriptive classes through
`errors` as shown below. `LifecycleWriteUnsupportedException` is also a direct root export.
Each code-named constructor and its descriptive class refer to the same constructor. Use the
descriptive class as an instance type, for example `errors.BulkReceiptDivergedException`.

```ts
import { errors } from '@kevinjohn/adonisjs-lucid-soft-delete'

try {
  await user.restore()
} catch (error) {
  if (error instanceof errors.E_MODEL_UNKNOWN_DELETION_STATE) {
    await user.refresh()
    await user.restore()
  } else {
    throw error
  }
}
```

| Code or error                         | Class                                            | When it is thrown                                                                                                                                                                                                             |
| ------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E_MODEL_SOFT_DELETE`                 | `errors.ModelSoftDeleteException`                | A read mode or lifecycle builder macro is used with a model without the mixin, or the read filter or lifecycle macro needs a mapped `deletedAt` column that is missing.                                                       |
| `E_MODEL_NOT_PERSISTED`               | `errors.ModelNotPersistedException`              | Instance `delete()`, `deleteQuietly()`, `restore()`, `restoreQuietly()`, `forceDelete()`, or `forceDeleteQuietly()` is called before the model has been persisted. Persistence takes priority over force-delete intent.       |
| `E_MODEL_FORCE_DELETED`               | `errors.ModelForceDeletedException`              | `restore()` or `restoreQuietly()` is called on an instance Lucid marks as physically deleted.                                                                                                                                 |
| `E_MODEL_UNKNOWN_DELETION_STATE`      | `errors.ModelUnknownDeletionStateException`      | `restore()` or `restoreQuietly()` is called on a fetched instance whose projection omitted `deletedAt`; load the state or call `refresh()` if the row still exists.                                                           |
| `E_NESTED_READ_MODE`                  | `errors.NestedReadModeException`                 | `withTrashed()`, `onlyTrashed()` or `disableIgnore()` is called on the builder Lucid passes to a sub-query callback such as `where`, `whereIn` or `union`. Select the mode on the root or relation query.                     |
| `E_NESTED_FORCE_DELETE`               | `errors.NestedForceDeleteException`              | A `beforeDelete`, `beforeUpdate` or `beforeSave` hook of an instance's soft delete force-deletes that instance; nothing is written. Call `forceDelete()` instead of `delete()`.                                               |
| `E_LIFECYCLE_WRITE_UNSUPPORTED`       | `errors.LifecycleWriteUnsupportedException`      | A bulk lifecycle write is called on a many-to-many or has-many-through relation builder, or without receipt mode on a builder with joins, `groupBy`, `having`, unions, `limit`, `offset` or `groupLimit`.                     |
| `InvalidArgumentsException`           | `InvalidArgumentsException`                      | Rejects `null`, functions, other primitives except `undefined`, arrays, unknown own enumerable string keys, or non-boolean `receipt` values. It comes from `@adonisjs/core/exceptions`.                                       |
| `E_BULK_RECEIPT_REQUIRES_TRANSACTION` | `errors.BulkReceiptRequiresTransactionException` | Receipt mode is used without a caller-owned transaction client.                                                                                                                                                               |
| `E_BULK_RECEIPT_UNSUPPORTED`          | `errors.BulkReceiptUnsupportedException`         | Receipt mode is used with an unsupported dialect, relation builder, or query shape.                                                                                                                                           |
| `E_BULK_RECEIPT_DIVERGED`             | `errors.BulkReceiptDivergedException`            | The write changed a different number of rows than the preselect; roll back the caller's transaction.                                                                                                                          |
| `E_PACKAGE_VERSION_MISMATCH`          | `errors.PackageVersionMismatchException`         | This version's provider or `extendModelQueryBuilder` receives a query on a soft-delete model composed by another package version. It rejects before any SQL. A provider from 0.8.0 or earlier has no check; install one copy. |
| Query/hook/database error             | Depends on the underlying error                  | Propagates from Lucid, the database, or model hooks. Unique conflicts and foreign-key violations require application/schema-specific resolution. A failed PostgreSQL statement aborts its transaction until rollback.         |

See [troubleshooting](../guide/troubleshooting.md) for recovery steps for projected models, uniqueness conflicts, transactions, and builder write surprises.

## Non-goals

- No general global-scope framework; this mixin concerns `deleted_at` only.
- No cascade soft delete or restore. Child and pivot rows remain after a parent soft delete; `forceDelete()` follows the database's foreign-key and cascade rules.
- No migration generator beyond `configure` registering the provider.
- No AdonisJS 5 or 6 support.
- No `adonis-lucid-filter` compatibility promise while its available release targets older AdonisJS and Lucid peers.
