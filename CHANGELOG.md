# Changelog

## 0.9.10 - 2027-01-02

### Changed

- Build and test with patched `minimatch` and `glob` releases. Applications never install them
  through this package, and its published code is unchanged.

## 0.9.9 - 2026-12-31

### Changed

- Document how to verify soft deletes in package and consumer test suites.

## 0.9.8 - 2026-12-29

- Remove unused components, types and styles from the example apps. The package API is unchanged.

## 0.9.7 - 2026-12-27

- Move the guides and generated API reference to Astro Starlight. The documentation build checks
  local links, assets and heading anchors in the downloadable site. The published code
  is unchanged.

## 0.9.6 - 2026-12-24

- Require Node.js 24.11.1 or later.
- State the exact Node.js floor in the setup, example and contributor guides.
- Stop shipping `SECURITY.md` in the archive. The security policy is now at `.github/SECURITY.md` in the repository.

## 0.9.5 - 2026-12-17

- Limit declaration builds to package sources, refresh development tooling, and clarify rollback and bulk lifecycle guidance.

## 0.9.4 - 2026-12-16

### Fixed

- Exclude six TypeScript declaration files for example migrations from the release archive.
  The public API and runtime behavior are unchanged.

## 0.9.3 - 2026-12-11

- Development only: run the packed consumer tests on SQLite and PostgreSQL 16 with both the floor
  and latest peer profiles. The floor installs Luxon 3.4.4, the lowest version Lucid 22 accepts,
  above this package's `^3.0.0` Luxon peer. No runtime package behavior changed.

## 0.9.2 - 2026-12-07

### Changed

- Lower the package's Luxon peer floor to `^3.0.0`, matching the APIs it uses. Lucid 22 still
  requires `^3.4.4` in a compatible host.
- Align the `tsdown` and `@poppinss/ts-exec` development dependency ranges with the suite.

## 0.9.1 - 2026-12-07

- Development only: test scripts set their environment variables with a plain shell prefix, and the
  `cross-env` dev dependency is removed. The published package is unchanged.

## 0.9.0 - 2026-12-06

This 0.x minor contains breaking changes for call shapes that already read or wrote the wrong rows.

### Changed

- **Breaking:** `withTrashed()`, `onlyTrashed()` and `disableIgnore()` reject a builder passed to a
  sub-query callback (`where`, `whereIn`, `whereExists`, `union` and the like) with
  `E_NESTED_READ_MODE`. The mode was ignored there, so `forceDelete()` could
  delete active rows.
- **Breaking:** builder `softDelete()`, `restore()` and `forceDelete()` without `{ receipt: true }` reject joins, group by, having and union with `E_LIFECYCLE_WRITE_UNSUPPORTED`. PostgreSQL and SQLite dropped the join and wrote every matching row.
- A `beforeDelete`, `beforeUpdate` or `beforeSave` hook that force-deletes the same instance during
  its soft delete now rejects with the new `E_NESTED_FORCE_DELETE` (`errors.NestedForceDeleteException`)
  before the physical delete. It used to delete the row and then reject. Force deletes from
  `afterDelete` keep working.
- Document that instance `delete()` and `restore()` act on the loaded state and follow Lucid's
  last-writer-wins save without re-checking the row, and show how to confirm a restore with a
  locked fetch inside a transaction.
- Document that Lucid's `lockForUpdate()` rejects a trashed instance with `E_MODEL_DELETED`, and
  how to lock and restore a trashed row with `withTrashed()` inside a transaction.
- **Behaviour change:** a `deletedAt` date-time column declared on the composed superclass keeps
  its options (for example `serializeAs: null`); the mixin used to replace them. An inherited
  plain `@column()` declaration becomes a date-time column that keeps its `columnName` and
  `serializeAs`.
- Query clones no longer receive a copy of Lucid's `tableAlias`; Lucid's own clones never set it.
- Describe `SoftDeleteReceipt.deletedAt` as the instant in luxon's default zone
  (`Settings.defaultZone`), not the Node process zone. The two differ when the application
  changes luxon's default zone.
- Document `disableIgnore(query)` as application API with an example, and describe only
  `ignoreDeleted()` and `ignoreDeletedPaginate()` as Lucid fetch hooks.

