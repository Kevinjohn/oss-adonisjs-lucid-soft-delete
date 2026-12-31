# Decision gaps

The accepted implementation and compatibility decisions are recorded in [maintainer decisions](../docs/maintainers/decisions.md). Public lifecycle behavior is described in the [API reference](../docs/reference/README.md); read boundaries and query paths that bypass model hooks are detailed in the [scope contract](../docs/reference/scope-contract.md), especially [paths that bypass model fetch hooks](../docs/reference/scope-contract.md#paths-that-bypass-model-fetch-hooks).

Applications own the end-user interface, authorization, tenant isolation, retention and cascade rules described in the [scope contract](../docs/reference/scope-contract.md#model-fetches-and-builder-lifecycle).

At the [reviewed baseline](REFERENCE.md#source-baseline-and-scope), the four embedded starters each expose account deletion, a paginated deleted-account list and single-account restoration. API responses, Edge views and Inertia pages have their own source and coverage links. The [recycle-bin tutorial](../examples/app/app/services/recycle_bin.ts) composes the query and instance operations, selecting only trashed rows before purge.

## Prior catalogue refresh at d6d3d626

The previous source-reviewed revision was `81363c15bfacbeab4c6b8bc30f47f15752871a66`. All 28 stories carry forward to the [current source](README.md), including US-DEMO-14.

- **GAP-01 — Refresh after force-delete rollback: fixed in the guides.** Lucid refuses an instance marked physically deleted even if an outer rollback restores its row. The [scope contract](../docs/reference/scope-contract.md#model-fetches-and-builder-lifecycle) and [troubleshooting guide](../docs/guide/troubleshooting.md) now give the same discard-and-refetch recovery as [US-APP-13](integration/us-app-13-refresh-instance.md) and [US-APP-11](integration/us-app-11-transaction.md). [Rollback evidence](../tests/transactions.spec.ts#L73).
- **Bulk writes and qualified reads: retained.** [Bulk write validation](../src/bindings/model_query_builder.ts) reuses the configured column after checking model support. [Table qualification](../src/table_reference.ts) returns ordinary references earlier and preserves dotted-alias handling. The package's public operations, write ordering and receipt rules carry forward.

## Catalogue refresh at v0.9.8

- The full check command now rejects an empty selected test set, skipped tests and pending tests. [US-OPS-01](operations/us-ops-01-verify-package.md) records this existing maintainer journey and the full-profile database and consumer checks. The enforcement and regression evidence are [the Japa runner](../bin/test.ts), [runner tests](../tests/tooling/test_runner.spec.ts), [check profile](../bin/check_profiles.ts) and [maintainer verification guide](../docs/maintainers/verification.md).
- No product decision mismatch or missing package lifecycle action was found against the v0.9.8 source. The added story documents package verification; it does not claim that a verification run occurred.
