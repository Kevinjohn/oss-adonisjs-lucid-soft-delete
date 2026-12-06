# US-APP-09 — Record the rows a bulk lifecycle write changed

As an application service, I want to collect changed primary keys so bookkeeping can commit with the mutation.

**Status:** Current, source-reviewed.
**Access:** Application code using a `withSoftDeletes` model with the provider booted or the builder extension installed directly. The caller owns transaction and access policy.
**Entry:** Pass `{ receipt: true }` to a bulk lifecycle method in a caller-owned transaction.
**Documentation:** [Receipt contract](../../docs/reference/README.md#receipts).
**Source:** [src/bindings/model_query_builder.ts](../../src/bindings/model_query_builder.ts), [src/receipts.ts](../../src/receipts.ts), [receipt types](../../src/types.ts).
**Coverage:** [tests/builder_receipts.spec.ts](../../tests/builder_receipts.spec.ts), [tests/receipt_lock_wait.spec.ts](../../tests/receipt_lock_wait.spec.ts).

## Acceptance criteria

- Soft-delete, restore and force-delete receipts contain count and unordered distinct ids. Numeric, string and binary primary keys are supported. A driver bigint is returned as a string. Only soft-delete adds `deletedAt`, null for zero changes. When present, it represents the written instant in Luxon's `Settings.defaultZone` (which can differ from the Node process zone) and is truncated to the dialect's date-time precision.
- Omitting receipt or using false returns the ordinary count. Receipt mode requires a transaction and a supported query shape, including eligible has-many builders. Unsupported shapes are refused before mutation.
- PostgreSQL uses `RETURNING` rather than preselecting IDs. MySQL selects and locks IDs; SQLite selects IDs without a row lock. Both select by primary key in ascending order, with no ordering guarantee for receipts. If no IDs are selected, both return an empty receipt. Otherwise both constrain each write to a batch of up to 500 selected IDs and reject a total count mismatch with `E_BULK_RECEIPT_DIVERGED`. The caller can identify this failure with `error instanceof errors.E_BULK_RECEIPT_DIVERGED`. Database failures propagate.
- Roll back the caller-owned transaction when receipt execution throws. This includes an ordinary driver error, which may follow successful writes in earlier batches. A receipt only describes a durable write after commit.

## User flow

```mermaid
flowchart TD
    A["Begin transaction and select rows"] --> B["Request receipt"] --> C{"Mutation succeeds?"}
    C -->|No| D["Roll back"]
    C -->|Yes| E["Record changed keys"] --> F["Commit together or roll back"]
```

## Code flow

```mermaid
flowchart TD
    S["Call builder softDelete, restore or forceDelete with receipt true"] --> A["Validate options, model, dialect, transaction and query shape"] --> B{"Valid?"}
    B -->|No| C["Throw before mutation"]
    B -->|Yes| D{"softDelete in onlyTrashed mode?"}
    D -->|Yes| E["Return empty receipt"]
    D -->|No| F["Apply lifecycle selection"] --> P["executeWithReceipt resolves primary-key column or falls back to the attribute name"] --> G{"Dialect?"}
    G -->|PostgreSQL| H["Clone and execute write returning primary keys"] --> I["Return receipt"]
    G -->|MySQL or SQLite| J["Clone and select IDs in primary-key order; MySQL locks"] --> K{"Any ids?"}
    K -->|No| E
    K -->|Yes| L["Clone per batch, constrain each write to up to 500 selected IDs and sum affected counts"] --> M{"Affected count matches?"}
    M -->|No| N["Throw E_BULK_RECEIPT_DIVERGED"]
    M -->|Yes| I
    H -->|Failure| O["Propagate database error"]
    J -->|Failure| O
    L -->|Failure| O
    N --> R["Caller rolls back its transaction"]
    O --> R
```

**Code references:** [src/bindings/model_query_builder.ts](../../src/bindings/model_query_builder.ts), [src/receipts.ts](../../src/receipts.ts).
