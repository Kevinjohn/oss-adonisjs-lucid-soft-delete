# US-APP-02 — Select active, all, or deleted models

As application code using a `withSoftDeletes` model, I want to query active rows or explicitly include deleted rows so that ordinary reads stay clean while recovery workflows can inspect the recycle bin.

**Status:** Current; source-reviewed behavior, not runtime-tested here.
**Access:** Application code. The host application owns access policy. To reload an existing model by its primary key, see [refresh an instance](../integration/us-app-13-refresh-instance.md). Builder `withTrashed()`/`onlyTrashed()` and the read filter on relation subqueries come from `extendModelQueryBuilder`, which composing the model with `withSoftDeletes` calls and the provider calls at boot. A cloned query keeps its read mode, and predicates a later fetch hook adds are regrouped with the read filter, with or without the provider.
**Entry:** Model queries, model static `withTrashed()` or `onlyTrashed()`, or the matching builder methods. `Model.disableIgnore(existingQuery)` switches an already-created query to include active and deleted rows.
**Documentation:** [Read modes](../../docs/reference/README.md#read-modes), [scope-contract.md](../../docs/reference/scope-contract.md).
**Source:** [withSoftDeletes hooks and read modes](../../src/mixin.ts), [src/scope.ts](../../src/scope.ts).
**Coverage:** [read filter tests](../../tests/scope.spec.ts), [bypass tests](../../tests/scope_bypass.spec.ts), [relation tests](../../tests/scope_relations.spec.ts).

## Acceptance criteria

- `ModelWithSoftDeletes.ignoreDeleted()` is called by Lucid's `beforeFind` and `beforeFetch` hooks and delegates to `applyScope()`.
- Default mode applies a qualified `whereNull(deletedAtColumn)` filter; `withTrashed()` removes the filter; `onlyTrashed()` applies `whereNotNull(deletedAtColumn)`.
- `Model.disableIgnore(query)` returns the supplied query with both active and deleted rows included. Use it when the application already has a builder; `withTrashed()` starts a new query in the same mode.
- `ignoreDeletedPaginate()` makes the count query follow the page query’s live mode unless the count query already has an explicit mode, then applies its read filter.
- Relation counts, aggregates and existence queries (`withCount`, `withAggregate`, `has`, `whereHas` and variants) automatically apply, once the builder extension is installed, the related model’s read filter even without fetch hooks. Each related model query uses its own mode; callers set `withTrashed()` or `onlyTrashed()` in that relation callback when needed.
- Fetch paths that bypass model hooks, including fresh `pojo()` builders, raw queries and manually joined tables, need explicit predicates; a reused `pojo()` builder can retain an installed read filter. The read filter does not cover arbitrary joined or subquery tables.
- Reads installing a deleted-row predicate require a mapped `deletedAt` column or reject with `E_MODEL_SOFT_DELETE`; `withTrashed()` bypasses that mapping check.
- `withTrashed()`, `onlyTrashed()` or `disableIgnore()` called on the child builder Lucid supplies to a sub-query callback (`where`, `whereIn`, `whereExists`, `union` and similar) rejects with `E_NESTED_READ_MODE`. Select the mode on the root or relation query instead; the nested builder has no parent mode state, so the requested mode would otherwise be ignored.

## User flow

```mermaid
flowchart TD
    A["Query model"] --> B{"Read mode?"}
    B -->|Default| C["See matching active rows"]
    B -->|withTrashed or disableIgnore| D["See matching active and deleted rows"]
    B -->|onlyTrashed| E["See matching deleted rows"]
    B -->|Mode selected inside a sub-query callback| I["Receive E_NESTED_READ_MODE; select the mode on the root or relation query"]
    F["Choose a related read or aggregate"] --> G["Choose its independent mode"] --> H["See related results in that mode"]
```

## Code flow

Scope: Lucid model fetch hooks and the relation subquery read filter through query predicate construction; POJO, raw and joined-table behavior is outside the hook.

```mermaid
flowchart TD
    S["Model.query() or an existing model query builder"] --> M0{"Select a read mode?"}
    M0 -->|No; use default| A["Fetch model query"]
    M0 -->|Yes| N{"Is this a Lucid child query?"}
    N -->|Yes| X["Throw E_NESTED_READ_MODE before setting mode"]
    N -->|No| R0["withTrashed, onlyTrashed, or disableIgnore(query) records mode"] --> A
    A --> B["beforeFind or beforeFetch invokes ignoreDeleted"] --> C["applyScope"]
    D["Paginate"] --> E["ignoreDeletedPaginate inherits page mode unless count has an explicit mode, then calls ignoreDeleted"] --> C
    F["Related aggregate or existence subquery"] --> R1{"Non-child relation subquery for a marked model?"}
    R1 -->|Yes| G["Wrapped applyWhere invokes applySubQueryScope"]
    R1 -->|No| J
    C --> H{"Read mode?"}
    G --> H
    H -->|with, including disableIgnore| I["Skip the package read filter"] --> J["Hand off to Lucid applyWhere and query execution"]
    H -->|default or only| K{"Mapped deletion column?"}
    K -->|No| L["Throw E_MODEL_SOFT_DELETE"]
    K -->|Yes| M1["Add qualified null or not-null predicate, inside the inner query for grouped model fetches"] --> J
```

**Code references:** [hooks and read-mode constructors](../../src/mixin.ts), [applyScope](../../src/scope.ts), [src/sub_query_scope.ts](../../src/sub_query_scope.ts), [builder extension and macros](../../src/bindings/model_query_builder.ts), [provider](../../providers/lucid_soft_delete_provider.ts), [scope-contract.md](../../docs/reference/scope-contract.md), [read filter bypass tests](../../tests/scope_bypass.spec.ts).