### Fixed

- This version's provider and `extendModelQueryBuilder` reject a model composed by another package
  version with `E_PACKAGE_VERSION_MISMATCH` instead of running the write in default mode. A
  provider from 0.8.0 or earlier cannot detect a newer model; install one copy.
- Composing a model with `withSoftDeletes` registers the query builder extensions, so relation
  sub-queries and clones keep the soft-delete filter when the provider is not registered.
- Keep the first registered copy's query builder macros when a second copy of the package
  registers, as its wrappers already were.
- Save `restore()` and `restoreQuietly()` on a model loaded trashed whose `deletedAt` was set to
  `null` in memory. They used to resolve without a write, leaving the row trashed and other edits
  unsaved.
- Refresh SQL previews of group-limited relations after a mode change when another copy of the
  package in the same process applied the scope.

## 0.8.0 - 2026-12-02

### Fixed

- Make the saved soft-delete state available in `afterDelete` hooks and skip writes when a
  projected row has already been physically deleted.
- Scope force-delete intent to each call. The `$forceDelete` hook getter is now read-only. Use
  `forceDelete()` or `forceDeleteQuietly()` to physically delete a model.
- Use the current visibility mode for reads and their pagination counts. Refresh the filter
  inside group-limited relations without duplicating it or changing another builder's query.
- Preserve the caller's query predicates when executing bulk lifecycle writes with receipts.
- Register Lucid query builder extensions together and reuse inherited wrappers in subclasses.
- Preserve the caller's limit when force-deleting through a previewed belongs-to query.

## 0.7.0 - 2026-12-01

### Changed

- Update the runnable Starter Examples and cookbook links to v0.19.0.

## 0.6.0 - 2026-11-30

### Changed

- Clarify in troubleshooting, the API reference and the receipt story that callers must roll
  back their transaction when a receipt-mode write fails. A driver error can follow successful
  writes in earlier SQLite or MySQL batches. Let the error escape a managed transaction or
  explicitly roll back a manual one.

### Fixed

- Simplify Markdown heading-anchor checking and handle escaped parentheses in link destinations.
  Add regression coverage for common headings and balanced link destinations.

## 0.5.0 - 2026-11-30

### Added

- Add `restoreQuietly()` and `forceDeleteQuietly()` instance methods for symmetry with `deleteQuietly()`.

### Fixed

- Chunk `whereIn` writes in `executeWithReceipt()` (500 IDs per chunk) on SQLite and MySQL so large bulk receipts do not exceed SQL bind-parameter limits, and avoid a non-null assertion when resolving the primary key column name.

### Changed

- Disable production migration rollbacks in the example application and starter database configurations.

- **Breaking:** Rename the `SoftDeletes` mixin to `withSoftDeletes`. In each soft-deletable model, replace `import { SoftDeletes } from '@kevinjohn/adonisjs-lucid-soft-delete'` and `compose(BaseModel, SoftDeletes)` with:

  ```ts
  import { compose } from '@adonisjs/core/helpers'
  import { BaseModel } from '@adonisjs/lucid/orm'
  import { withSoftDeletes } from '@kevinjohn/adonisjs-lucid-soft-delete'

  export default class User extends compose(BaseModel, withSoftDeletes) {}
  ```

  Use your existing base or schema class in the composition. The provider path, query macros, lifecycle methods and exported `SoftDeletes*` types keep their names.

  The old `SoftDeletes` export is removed without an alias. The `E_MODEL_SOFT_DELETE` diagnostic now names `withSoftDeletes`; its exception identity, code and status are unchanged.

- Require successful main CI for the release commit before packaging the GitHub release archive.

## 0.4.0 - 2026-11-24

### Changed

