# US-DEV-01 — Configure the provider and model support

As an application developer, I want to register the package provider, add the nullable deletion timestamp to selected tables, and compose `withSoftDeletes` into their models so that Lucid can persist deleted state and scope model reads.

**Status:** Operator; current package setup path.
**Access:** Application developer with permission to configure the app and database schema.
**Entry:** `node ace configure @kevinjohn/adonisjs-lucid-soft-delete`, then an application migration and model composition.
**Documentation:** [Getting started](../../docs/guide/getting-started.md).
**Source:** [Configure hook](../../configure.ts), [provider](../../providers/lucid_soft_delete_provider.ts), [model mixin](../../src/mixin.ts), [package-version protocol](../../src/guard.ts).
**Coverage:** [Configure tests](../../tests/configure.spec.ts), [provider tests](../../tests/provider.spec.ts).

## Acceptance criteria

- Ace configure adds the package provider to `adonisrc.ts`. Rerunning configuration keeps a single provider entry. After application startup, the provider's `boot()` imports Lucid's `ModelQueryBuilder` and calls `extendModelQueryBuilder`.
- Composing `withSoftDeletes` calls `extendModelQueryBuilder` with Lucid’s `ModelQueryBuilder`, so standalone Lucid without the provider gets the builder macros and wrappers. A custom builder class can call `extendModelQueryBuilder` from `@kevinjohn/adonisjs-lucid-soft-delete/bindings` directly.
- A soft-deletable table has a nullable timestamp column corresponding to the mixin's `deletedAt` column mapping.
- Composing `withSoftDeletes` into the model installs Lucid fetch hooks and instance lifecycle methods for that model, and registers the builder macros and wrappers once.
- Install one copy of the package per Lucid instance. This version's provider and `extendModelQueryBuilder` reject queries on a model composed by another package version with `E_PACKAGE_VERSION_MISMATCH` before SQL; a provider from `0.8.0` or earlier has no check and cannot detect a newer model.
- This package does not create application routes, authentication, authorization, migrations, or a user interface.

## User flow

```mermaid
flowchart TD
    A["Install package and Luxon"] --> S{"Host type?"}
    S -->|AdonisJS application| B["Run the Ace configure command"]
    S -->|Standalone Lucid| T["Register the builder extension"]
    T --> C
    B --> C["Add nullable deleted_at column"]
    C --> D["Compose withSoftDeletes into the Lucid model"]
    D --> E["Model operations use deletion lifecycle and query scopes"]
```

## Code flow

Scope: configure hook registers provider; provider boot extends Lucid builder; model mixin adds per-model fetch hooks.

```mermaid
flowchart TD
    A["configure command"] --> B["createCodemods"] --> C["updateRcFile and addProvider"] --> D["Provider boot on application startup"] --> E["extendModelQueryBuilder"]
    F["Developer separately composes withSoftDeletes"] --> G["Declare hooks and lifecycle methods"]
    H["Standalone caller imports extendModelQueryBuilder from package bindings"] --> E
    I["Query a model composed by another package version"] --> J["Current provider or extension checks the model protocol"] --> K{"Same package protocol?"}
    K -->|No or missing| L["Throw E_PACKAGE_VERSION_MISMATCH before SQL"]
    K -->|Yes| M["Continue with this version's query behavior"]
```

**Code references:** [configure](../../configure.ts), [provider boot](../../providers/lucid_soft_delete_provider.ts), [builder extension and version check](../../src/bindings/model_query_builder.ts), [protocol guard](../../src/guard.ts), [version-handshake tests](../../tests/guard.spec.ts), [mixin hooks](../../src/mixin.ts), [getting started](../../docs/guide/getting-started.md).
