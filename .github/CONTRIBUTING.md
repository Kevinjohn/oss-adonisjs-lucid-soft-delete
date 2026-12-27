# Contributing

Bug reports and pull requests are welcome. The package is pre-release; discuss larger changes in
an issue before implementation.

## Before you start

- For a bug, open an issue with a reproduction first, unless the fix is a one-line change.
- For a feature or behavior change, open an issue to agree the shape before writing code.
- Report security problems privately as described in [SECURITY.md](SECURITY.md). Do not open a
  public issue.

## Project principles

Every change follows these.

- **Built for everyone who uses AdonisJS.** Follow the open-source AdonisJS packages and starter
  kits for names, shapes and behavior. Match AdonisJS Plus only where that costs nothing; Plus
  compatibility is not a goal and never outweighs consistency for open-source users.
- **The application owns its language.** Do what the official AdonisJS packages do: look up
  user-facing text through `@adonisjs/i18n` when the application uses it, with English as the
  fallback. No locale detection, no package language setting, and no translations or loader
  shipped in the package.

## Local setup

You need Node.js 24 (24.11.1 or later) and pnpm. The repository pins Node 24 in `.nvmrc`; `better-sqlite3` is compiled
against it and tests can fail under another Node major.

```sh
nvm use
pnpm install
pnpm quick:test
```

## Checks

`pnpm check` runs formatting, lint, local docs checks, types, SQLite tests, build and built exports.
`pnpm check --full` appends PostgreSQL, coverage, MySQL and the packed consumer, which runs the floor
and latest peer profiles on SQLite and on a PostgreSQL 16 cluster it manages. The documentation
site build is a deliberate separate gate: run `pnpm docs:build` when its sources change. Full does
not include that build.

Run the repository scripts, not the bare tools:

| Script                      | What it does                                                              |
| --------------------------- | ------------------------------------------------------------------------- |
| `pnpm format:check`         | Checks Prettier formatting on tracked files                               |
| `pnpm lint`                 | Runs ESLint with the AdonisJS config                                      |
| `pnpm docs:check`           | Checks local Markdown links, headings and source markers                  |
| `pnpm docs:build`           | Builds generated API references and the documentation site                |
| `pnpm docs:preview`         | Serves the built site locally with search enabled.                        |
| `pnpm typecheck`            | Runs TypeScript without emitting                                          |
| `pnpm build`                | Compiles the package to `build/`                                          |
| `pnpm quick:test`           | Runs the Japa suite against SQLite                                        |
| `pnpm test`                 | Runs lint, then the coverage-checked SQLite suite                         |
| `pnpm test:built-exports`   | Runs the built package export specs                                       |
| `pnpm test:pg`              | Runs the suite against a local PostgreSQL 16 cluster                      |
| `pnpm test:mysql`           | Runs the suite against MySQL 8.4                                          |
| `pnpm test:consumer`        | Installs the packed package into a fresh example app and checks its setup |
| `pnpm check:changed [base]` | Runs the checks selected for changed files since `base`                   |
| `pnpm release`              | Runs the release gate and packs to `tmp/release/`; publishes nothing      |

Use `pnpm test:pg` for the throwaway local PostgreSQL setup or set `DB_CLIENT=pg` and the
`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` and `DB_DATABASE` variables to use your own server.
For MySQL 8.4, start the service, create `package_test`, and run `pnpm test:mysql` (which sets `DB_CLIENT=mysql2`). Lock-wait receipt tests read `performance_schema.data_lock_waits`
and `performance_schema.threads`, so Performance Schema must be enabled and the test account needs
`SELECT` access to those tables. The named-connection tests create and drop a uniquely named
secondary database; the test account needs `CREATE DATABASE` and `DROP DATABASE` privileges.

