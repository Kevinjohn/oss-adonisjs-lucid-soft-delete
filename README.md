# Lucid Soft Delete for AdonisJS

[![checks](https://github.com/Kevinjohn/oss-adonisjs-lucid-soft-delete/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/Kevinjohn/oss-adonisjs-lucid-soft-delete/actions/workflows/checks.yml)
[![coverage](https://codecov.io/gh/Kevinjohn/oss-adonisjs-lucid-soft-delete/branch/main/graph/badge.svg)](https://app.codecov.io/gh/Kevinjohn/oss-adonisjs-lucid-soft-delete)
[![Node.js 24.11.1+](https://img.shields.io/badge/node-%3E%3D24.11.1-339933)](package.json)
[![AdonisJS 7](https://img.shields.io/badge/AdonisJS-7-5a45ff)](https://adonisjs.com)

> Pre-release (`0.9.10`). Installed from GitHub releases; not published to npm.

A `deleted_at` soft-delete mixin for AdonisJS 7 Lucid models:

- Automatic exclusion from ordinary queries (`withTrashed` / `onlyTrashed` to opt in)
- Lucid model lifecycle hooks on soft delete and restore
- Unambiguous bulk operations (`softDelete()` vs physical `delete()` / `forceDelete()`)

Soft delete libraries often surprise developers on bulk queries — silently turning a query builder
`delete()` into a soft delete or letting trashed rows leak through relationships. This mixin keeps
the contract sharp: ordinary model queries hide rows with `deleted_at`, instance `delete()` soft
deletes through Lucid hooks, and `restore()` brings them back. Use the explicit builder
lifecycle methods for bulk changes.

## Why use it

- **Drop-in model mixin.** Compose `withSoftDeletes` onto any Lucid model with a nullable
  `deleted_at` timestamp column.
- **Explicit recycle-bin queries.** `withTrashed()` and `onlyTrashed()` opt into deleted rows;
  standard queries exclude them automatically.
- **Predictable bulk operations.** Query builder `softDelete()` marks rows recoverable, while
  `onlyTrashed().forceDelete()` permanently removes only trashed matches. Default and
  `withTrashed()` modes allow both active and trashed matches for `forceDelete()`. On a fresh
  builder, direct Lucid `delete()` and `del()` physically delete matching rows in either state,
  regardless of the chosen read mode. See [choose an operation](docs/reference/README.md#choose-an-operation).
- **Typed exceptions.** Import `errors` or code-named constructors from the package root.
  For example, check `error instanceof errors.E_MODEL_NOT_PERSISTED`. See
  [errors](docs/reference/README.md#errors).

## Install

Requires Node.js 24.11.1+, AdonisJS 7, Lucid 22 and Luxon 3.x. This package's Luxon peer is `^3.0.0`.
Lucid 22 requires `^3.4.4` in a compatible host. The optional TypeScript peer range is
`^5.9.3 || ^6.0.3`. Install `@types/luxon` when using TypeScript
([0.9.10 release notes](https://github.com/Kevinjohn/oss-adonisjs-lucid-soft-delete/releases/tag/v0.9.10)):

```sh
pnpm add https://github.com/Kevinjohn/oss-adonisjs-lucid-soft-delete/releases/download/v0.9.10/kevinjohn-adonisjs-lucid-soft-delete-0.9.10.tgz luxon
node ace configure @kevinjohn/adonisjs-lucid-soft-delete
```

`configure` registers `@kevinjohn/adonisjs-lucid-soft-delete/lucid_soft_delete_provider` in
`adonisrc.ts` (requires optional peer `@adonisjs/assembler ^8.0.0`). Add a nullable `deleted_at`
timestamp column to each soft-deletable table; see
[adding the column](docs/guide/getting-started.md#add-the-column-to-an-existing-application).

## Quick example

Compose the mixin into a model:

```ts
import { compose } from '@adonisjs/core/helpers'
import { BaseModel, column } from '@adonisjs/lucid/orm'
import { withSoftDeletes } from '@kevinjohn/adonisjs-lucid-soft-delete'

export default class User extends compose(BaseModel, withSoftDeletes) {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare email: string

  @column()
  declare username: string
}
```

Delete, inspect the recycle bin and restore:

<!-- source: examples/app/app/services/readme_example.ts#readme -->

```ts
import User from '#models/user'

export async function demonstrateRecovery(email: string) {
  const user = await User.create({ email, username: 'recycle-bin-demo' })
  await user.delete()
  const hidden = (await User.find(user.id)) === null

  const deleted = await User.onlyTrashed().where('id', user.id).firstOrFail()
  const inRecycleBin = deleted.trashed
  await deleted.restore()
  const visibleAgain = (await User.find(user.id)) !== null

  return { id: user.id, hidden, inRecycleBin, visibleAgain }
}
```

## Where to go next

- **Searchable docs**: [kevinjohn.github.io/oss-adonisjs-lucid-soft-delete](https://kevinjohn.github.io/oss-adonisjs-lucid-soft-delete/) ([getting started](docs/guide/getting-started.md), [recipes](docs/recipes/index.md), [API reference](docs/reference/README.md), [scope contract](docs/reference/scope-contract.md), [troubleshooting](docs/guide/troubleshooting.md)).
- **User stories**: [user-stories/README.md](user-stories/README.md) — source-reviewed query
  scopes, lifecycle hooks, batch operations and Mermaid diagrams.
- **Coding agents**: [README-AGENTS.md](README-AGENTS.md) — package invariants, contracts and source
  map.
- **Runnable examples**: used across all four apps in
  [Starter Examples](https://github.com/Kevinjohn/oss-adonisjs-starter-examples/tree/v0.21.0/apps).
- **Project files**: [CHANGELOG.md](CHANGELOG.md), [CONTRIBUTING.md](.github/CONTRIBUTING.md),
  [SECURITY.md](.github/SECURITY.md).

## Tested against

CI tests Node.js 24, AdonisJS 7 and Lucid 22 (locked, minimum and latest peer versions) against
SQLite, PostgreSQL 16 and MySQL 8.4.

## License

[MIT](LICENSE.md). Originally created by Lookin Anton as
[adonis-lucid-soft-deletes](https://github.com/lookinlab/adonis-lucid-soft-deletes).
