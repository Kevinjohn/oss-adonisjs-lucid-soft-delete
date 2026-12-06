# US-APP-01 — Soft-delete a model instance

As application code using a `withSoftDeletes` model, I want to delete a persisted instance so that it disappears from ordinary model queries while remaining recoverable.

**Status:** Current; source-reviewed behavior, not runtime-tested here.
**Access:** Application code. Application authorization is not provided by this package.
**Entry:** Instance `delete()` or `deleteQuietly()`.
**Documentation:** [Instance lifecycle methods](../../docs/reference/README.md#instance-lifecycle-methods).
**Source:** [Instance delete methods](../../src/mixin.ts#L122-L128).
**Coverage:** [Model lifecycle tests](../../tests/lifecycle.spec.ts), [hook re-entry and projection tests](../../tests/instance_lifecycle.spec.ts).

## Acceptance criteria

- On a persisted, active instance, `delete()` saves a local deletion timestamp through Lucid's normal save path. `deleteQuietly()` sets the same timestamp through `saveQuietly()`. Either save persists other dirty model attributes and applies configured automatic timestamps and column preparation.
- `delete()` runs `beforeDelete`, the update and save hooks, then `afterDelete`. Application `afterDelete` hooks see the saved timestamp while the instance remains restorable. `deleteQuietly()` skips model hooks.
- An unsaved instance rejects with `E_MODEL_NOT_PERSISTED`. A trashed instance with unchanged `deletedAt` skips the write, preserving any other dirty attributes in memory. A dirty deletion timestamp triggers a new soft-delete save. Lucid rejects an already physically deleted instance.
- If a fetched model omitted `deletedAt`, the delete reads the mapped column by persisted primary key on the instance write client. A stored timestamp skips the write. A missing row skips the write and marks the instance physically deleted. Both outcomes preserve unrelated dirty attributes.
- A write or hook failure propagates. The old in-memory timestamp is restored only if Lucid has yet to hydrate the saved originals. An enclosing transaction can still roll back a completed write.
- If a `beforeDelete`, `beforeUpdate` or `beforeSave` hook calls `forceDelete()` or `forceDeleteQuietly()` on this same instance before its soft-delete write completes, the nested physical delete rejects with `E_NESTED_FORCE_DELETE` before any write. Call the physical-delete method directly instead of starting it inside the soft-delete hooks.

## User flow

```mermaid
flowchart TD
    A["Call delete or deleteQuietly"] --> B{"Persisted?"}
    B -->|No| C["Receive E_MODEL_NOT_PERSISTED"]
    B -->|Yes| D{"What is the deletion state?"}
    D -->|Already known to be physically deleted| F["Receive Lucid's deleted-instance error"]
    D -->|Trashed with unchanged deletedAt| E["Return without writing"]
    D -->|Projected row is now missing| J["Return with the instance marked physically deleted"]
    D -->|Soft-delete write required| G["Save deletedAt with the selected hook behavior"]
    G -->|A before hook force-deletes this instance| K["Receive E_NESTED_FORCE_DELETE; no write occurs"]
    G -->|Failure| H["Receive error"]
    G -->|Success| I["Ordinary fetches omit the row while it remains trashed"]
```

## Code flow

Scope: instance call through Lucid save; application route and authorization are outside the package boundary.

```mermaid
flowchart TD
    A["delete or deleteQuietly"] --> B["deleteModel resolves instance state and any projection"]
    B -->|Unpersisted| D["Throw E_MODEL_NOT_PERSISTED"]
    B -->|Force-deleted state| E["Delegate to Lucid's deleted-instance guard"]
    B -->|Trashed with unchanged deletedAt| F["Return without writing"]
    B -->|Projected row is missing| M["Set $isDeleted and return"]
    B -->|Active or dirty deletion timestamp| G{"Quiet?"}
    G -->|Yes| H["persistDeletedAt sets the timestamp and saves dirty attributes via saveQuietly"] --> I["Return or propagate error"]
    G -->|No| J["Install the first afterDelete handler and call the inherited delete"]
    J --> K["Lucid beforeDelete hooks"] --> Q{"Hook force-deletes this instance before the soft-delete write?"}
    Q -->|Yes| R["Throw E_NESTED_FORCE_DELETE before any write"] --> I
    Q -->|No| S["Adapter saveSoftDelete sets the timestamp and saves dirty attributes"] --> L["Normalize $isDeleted before application afterDelete hooks"] --> I
    J -->|Failure| I
    K -->|Failure| I
```

**Code references:** [State and projection decisions](../../src/instance_lifecycle.ts#L133-L167), [soft save and hook order](../../src/instance_lifecycle.ts#L110-L131), [execution branches](../../src/instance_lifecycle.ts#L169-L196), [instance API contract](../../docs/reference/README.md#delete).
