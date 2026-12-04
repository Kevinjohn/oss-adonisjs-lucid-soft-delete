# Lucid internals this package depends on

These notes are for contributors. They name the Lucid 22 internals the scope relies on, where each lives, and which tests cover it. Update the file references when the Lucid pin changes.

## Public entry points and reference coverage

The `exports` map in [package.json](../../package.json) defines supported imports. Generated API
routes below are relative to the documentation site's base; run `pnpm docs:api` to regenerate
their Markdown sources under `docs/reference/api/`.

| Public subpath                 | Source                                    | Reference coverage                                                                                                                                          |
| ------------------------------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| package root                   | `index.ts`                                | `reference/api/index/index`: mixin, capability guard, error aliases and receipt types through root reexports                                                |
| `./types`                      | `src/types.ts`                            | Type barrel; its receipt and mixin types are documented through root reexports; no separate TypeDoc entry is needed                                         |
| `./types/*`                    | `src/types/*.ts`                          | Current files are `index` (a compatibility re-export) and `querybuilder`; Lucid declaration augmentation is at `reference/api/src/types/querybuilder/index` |
| `./bindings`                   | `src/bindings/model_query_builder.ts`     | `reference/api/src/bindings/model_query_builder/index`                                                                                                      |
| `./lucid_soft_delete_provider` | `providers/lucid_soft_delete_provider.ts` | `reference/api/providers/lucid_soft_delete_provider/index`                                                                                                  |

`configure.ts` also has a generated page at `reference/api/configure/index` and is reexported
from the root. It is not a separate declared package subpath. Use the authored
[scope contract](../reference/scope-contract.md) for supported query behavior and boundaries.

TypeDoc fails on warnings and validates export reachability, links, rewritten links and merge
annotations. `validation.notDocumented` is disabled; the configured reflection-kind list does
not turn missing comments into an error. Keep this local policy explicit when comparing it
with the stricter Account Kit policy. Comments should explain mutation scope, transaction
ownership, hooks and compatibility where those contracts need explanation. Generated API pages
suppress source edit links; authored guides retain them.

## Deliberate compatibility differences

The package root exports the `E_*` constructors, `LifecycleWriteUnsupportedException` and the
`errors` namespace. The namespace exposes all descriptive exception classes alongside their
code-named aliases. Keep those imports stable. The `./types/*` wildcard remains a supported
declaration entry point. Add an alias only for a concrete compatibility need.

The provider owns the Lucid query-builder type declarations and installs the macros during boot.
`withSoftDeletes()` installs the same macros and wrappers when a model composes the mixin.
The `./types/querybuilder` subpath forwards the declarations for consumers, including standalone
`./bindings` imports.

Preserve public error message wording and punctuation when making style changes. Preserve
upstream credit, per-file copyright notices and license text; inherited header phrasing does
not justify rewriting legal attribution.

## Instance deletion

Lucid's `BaseModel.delete()` sets `$isDeleted` after the adapter returns and immediately runs the
`after:delete` hooks. The mixin preserves inherited delete overrides and uses the public hook map
from `Model.$hooks.all()` to place its scoped state reset before application hooks. The reset is
armed only after the soft-delete save succeeds. The [instance lifecycle tests](../../tests/instance_lifecycle.spec.ts)
cover inherited overrides, hook re-entry and force-delete intent.

## Query implementation

Lucid 22 clones model query builders through `ModelQueryBuilder.clone()` and calls the protected
`applyQueryFlags()` method on the clone (`node_modules/@adonisjs/lucid/build/src/orm/query_builder/index.js`).
`extendModelQueryBuilder()` wraps that method to preserve the soft-delete mode; both
`withSoftDeletes()` and the provider call it, and a second call changes nothing. The same
registration wraps
`ModelQueryBuilder.prototype.applyWhere()`. A subclass reuses inherited wrappers, and registration
restores the original prototype properties if either a wrapper or macro fails to install.
The first package copy to register keeps both its wrappers and its macros; a later copy skips
every property that carries the global marker.
For relation subqueries on models with the mixin, the wrapper adds the soft-delete filter before
Lucid flushes the where stack. Every way Lucid renders a sub-query
(`toKnex()` for `select` and `whereExists`, `toSQL()` for `has` with an operator) passes through
`applyWhere()` after `prepare()` has added the relation constraint. These are the package's two
Lucid prototype wrappers; `tests/scope_aggregates.spec.ts` and `tests/scope_bypass.spec.ts`
cover the second. They are distinct from the model fetch hooks (`beforeFind`, `beforeFetch`,
`beforePaginate` in `src/mixin.ts`), which apply the read filter to model reads, and from the
builder macros (`withTrashed`, `onlyTrashed`, `restore`, `softDelete`, `forceDelete`) that
`src/bindings/model_query_builder.ts` registers.

The default and only-trashed scopes, and builder `restore()`, rewrite Lucid's internal `whereStack`
into one where group and call its `getWrappingMethod()` to rebuild the caller's groups. Lucid's
`applyWhere()` shifts the first predicate off every group when it holds several groups
(`node_modules/@adonisjs/lucid/build/src/database/query_builder/chainable.js:58-76` on 22.4.2), so a
builder that runs twice would otherwise lose the caller's predicates. The `applyWhere()` wrapper
also groups an opted-in builder's multiple caller groups before its first render, including
`withTrashed()` builders with no scope node. One group keeps them. A Lucid
change to `whereStack`, `applyWhere()` or `getWrappingMethod()` can break the scope;
`tests/scope.spec.ts` and `tests/builder_restore.spec.ts` cover it.

