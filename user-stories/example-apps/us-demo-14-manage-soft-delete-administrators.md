# US-DEMO-14 — Grant or revoke starter administrator access

As an operator of a starter app, I want to grant or revoke the recycle-bin administrator flag for an existing account so that only enrolled accounts can list and restore deleted users.

**Status:** Demo; the embedded starters document a trusted database procedure, not an application UI.
**Access:** Application operator with trusted shell and database access who can verify the target account and update its row.
**Entry:** In any maintained starter, follow its [operator setup instructions](../../examples/starter/api/README.md#install-and-run) and update `users.is_soft_delete_admin` for the verified numeric account ID. The same procedure is documented in the [Hypermedia](../../examples/starter/hypermedia/README.md#install-and-run), [Inertia React](../../examples/starter/inertia_react/README.md#install-and-run), and [Inertia Vue](../../examples/starter/inertia_vue/README.md#install-and-run) starters.
**Documentation:** [API starter operator instructions](../../examples/starter/api/README.md#install-and-run), [starter administrator policy](../../examples/README.md#3-authorised-administrator-recycle-bin).
**Source:** [API administrator migration](../../examples/starter/api/database/migrations/1768620766696_add_soft_delete_admin_to_users.ts), [API admin check and handlers](../../examples/starter/api/app/services/soft_delete_admins.ts), [signup validator](../../examples/starter/api/app/validators/user.ts), [Hypermedia admin check](../../examples/starter/hypermedia/app/services/soft_delete_admins.ts), [Hypermedia list and restore handlers](../../examples/starter/hypermedia/app/controllers/deleted_users_controller.ts), [Inertia React admin check](../../examples/starter/inertia_react/app/services/soft_delete_admins.ts), [Inertia React list and restore handlers](../../examples/starter/inertia_react/app/controllers/deleted_users_controller.ts), [Inertia Vue admin check](../../examples/starter/inertia_vue/app/services/soft_delete_admins.ts), [Inertia Vue list and restore handlers](../../examples/starter/inertia_vue/app/controllers/deleted_users_controller.ts).
**Coverage:** [API administrator tests](../../examples/starter/api/tests/functional/soft_delete.spec.ts), [Hypermedia administrator tests](../../examples/starter/hypermedia/tests/functional/soft_delete.spec.ts), [Inertia React administrator tests](../../examples/starter/inertia_react/tests/functional/soft_delete.spec.ts), [Inertia Vue administrator tests](../../examples/starter/inertia_vue/tests/functional/soft_delete.spec.ts).

## Acceptance criteria

- The operator identifies and verifies an existing account before running `UPDATE users SET is_soft_delete_admin = true WHERE id = <verified id>` to grant access, or sets the flag to `false` to revoke it. The field defaults to false for new accounts.
- Public signup cannot set the flag, including by submitting `isSoftDeleteAdmin`; administrator access is granted through the documented operator procedure.
- The grant enables access on subsequent requests for an otherwise active account that can authenticate. Revocation makes list and restore actions refuse access; the Hypermedia and Inertia navigation also stops showing the administrator list link.
- API requests receive `403` for an authenticated non-administrator and `401` for a guest. Browser starters redirect guests to login and return `403` to a signed-in non-administrator.
- The procedure changes authorization state only. It does not create an account, sign the account in, restore an account, or provide an application-facing grant form.

## User flow

```mermaid
flowchart TD
    A["Verify the existing account ID in the database"] --> B{"Grant or revoke access?"}
    B -->|Grant| C["Set is_soft_delete_admin to true"]
    B -->|Revoke| D["Set is_soft_delete_admin to false"]
    C --> E["On a later request, the account can open the deleted-user list and restore accounts"]
    D --> F["On a later request, list and restore are refused and browser navigation hides the list"]
```

## Code flow

Scope: operator SQL through the starter's administrator check and list/restore authorization; database access and user authentication are owned by the host.

```mermaid
flowchart TD
    A["Operator runs the documented UPDATE for a verified users.id"] --> B["users.is_soft_delete_admin stores true or false"]
    B --> C["Later authenticated request loads User"]
    C --> D["isSoftDeleteAdmin reads the account flag"]
    D --> E{"Flag enabled?"}
    E -->|Yes| F["List or restore controller proceeds to validation and deleted-user query"]
    E -->|No| G["Controller returns 403 before validation or query"]
    D --> H["Hypermedia/Inertia middleware derives administrator navigation"]
    H --> I["Enabled flag shows link; disabled flag omits link"]
```

**Code references:** [API operator procedure](../../examples/starter/api/README.md#install-and-run), [admin flag migration](../../examples/starter/api/database/migrations/1768620766696_add_soft_delete_admin_to_users.ts), [API admin check and handlers](../../examples/starter/api/app/services/soft_delete_admins.ts), [API list and restore controller](../../examples/starter/api/app/controllers/deleted_users_controller.ts), [Hypermedia admin check and controller](../../examples/starter/hypermedia/app/services/soft_delete_admins.ts), [Hypermedia navigation](../../examples/starter/hypermedia/app/services/soft_delete_navigation.ts), [Inertia React admin check and controller](../../examples/starter/inertia_react/app/services/soft_delete_admins.ts), [Inertia React navigation props](../../examples/starter/inertia_react/app/middleware/inertia_middleware.ts), [Inertia Vue admin check and controller](../../examples/starter/inertia_vue/app/services/soft_delete_admins.ts), [Inertia Vue navigation props](../../examples/starter/inertia_vue/app/middleware/inertia_middleware.ts), [signup validator](../../examples/starter/api/app/validators/user.ts).
