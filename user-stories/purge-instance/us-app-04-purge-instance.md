# US-APP-04 — Permanently remove an active or trashed model

As application code using a `withSoftDeletes` model, I want to permanently delete one selected active or trashed model so that its row is physically removed when application policy requires it.

**Status:** Current; source-reviewed behavior, not runtime-tested here.
**Access:** Application code; application authorization, confirmation and retention policy are host-owned.
**Entry:** Call `forceDelete()` or `forceDeleteQuietly()` on a persisted active or trashed model instance.
**Documentation:** [Instance force delete](../../docs/reference/README.md#instance-forcedelete), [quiet force delete](../../docs/reference/README.md#instance-forcedeletequietly).
**Source:** [Model force-delete methods](../../src/mixin.ts#L147-L156).
**Coverage:** [Lifecycle tests](../../tests/lifecycle.spec.ts), [override and nested intent tests](../../tests/instance_lifecycle.spec.ts).

## Acceptance criteria

- `forceDelete()` calls the model's `delete()` override with scoped force intent. `forceDeleteQuietly()` dispatches through the model's `deleteQuietly()` override. The read-only `$forceDelete` getter exposes the intent to application code in that call.
- The first mixin delete method reached for the same model in the current force-delete scope consumes that force intent. A hook on another model can inspect the outer intent. A delete the hook starts uses its own scope. The force scope ends on success or failure.
- An application override can return without delegating, in which case the package does not delete the row. The mixin rejects an unpersisted instance with `E_MODEL_NOT_PERSISTED` before selecting a physical write. Both active and trashed rows can be physically deleted. Physical deletion leaves unrelated dirty attributes unsaved and does not advance `updatedAt`. An instance already marked deleted is refused by Lucid.
- The mixin method the override calls controls hooks. Lucid runs delete hooks through `delete()`; `deleteQuietly()` skips them. The database enforces its configured constraints and cascades.
- If a hook for this same instance's soft delete calls `forceDelete()` or `forceDeleteQuietly()` before the soft-delete write completes (`beforeDelete`, `beforeUpdate` or `beforeSave`), the nested call rejects with `E_NESTED_FORCE_DELETE` before any write. A force delete started in `afterDelete` remains allowed.
- A failure propagates, including a failure from an application override before the write or from `afterDelete` after the row is gone. If a caller-owned transaction rolls back, the database row returns and the retained instance stays marked deleted.

## User flow

```mermaid
flowchart TD
    A["Application selects a model and applies its confirmation policy"] --> B["Call forceDelete() or forceDeleteQuietly()"]
    B --> CHECK{"Called inside this instance's unwritten soft-delete hook?"}
    CHECK -->|Yes| X["Receive E_NESTED_FORCE_DELETE; no write occurs"]
    CHECK -->|No| O{"Override delegates?"}
    O -->|No| N["Return without a package deletion"]
    O -->|Yes| P{"Is the model persisted?"}
    P -->|No| Q["Receive E_MODEL_NOT_PERSISTED"]
    P -->|Yes| C{"Physical delete succeeds?"}
    C -->|No| D["Receive Lucid or database failure"]
    C -->|Yes| E["Row is physically removed"]
    E --> F["A caller transaction may still roll back the database change"]
```

## Code flow

Scope: model method through Lucid physical delete and caller transaction boundary.

```mermaid
flowchart TD
    A["forceDeleteModel checks for same-instance pre-write soft-delete re-entry"] --> GATE{"Nested before the soft-delete write?"}
    GATE -->|Yes| X["Throw E_NESTED_FORCE_DELETE before any write"]
    GATE -->|No| B["Open scoped force handoff and call the model's matching delete override"]
    B -->|Override refuses| F["Close scope"]
    B -->|Override returns without delegating| N["Close scope and return without package deletion"]
    B -->|Delegates to mixin| C["deleteModel consumes the current scope handoff and checks state"]
    C -->|Unpersisted| D["Throw E_MODEL_NOT_PERSISTED"] --> F
    C -->|Persisted| P{"Which mixin method?"}
    P -->|delete| E["Inherited delete checks deleted-instance state before physical delete with hooks"] --> F
    P -->|deleteQuietly| Q["Inherited deleteQuietly checks deleted-instance state before physical delete without hooks"] --> F
    F --> G{"Call succeeded?"}
    G -->|No| H["Propagate error"]
    G -->|Yes| I{"Caller transaction rolls back later?"}
    I -->|Yes| J["Database row returns; retained instance remains deleted"]
    I -->|No| K["Row remains removed"]
```

**Code references:** [Package entry methods](../../src/mixin.ts#L122-L156), [force scope and handoff](../../src/instance_lifecycle.ts#L198-L220), [state and execution](../../src/instance_lifecycle.ts#L150-L196), [instance API contract](../../docs/reference/README.md#instance-forcedelete).