For group-limited has-many, many-to-many and has-many-through relations, Lucid builds a
`row_number()` subquery named `adonis_group_limit_counter` (`orm/relations/has_many/query_builder.js`,
`orm/relations/many_to_many/query_builder.js` and `orm/relations/has_many_through/query_builder.js`;
`tests/group_limit.spec.ts` covers all three). The soft-delete filter must be added to the inner
Knex builder at `query.knexQuery._single.table` so deleted rows do not consume each parent's limit.
Knex builders own the selected mode. A fresh outer builder inherits the mode from the inner
builder unless the outer builder has a mode of its own. The scope uses a copy of the inner query
to apply the predicate so that clones of the outer query can change modes independently.
The copy carries its source builder and mode under the global
`Symbol.for('@kevinjohn/adonisjs-lucid-soft-delete/group-limit-scope')` key, so another copy of
the package in the same process refreshes it after a mode change.
The scope reads the inner builder's table alias when qualifying `deletedAt`.
The package detects that path from the inner builder's raw window projection, without rendering a
clone or matching bound data. This depends on Lucid/Knex internals and is covered by group-limit tests.

On Lucid 22.4.2, the tested has-many and many-to-many group-limit paths group callback OR conditions
before the relation key and soft-delete filter. Builder `restore()` does not support a prior
`returning()` clause.

The `applyWhere()` wrapper installs relation subquery scope after Lucid prepares relation
constraints. Other non-child builders replay an installed read scope using the current mode,
including any changes made by later hooks or to a reused builder. In `withTrashed()` mode the
where stack retains a read scope marker without a SQL predicate. `clearWhere()` removes the
marker. Ordinary Lucid updates and physical deletes keep the scope installed by the fetch hook.
SQL previews use the current read mode and leave that stored scope intact. The paginate count
inherits the main query’s mode when executed, after `beforeFetch` runs. A mode set directly
on the count builder in `beforePaginate` takes precedence.

Builder `softDelete()` writes the mapped column with `DateTime.local()` formatted using the
query client's dialect date-time format. Like builder `restore()`, it bypasses custom column
preparation and instance hooks and leaves `updatedAt` unchanged. Each macro replaces earlier
scope nodes while preserving caller predicates. Receipt mode applies these changes to a clone.
`forceDelete()` groups the caller's predicates in
default/with mode and replaces the earlier scope with `whereNotNull` in only mode. Any builder the
package has grouped is regrouped on every `applyWhere()`.

Lucid's `returning()` is gated by `dialect.supportsReturningStatement` (true for `pg`, `oracle`, `mssql` and `red_shift` dialects; this package branches on `dialect === 'postgres'`). Knex 3.3.0 compiles `RETURNING` for SQLite `UPDATE` but not `DELETE`, so SQLite uses the select-then-write path. The preselect sets `knexQuery._method = 'select'` and calls `pojo()` on a clone. `knexQuery.client.transacting` is the same transaction test that `QueryRunner.isInTransaction()` uses. mysql2's default `FOUND_ROWS` flag makes `affectedRows` a matched-row count, which equals the changed-row count only because the lifecycle filter guarantees a value change.

Receipt validation also checks Lucid's deferred `groupConstraints` before cloning. Has-many
`groupLimit()` and `groupOrderBy()` do not populate the Knex limit/ordering fields until execution,
and Lucid's relation-builder clones omit them. Rejecting either constraint prevents a receipt write
from silently widening its target selection.

Count-mode writes first reject the Knex `join`, `group`, `having` and `union` statement
groupings, which Knex drops or rewrites per dialect in an update or delete. They then read the
same `groupConstraints` and the Knex `_single.limit` and `_single.offset` fields.
`HasOneQueryBuilder.applyConstraints()` and `BelongsToQueryBuilder.applyConstraints()` add
`limit(1)` for select actions only, so a builder rendered with `toSQL()` before the write carries
that limit. The guard accepts a limit of exactly `1` on a single-parent belongs-to builder when
the relation's `localKey` is the related model's primary key and its FROM is the model table.
Once Lucid has applied the relation constraint, the guard checks the retained where groups for
a required equality on that key.
`forceDelete()` clears an accepted limit on a clone that retains the transaction and relation
constraints.
A custom related key or a has-one foreign key may match multiple rows. Covered by
`tests/builder_restore.spec.ts`.

The lifecycle macros and builder `restore()` reject many-to-many and has-many-through relation
builders before writing. Lucid's `ManyToManyQueryBuilder.applyConstraints()` changes the target
to the pivot table for update and delete actions, which would mutate pivot rows instead of
related models. `HasManyThroughQueryBuilder.applyConstraints()` filters update and delete
actions with `whereIn(key, select * from through)`, which the database rejects. Has-many builders
retain their normal relation constraint. As with builder `restore()`, a prior `returning()`
clause is unsupported.
