# US-APP-03 — Restore a soft-deleted model

As application code using a `withSoftDeletes` model, I want to clear a deleted model's timestamp so that ordinary queries can find it again.

**Status:** Current; source-reviewed behavior, not runtime-tested here.
**Access:** Application code. The host application owns authorization and conflict handling.
**Entry:** Fetch using `withTrashed()` or `onlyTrashed()`, then call instance `restore()` or `restoreQuietly()`.
**Documentation:** [Instance restore](../../docs/reference/README.md#restore), [quiet restoration](../../docs/reference/README.md#restorequietly).
**Source:** [Model restore](../../src/mixin.ts).
**Coverage:** [Instance lifecycle tests](../../tests/lifecycle.spec.ts).

## Acceptance criteria

- Both restore methods require a persisted model. It rejects with `E_MODEL_NOT_PERSISTED` when unsaved and `E_MODEL_FORCE_DELETED` when Lucid marks the instance physically deleted.
- A persisted non-local model whose loaded attributes omit `deletedAt` is rejected with `E_MODEL_UNKNOWN_DELETION_STATE`; load the column or [refresh the instance](../integration/us-app-13-refresh-instance.md) before attempting restoration.
- An active instance is returned without a write. A trashed instance sets `deletedAt` to `null` through `persistDeletedAt()`. If its loaded or saved original `deletedAt` was non-null, the restore still writes even when application code already set the in-memory property to `null`; this includes a fetched projection loaded without `deletedAt` whose in-memory clear is pending. A locally created instance that was never trashed (its `deletedAt` was never set or saved) stays a no-op. `restore()` uses `save()` and runs Lucid save hooks. `restoreQuietly()` uses `saveQuietly()` and skips model hooks. Both return the same instance. A restore save also persists other dirty attributes and applies configured automatic timestamps and column preparation. An active no-op leaves dirty attributes unsaved.
- On write or hook failure, the error propagates; the previous timestamp is reinstated only if Lucid's saved-original state has not advanced. A post-write hook can fail after the restoration was written. A caller rollback does not rewind the retained model instance, so discard or refresh it before reuse.
- A unique constraint conflict can prevent restoration when an active row already owns a unique value; resolve the conflict before retrying.

## User flow

```mermaid
flowchart TD
    A["Fetch a model with trashed rows included"] --> B["Call restore() or restoreQuietly()"]
    B --> C{"Known persisted deletion state?"}
    C -->|No| D["Receive the specific state error"]
    C -->|Yes and active| E["Return unchanged"]
    C -->|Yes; previously trashed even if deletedAt is now null in memory| F["Save deletedAt as null along with other dirty attributes"]
    F --> G{"Write succeeds?"}
    G -->|No| H["Resolve error or uniqueness conflict; reload before retry"]
    G -->|Yes| I["Ordinary model queries can find the row"]
```

## Code flow

Scope: instance restore through Lucid save; outer transaction lifecycle remains caller-owned.

```mermaid
flowchart TD
    A["restore() or restoreQuietly()"] --> P["restoreModel with skipHooks false or true"] --> B{"Persisted, not physically deleted, state loaded?"}
    B -->|No| C["Throw E_MODEL_NOT_PERSISTED, E_MODEL_FORCE_DELETED, or E_MODEL_UNKNOWN_DELETION_STATE"]
    B -->|Yes| D{"Resolved deletion state?"}
    D -->|Active and never trashed| E["Return this without saving dirty attributes"]
    D -->|Trashed or restore pending from a previously non-null original| F["persistDeletedAt sets deletedAt to null; Lucid saves dirty attributes"]
    F --> S{"Skip hooks?"}
    S -->|No| G["model.save()"] --> H
    S -->|Yes| Q["model.saveQuietly()"] --> H{"Write or hook error?"}
    H -->|Yes| I["Restore prior value only if $original is unchanged; rethrow"]
    H -->|No| J["Return restored model"]
```

**Code references:** [restore and persistDeletedAt](../../src/instance_lifecycle.ts), [restore contract](../../docs/reference/README.md#restore), [lifecycle tests](../../tests/lifecycle.spec.ts).
