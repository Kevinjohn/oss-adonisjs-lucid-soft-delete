# User story format and maintenance guide

Copy the complete example below into a stable story path such as `user-stories/soft-delete-instance/us-app-01-soft-delete-instance.md`. Its `../../` source links are relative to that copied story path. Replace its sample content with source-backed facts; keep this guide self-contained when copied to another repository.

A story records one meaningful action and why it matters. Use actual roles, entry controls, API or command names, and current source behavior. Keep product contracts in the authoritative decision record, instructions in guides, and runnable scenarios in tests.

## Story example

````markdown
# US-APP-01 — Soft-delete a model instance

As application code using a `withSoftDeletes` model, I want to delete a persisted instance so that it disappears from ordinary model queries while remaining recoverable.

**Status:** Current; source-reviewed behavior, not runtime-tested here.
**Access:** Application code. Application authorization is not provided by this package.
**Entry:** Instance `delete()` or `deleteQuietly()`.
**Documentation:** [Instance lifecycle methods](../../docs/reference/README.md#instance-lifecycle-methods).
**Source:** [Instance delete methods](../../src/mixin.ts#L122-L128).
**Coverage:** [Model lifecycle tests](../../tests/lifecycle.spec.ts), [hook re-entry and projection tests](../../tests/instance_lifecycle.spec.ts).

## Acceptance criteria

- On a persisted, active instance, `delete()` saves a local deletion timestamp through Lucid's normal save path. `deleteQuietly()` sets the same timestamp through `saveQuietly()`.
- `delete()` runs `beforeDelete`, the update and save hooks, then `afterDelete`. Application `afterDelete` hooks see the saved timestamp while the instance remains restorable. `deleteQuietly()` skips model hooks.
- An unsaved instance rejects with `E_MODEL_NOT_PERSISTED`. A clean trashed instance skips the write. Lucid rejects an already physically deleted instance.
- If a fetched model omitted `deletedAt`, the delete reads the mapped column by persisted primary key on the instance write client. A stored timestamp skips the write. A missing row skips the write and marks the instance physically deleted. Both outcomes preserve unrelated dirty attributes.
- A write or hook failure propagates. The old in-memory timestamp is restored only if Lucid has yet to hydrate the saved originals. An enclosing transaction can still roll back a completed write.

## User flow

```mermaid
flowchart TD
    A["Call delete or deleteQuietly"] --> B{"Persisted?"}
    B -->|No| C["Receive E_MODEL_NOT_PERSISTED"]
    B -->|Yes| D{"What is the deletion state?"}
    D -->|Already known to be physically deleted| F["Receive Lucid's deleted-instance error"]
    D -->|Trashed and unchanged| E["Return without writing"]
    D -->|Projected row is now missing| J["Return with the instance marked physically deleted"]
    D -->|Soft-delete write required| G["Save deletedAt with the selected hook behavior"]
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
    B -->|Trashed and unchanged| F["Return without writing"]
    B -->|Projected row is missing| M["Set $isDeleted and return"]
    B -->|Soft| G{"Quiet?"}
    G -->|Yes| H["persistDeletedAt calls saveQuietly"] --> I["Return or propagate error"]
    G -->|No| J["Install the first afterDelete handler and call the inherited delete"]
    J --> K["Lucid beforeDelete and adapter; saveSoftDelete calls save"]
    K --> L["Normalize $isDeleted before application afterDelete hooks"] --> I
    J -->|Failure| I
    K -->|Failure| I
```

**Code references:** [State and projection decisions](../../src/instance_lifecycle.ts#L133-L167), [soft save and hook order](../../src/instance_lifecycle.ts#L110-L131), [execution branches](../../src/instance_lifecycle.ts#L169-L196), [instance API contract](../../docs/reference/README.md#delete).
````

## Actions with input fields

For an action with a form or configurable API inputs, use the following table. Replace the placeholders with real labels or parameter names; a library API is not evidence of a browser control.

```markdown
| Field or input             | Control or API parameter | Required/default/conditions                                                                      |
| -------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------ |
| [Exact label or parameter] | [Actual control/type]    | [Required/optional, default, limits, options, dependent choices, visibility and read-only state] |
```

## Actions without input fields

For actions without form input, use concise controls and observable results instead of an empty field table. For example:

```markdown
## Acceptance criteria

- **restore()** returns an active persisted model unchanged without saving dirty fields.
```

Use real visible controls and behavior. Include confirmation controls and relevant cancellation, refusal, and failure outcomes when they affect the action.

## Writing and maintenance rules

- Use one story per meaningful outcome. An inseparable set of controls may share a story;
  independently useful actions deserve their own. Create and edit are distinct actions.
  Keep inputs, decisions and recovery focused on that one action; do not create stories for its
  internal guards, helpers or technical variants.
  When splitting, preserve the original ID/path for one outcome and give the other the next unused
  ID; update catalogue references and counts together.
- Include every relevant field, including conditional and read-only fields. Record exact labels,
  required/optional state, defaults, limits, available options and dependent choices. For dynamic
  choices, describe their source and filtering rules rather than listing transient data.
- Edit forms include current-value prefills. API/library/CLI actions document real argument names,
  required values, omission/null defaults, flag/prompt behavior and limits. Verify what callbacks
  receive before assigning host policy to them.
- Move repeated or lengthy field lists, technical schemas and protocol details to one cohesive
  repository guide/reference with a direct section link. Keep relevant controls, outcomes and
  action-specific differences clear locally; do not make readers chase several links for a form.
- Keep acceptance criteria concise and observable. Avoid detailed test scripts and exhaustive
  backend guarantees; keep those in tests and the authoritative decision record.
- Keep identifiers and filenames stable. Add the next unused identifier within the area. Retain
  intent and mark availability when a feature disappears, unless retirement is explicitly authorized.
- Use the availability definitions below. Explain unavailable entries and identify historical or
  intended controls clearly. Retention does not promise restoration or authorize new functionality.
  State opt-in capabilities and required hooks; trace account-state and permission requirements
  for this operation instead of copying them from a neighboring action.
- An optional **Coverage:** test link identifies supporting tests; it does not claim they were run.
  Keep runtime results separate from source-reviewed availability.
- Verify source rather than inheriting stale copy. Update the index (README.md), coverage matrix
  (COVERAGE.md), shared reference (REFERENCE.md) and decision gaps (GAPS.md) alongside affected stories.
  Adapt these names to the repository's established equivalents.
- Reconcile copied examples in TEMPLATE.md too. Close review findings with source evidence for
  each correction; green checks alone do not establish that an inaccurate claim is fixed.
- Record differences between agreed targets and current implementation in the gaps record without
  silently changing either. “New” in the coverage matrix means newly documented, not newly implemented.

## Availability definitions

| Status   | Meaning                                                                 |
| -------- | ----------------------------------------------------------------------- |
| Current  | Exposed, subject to stated roles, configuration and conditions          |
| Hidden   | Implementation remains but its ordinary entry or trigger is unavailable |
| Removed  | Historical capability has no current product entry                      |
| Demo     | Available only in the specified demo context                            |
| Operator | Installation, hosting or recovery outside the ordinary application UI   |
| Planned  | Agreed target without an ordinary implemented journey                   |

Read Status with Access and Entry. A configured feature switch is a condition, not proof of removal.
Current describes availability, not a browser test result. Preserve equivalent repository status
semantics and explain their mapping where an established scheme differs.

## Diagram conventions

- Every story has User flow and Code flow sections, each containing a Mermaid flowchart. The first
  uses screens, actions, decisions and outcomes a person understands; the second names the actual
  implementation. Link supporting files under Code references.
- Keep diagrams focused on the action. Include meaningful choices, cancellation, refusal, failure
  and recovery where they affect the journey; avoid repeating every validation or security rule.
  Use the owning handler/service/transaction as the default code-flow unit. Group routine field/proof
  validation into one boundary with one refusal path; field rules stay in criteria or a reference.
  Expand only for materially different access, persisted effects, commit/consumption or recovery.
  Preserve material ordering without making a node for each field, message or helper.
- Trace producers and consumers: entry, handler, state or service, persistence where applicable
  and resulting UI. A retained component or setter alone does not prove a reachable journey.
- Distinguish server writes, device preferences and read-only actions. Verify the demo's actual
  path. Do not infer server authorization from hidden controls.
- Trace each client and authentication strategy separately. Show actual response fields and
  prerequisite-token sources; browser rendering, API acknowledgements and audit events may differ.
  Keep real calls on the branches that execute them, including client-specific queries.
- Place guards and validation before the operations they govern. Include early no-op returns,
  scope/replacement effects and refusals that consume proof or leave committed state in place.
  Distinguish confirmation/completion recipients and attempted cleanup from guaranteed removal;
  show recovery when these differences affect the action. Bounded counts describe the current run.
- Code labels must name existing symbols or explicitly identify absent/intended controls. State
  the scope when a diagram stops at a shared boundary.
- For Hidden, Removed or Planned features, label the intended user flow as unavailable. Show the
  actual missing entry/trigger and retained support in the code flow without implying execution.
- Reconcile labels and branches against source. Parse changed Mermaid diagrams and inspect
  representative rendering; report any check that could not be completed. Syntax validation does
  not establish behavioral correctness or prove a browser journey was exercised.

## Verification and sign-off

Agree whether the task covers a catalogue baseline, named stories or an agreed finding list.
Sign off that scope only after reconciling it with source and obtaining the applicable checks and
required review. In the existing handoff or final response, record the reviewed scope/source and
content revision, supporting source references and finding dispositions, actual checks/skips/limits,
review outcome when required, and delivery/PR state. CI evidence must match the final published
head. Keep source review, documentation checks and runtime journeys distinct.

For correction rounds, verify the agreed items and affected guarantees; record unrelated new
observations separately. Recheck introduced defects and invalidated review evidence while retaining
acceptance for unaffected content. Closing the latest finding list establishes that list's closure;
a catalogue-wide baseline claim needs reconciliation of the agreed catalogue scope. Preserve the
requested merge boundary; catalogue work grants no merge permission.