- Document calls to the mixin, guard, standalone binding, model methods and query macros with type-checked API examples.
- Expose each exception by class name and stable code in the `errors` namespace. Existing code constructors retain their identities, codes, statuses and messages. **Breaking for instance type annotations:** Replace the former type aliases with the named classes:

  | Former type                           | Replacement                                      |
  | ------------------------------------- | ------------------------------------------------ |
  | `E_MODEL_SOFT_DELETE`                 | `errors.ModelSoftDeleteException`                |
  | `E_MODEL_FORCE_DELETED`               | `errors.ModelForceDeletedException`              |
  | `E_MODEL_NOT_PERSISTED`               | `errors.ModelNotPersistedException`              |
  | `E_MODEL_UNKNOWN_DELETION_STATE`      | `errors.ModelUnknownDeletionStateException`      |
  | `E_BULK_RECEIPT_REQUIRES_TRANSACTION` | `errors.BulkReceiptRequiresTransactionException` |
  | `E_BULK_RECEIPT_UNSUPPORTED`          | `errors.BulkReceiptUnsupportedException`         |
  | `E_BULK_RECEIPT_DIVERGED`             | `errors.BulkReceiptDivergedException`            |

## 0.3.3 - 2026-11-24

- Clarify the documentation link rewriter’s registration and refresh the user story catalogue.

## 0.3.2 - 2026-11-22

### Added

- `@adonisjs/assembler` `^8.0.0` is declared as an optional peer dependency, used only by `node ace configure`.

### Changed

