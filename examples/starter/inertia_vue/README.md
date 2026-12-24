# Lucid Soft Delete: Inertia Vue starter example

This app is the official AdonisJS Inertia Vue starter at
[`adonisjs/starter-kits` revision `46d235932e3eb6472a16b740fa0b47b5f69fc6fc`](https://github.com/adonisjs/starter-kits/tree/46d235932e3eb6472a16b740fa0b47b5f69fc6fc/inertia-vue),
with Lucid Soft Delete added. An account can delete itself; the row stays, normal queries stop
finding it, and an administrator lists deleted accounts and restores one. The
[starter examples sandbox](https://github.com/Kevinjohn/oss-adonisjs-starter-examples) combines it
with the other packages' examples.

## What this example adds

| File                                                                  | Shows                                                                                                            |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `adonisrc.ts`                                                         | The provider, added by `node ace configure @kevinjohn/adonisjs-lucid-soft-delete`                                |
| `database/migrations/*_add_deleted_at_to_users.ts`                    | A nullable `deleted_at` column on `users`                                                                        |
| `app/models/user.ts`                                                  | `withSoftDeletes` composed into the user model                                                                   |
| `app/services/soft_delete_admins.ts`, `app/models/user.ts`, migration | An operator grants an existing account a database flag; signup defaults to no access                             |
| `app/controllers/account_deletion_controller.ts`                      | `/account/delete`: confirm, soft delete the signed-in account and sign out                                       |
| `app/controllers/deleted_users_controller.ts`, `start/routes.ts`      | `/admin/deleted-users`: the deleted accounts, each with a **Restore** button                                     |
| `inertia/pages/account/delete.vue`, `inertia/pages/deleted_users.vue` | The two pages                                                                                                    |
| `tests/bootstrap.ts`                                                  | The browser client plugins for the browser test, which the Inertia React starter has and this starter leaves out |

A deleted account is signed out and cannot sign in again, because the session guard and
`verifyCredentials` query through the model, which leaves deleted rows out.

## Install and run

Use Node.js 24 (24.11.1 or later) and pnpm. From the Lucid Soft Delete repository root:

```sh
pnpm install --frozen-lockfile
pnpm --dir examples/starter/inertia_vue kit:pack
cd examples/starter/inertia_vue
pnpm install --no-frozen-lockfile
cp .env.example .env
node ace generate:key
node ace migration:run
pnpm dev
```

`kit:pack` builds Lucid Soft Delete from this checkout into `vendor/`. The packed archive's
checksum changes with every build, so the install does not use a frozen lockfile.

Create and verify the administrator account first. As a trusted database operator, grant it by
setting `users.is_soft_delete_admin = true` for its existing numeric `id`. For example, with the default SQLite connection, after confirming the selected ID belongs to the intended account:

```sql
UPDATE users SET is_soft_delete_admin = true WHERE id = 123;
```

Set the flag to `false` to revoke access. New accounts default to `false`; public signup cannot
set this flag, even if a request includes `isSoftDeleteAdmin`. The retired
`SOFT_DELETE_ADMIN_EMAILS` setting is ignored and should be removed from existing `.env` files.

The authenticated navigation links to **Delete account**. It shows **Deleted accounts** only when
the server identifies the signed-in account as an enrolled administrator. The deletion route still
requires sign-in, and the deleted-account routes still enforce administrator authorization.

## Checks

```sh
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

`tests/functional/soft_delete.spec.ts` covers deleting your own account, being unable to sign in
afterwards, an administrator listing and restoring it, and a refused non-administrator and guest.
`tests/browser/soft_delete.spec.ts` starts from the dashboard, follows the navigation, and
covers administrator restoration and member-only deletion access in Chromium.