The test runner fails if no test executes or if any selected test is skipped or marked TODO.
Expected failures count as executed. Tag database-specific cases with `@sqlite`, `@pg`, `@mysql`,
`@not-pg` or `@row-locks` so the runner selects them on the appropriate engines. Untagged tests
run on every engine.

`pnpm test` runs the SQLite suite under c8 after linting. CI also runs the suite on PostgreSQL 16
and MySQL 8.4, and tests the minimum and latest supported peer versions. The packed consumer gate
runs `pnpm test:consumer [--profile=floor|latest|all] [--database=sqlite|pg|all]` (default: all
profiles on both databases). Each profile packs this package, installs it into a fresh example
application against the declared peer floor (Luxon at 3.4.4, Lucid 22's own floor) or the latest
compatible peers, and runs configure and a production build. On each database it regenerates the
schema, migrates, typechecks with TypeScript 5.9.3 and 6.0.3 and runs the example app's soft-delete
tests; PostgreSQL runs use and drop a fresh schema. The floor run (Lucid 22.0.0) leaves out the
specs that use `@adonisjs/lucid/plugins/db`, which Lucid ships from 22.4.0. PostgreSQL defaults to
a cluster the run starts and stops with `bin/pg.sh`, and refuses one that is already running; set
`CONSUMER_PG_EXTERNAL=1` and the `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` and `DB_DATABASE`
variables to use your own PostgreSQL 16 server. It requires network access for fixture dependencies. The fixture supplies the host's Assembler dependency for configure;
it is not a runtime dependency of the library.

The [Tested against table](../README-AGENTS.md#tested-against) mirrors `.github/workflows/checks.yml`
and `.github/workflows/compat.yml`. Update the table when changing those checks.

## Code layout

- `src/` holds the implementation, including bindings and public types.
- `providers/` holds the AdonisJS provider.
- `tests/` mirrors the source and includes tooling and type-level specs; `tests/helpers.ts` holds
  shared fixtures.
- `bin/` holds repository scripts; `bin/helpers/` holds modules used only by those scripts.
- `examples/` contains the application used by the packed-consumer check.
- `docs/` contains the guides, recipes, reference and maintainer notes.

## Planning files

Private plans, PRDs and review notes live in a gitignored `plans/` directory, or as `PLAN*.md` and
`__*.md` in the root; `.gitignore` keeps them out of commits. Delete a plan once its work has
landed. Reference material for contributors goes in `docs/maintainers/` instead.

## Pull requests

- Keep each pull request to one issue.
- Add or update tests. A bug fix should include a test that fails without the fix.
- Update the relevant page in `docs/` and add a line under `## Unreleased` in
  [CHANGELOG.md](../CHANGELOG.md) when behavior visible to users changes.
- Write commit messages in the imperative mood, describing the change.

## Repository-specific

### Lucid internals

The query scope relies on a few Lucid 22 internals. [docs/maintainers/internals.md](../docs/maintainers/internals.md)
names each one, where it lives in Lucid, and the tests that cover it. Check them when upgrading Lucid.

### Documentation examples

`pnpm docs:check` checks local Markdown links and GitHub-style ATX heading anchors, explicit HTML
anchors, source-file line anchors, inline/image/reference links, and marked source-region examples.
It ignores links and headings inside fenced code and inline code; it does not fetch external URLs.
Run it from the repository root. Optional file arguments select a smaller set of Markdown files.
The checker requires marked code fences to match their source regions; it does not execute
Markdown as code.

For a runnable TypeScript example, keep its implementation in the example application and mark
the maintained region with `// #region example_name` and `// #endregion example_name`. Put
`<!-- source: relative/path/to/file.ts#example_name -->` immediately before the matching fenced
code in the guide. Update the source and expected results together when changing a recipe.

### MySQL

The supported MySQL version is 8.4. Lock-wait receipt tests query Performance Schema tables and
need `SELECT` access; named-connection tests create and drop unique secondary databases. Confirm those
test-only prerequisites with the database administrator when using a restricted account.