- **Breaking for `unknown` inputs, first shipped in 0.3.1:** `hasSoftDeletes` adds only the `SOFT_DELETES` marker to the type it receives. A value typed `unknown` no longer narrows to `SoftDeletesModel`: assigning it to `SoftDeletesModel` fails with TS2322, calling `query()` on it fails with TS2339, and `filter(hasSoftDeletes)` on an `unknown[]` no longer yields `SoftDeletesModel[]`. Values typed `LucidModel`, `LucidModel | undefined`, a generic `M extends LucidModel` or `any` still narrow to `SoftDeletesModel`. Migration: type the registry value as `LucidModel` before calling the type guard, as in the [reference example](docs/reference/README.md#exports-guards-and-typescript).
- The API starter's deleted-accounts list returns the starter kit's paginated `{ data, metadata }` shape through `serialize(Transformer.paginate(...))` instead of a bare array with `X-Total-Count`, `X-Current-Page` and `X-Last-Page` headers.

### Fixed

- The getting-started tutorial tag and the API reference version follow each release; the release gate now refuses a release whose README install commands, tutorial tag or reference version differ from the package version.
- The starter restore validators cap the account ID at 2,147,483,647, the PostgreSQL `increments` range, so a larger ID is refused with a validation error instead of reaching the database.
- The caller-owned transaction example refuses with a typed 403 exception and is tested; the API reference documents `configure`, the constructor and instance types, and that boolean primary keys are not receipt keys; troubleshooting names the read filter's mechanisms.

## 0.3.1 - 2026-11-22

- Preserve the caller’s model type when checking the soft-delete marker. Unknown values gain only the marker.

## 0.3.0 - 2026-11-21

- Document and verify the package user stories and implementation flows.

### Changed

- Starter recycle bins now validate restore identifiers, project display-only fields and paginate 25 deleted accounts with stable ordering. API consumers retain the array response and receive pagination headers; browser examples offer page navigation and preserve restore redirects.

## 0.2.1 - 2026-11-19

### Fixed

- Preserve count-mode physical deletion after previewing a single-row belongs-to query.

- Scope model reads and count-mode lifecycle writes to unaliased alternate FROM sources.
- Reject count-mode lifecycle writes with one-row belongs-to windows when the related key can match multiple rows.
- Keep count-mode belongs-to writes working when a bound equality filter is added after a SQL preview.

## 0.2.0 - 2026-11-16

### Added

- Starter UI examples: signed-in navigation to account deletion and administrator-only navigation to deleted accounts.

### Fixed

- Preserve grouped caller predicates through SQL previews, repeated reads and subsequent writes, including `withTrashed()` builders.
- Detect relation group limits from their builder structure so bound text cannot be mistaken for the window counter and normal queries are not rendered for detection.
- Qualify soft-delete filters with the current FROM alias after a builder changes aliases.
- Receipt primary-key types include binary driver values (`Uint8Array`, including Node buffers).
- Cleared lifecycle query limits, offsets and aggregate projections no longer block count or receipt writes.
- Count-mode lifecycle writes reject has-one limits, including a rendered single-row limit, because a non-unique foreign key could otherwise mutate multiple rows.
- Failed deletion of a fetched projection preserves its unknown deletion state.
- Deleting a fetched projection of an already trashed record preserves its deletion time.
- Starter examples: deleted-account administration now requires an operator-granted flag on an existing account. Public signup cannot gain access by claiming a configured email address.

### Migration notes

- In the starter examples, replace `SOFT_DELETE_ADMIN_EMAILS` with an operator-granted `users.is_soft_delete_admin` flag on an existing account. Remove the retired environment setting; public signup no longer grants administrator access by matching a configured email address.
- Deleting a fetched model projection that omitted `deletedAt` now reads the stored deletion state through the model's write client before deciding whether to write. Account for this additional read in query counts and ensure the model's client is the intended transaction client when transaction-bound behavior is required.
- Receipt IDs now include binary primary keys as `Uint8Array` values (including Node buffers), so their public type is `number | string | Uint8Array`. If a Lucid binding or application layer assumes only numbers or strings, narrow or handle the binary value at that boundary; do not discard it.

## 0.1.7 - 2026-11-08

### Added

- An Inertia Vue starter example, in `examples/starter/inertia_vue`, for the starter examples
  sandbox.

## 0.1.6 - 2026-11-07

### Fixed

- Examples: the `vendor` comment in the API and Inertia React `.gitignore` names any packed
  package, as Account Kit's examples do, so the starter examples sandbox merges the two without a
  conflict.

## 0.1.5 - 2026-11-07

### Added

- Examples: the official AdonisJS API, Hypermedia and Inertia React starters with Lucid Soft
  Delete added, in `examples/starter/`. An account deletes itself, cannot sign in afterwards, and
  an administrator from `SOFT_DELETE_ADMIN_EMAILS` lists and restores it. They feed the
  [starter examples sandbox](https://github.com/Kevinjohn/oss-adonisjs-starter-examples).

## 0.1.4 - 2026-11-06

### Changed

- Breaking: builder `softDelete()`, `restore()` and `forceDelete()` without `{ receipt: true }` reject `limit`, `offset` and has-many `groupLimit` with `E_LIFECYCLE_WRITE_UNSUPPORTED`. PostgreSQL and SQLite ignored them and wrote every matching row. The single-row limit Lucid itself leaves on a has-one or belongs-to builder is still accepted.

## 0.1.3 - 2026-11-03

### Changed

- Breaking: many-to-many and has-many-through lifecycle writes reject with `E_LIFECYCLE_WRITE_UNSUPPORTED` (was a plain `Error`).
- Breaking: malformed receipt options throw `InvalidArgumentsException` (was `TypeError`).

### Added

- `errors` namespace export and `./types` entry.

## 0.1.2 - 2026-11-03

### Changed

- Package renamed to `@kevinjohn/adonisjs-lucid-soft-delete`. Migration: reinstall from the new tarball; replace `@kevinjohn/lucid-soft-deletes` with `@kevinjohn/adonisjs-lucid-soft-delete` in imports; change the provider line in `adonisrc.ts` to `@kevinjohn/adonisjs-lucid-soft-delete/lucid_soft_delete_provider`.

## 0.1.2-alpha - 2026-11-02

### Fixed

- Soft-delete filters, group limits, subqueries, lifecycle writes and receipt selectors quote a table alias containing a literal dot, such as `users as user.rows`, as one identifier. Schema-qualified table names still keep separate identifier segments.
- The cookbook's restore-after-unique-conflict recipe treats only the intended unique constraint as a conflict, rethrows other errors, and reports both the operation failure and the index-cleanup failure. The cookbook states that its delete-then-retry policy is not atomic.
- `pnpm docs:check` resolves selected Markdown files and link targets before reading them and reports any that point outside the checkout, including through symlinks.
- `pnpm check:changed` bounds subprocess cleanup and reports a process tree it could not fully stop, runs both of its own specs when runner or planner code changes, and accepts Japa summaries with todo and expected-failure tests.

### Changed

- Shorten the README to an overview, install steps, a quick example and links. The operation chooser and non-goals move to the [API reference](docs/reference/README.md), and uniqueness and fixture guidance to the [cookbook](docs/recipes/index.md).
- Dependabot groups weekly patch updates into one pull request and holds AdonisJS minor updates for 30 days after release.

## 0.1.1-alpha - 2026-10-27

First tagged prerelease. It contains every change listed under 0.1.0-alpha, which was not tagged or released.

### Added

- `pnpm format:check` runs `prettier --check` on tracked files only. `pnpm check:changed` and CI run it before lint, typecheck and tests.

## 0.1.0-alpha - 2026-10-27 (not released)

### Added

- Builder `softDelete()`, `restore()` and `forceDelete()` accept `{ receipt: true }` inside a caller transaction and return the changed primary keys, count and (for soft deletes) the written timestamp. Count-mode returns are unchanged.
- Builder `softDelete()` and `forceDelete()` return affected counts, preserve caller predicates and transaction clients, and provide explicit bulk lifecycle writes. `onlyTrashed().forceDelete()` purges only trashed rows. Many-to-many and has-many-through relation builders reject these macros and builder `restore()` before writing.

- Document serialisation, factory state, seeder uniqueness conflicts, PostgreSQL and SQLite partial indexes, MySQL generated-column guidance, restore conflicts, and cascade boundaries.
- Manual owner release checklist.
- A recycle-bin tutorial, a task-oriented cookbook, API and query-scope references, and a troubleshooting guide. Every source-marked example is maintained code in the installed-consumer fixture, and its tests run in the packed-consumer gate.
- `pnpm docs:check` validates local Markdown links, heading and source-line anchors, and source-backed code fences. CI and `pnpm check:changed` run it.

### Changed

- Rename the package to `@kevinjohn/lucid-soft-deletes` for AdonisJS 7, Lucid 22, and Node 24.
- Start at `0.1.0-alpha` and distribute it as a GitHub prerelease tarball; it is not published to npm.
- Replace the exception import for the current AdonisJS core export. Credit to necessarylion and abdulmatinsanni for identifying the compatibility fix.
- Refresh the test and build toolchain for the supported framework versions.
- Run the runtime suite on MySQL 8.4 as well as PostgreSQL 16 and SQLite in CI.
- Define the query scope contract for model reads, relations, aliases, clones, pagination, and documented bypass operations.
- Preserve soft-delete mode across cloned model and relation builders, and group user OR predicates before applying the default or only-trashed filter.
- Document that has-many-through scopes the related target but not its joined intermediate model; provide an explicit `onQuery` recipe for scoped relation counts.
- Make instance deletion lifecycle-safe: revert failed soft-delete timestamps, skip unchanged repeated deletes, support quiet soft deletion, and restore force-delete state after errors.
- Add trashed-only builder restore with grouped predicates, alias qualification, transaction support, and affected-row counts.
- Document lifecycle hooks, package migration guidance, and Lucid group-limit internals.
- Scope relationship aggregate and existence subqueries (`withCount`, `withAggregate`, `has`, `whereHas`, `doesntHave`, `loadCount`, `loadAggregate`) to active related rows. `withTrashed()` and `onlyTrashed()` inside the callback switch the mode.
- Preserve composed model fields and instance methods in emitted mixin types; retain relation-builder receiver types after soft-delete macros.
- Export a symbol-based soft-delete capability guard, the `SoftDeletesModel` type, and dedicated exception classes from the package root.
- Verify runtime behavior with a Lucid 22 generated-schema model.

### Fixed

- Receipt lifecycle writes reject has-many `groupLimit()` and `groupOrderBy()` before cloning, preserving the unsupported limit and ordering boundary.
- Reusing a has-many relation builder for a second default-mode `forceDelete()` no longer drops the relation constraint.
- Reject instance `restore()` when a fetched model did not load `deletedAt`.
- Reject instance `restore()` on an unpersisted model instead of inserting a new row.
- Preserve the existing soft-delete filter after subclass query hooks append OR predicates. Reusing a fetched builder for physical deletion now regroups later OR predicates before its retained filter too. An AND predicate appended by a hook, or added to a builder after it ran, applies to the caller's whole OR expression rather than its last alternative.
- Drop the filter from an earlier run when an executed builder switches to `withTrashed()`, so trashed rows are returned.
