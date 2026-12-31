# US-OPS-01 — Verify the package and installed consumers

As a package maintainer, I want to run the package checks and installed-consumer profiles so that I can verify the built package against its supported hosts and databases.

**Status:** Operator
**Access:** Package maintainer with the Node.js 24 and pnpm 11 toolchain; PostgreSQL 16 and MySQL 8.4 access are needed for the full check profile.
**Entry:** From the repository root, run `pnpm check` or `pnpm check --full`.
**Documentation:** [Maintainer verification guide](../../docs/maintainers/verification.md), [contributor checks](../../.github/CONTRIBUTING.md).
**Source:** [Check command](../../bin/check.ts), [check profiles](../../bin/check_profiles.ts), [test runner](../../bin/test.ts), [consumer runner](../../bin/test_consumer.ts).
**Coverage:** [Test runner specifications](../../tests/tooling/test_runner.spec.ts), [consumer archive tests](../../tests/tooling/consumer_archive.spec.ts).

## Acceptance criteria

- `pnpm check` runs formatting, lint, documentation checks, type checking, the quick test suite, build and built-export checks in order. Any failed step makes the command fail.
- `pnpm check --full` adds the PostgreSQL 16, full test, MySQL 8.4 and installed-consumer checks after the quick profile. `pnpm test:consumer` exercises the floor and latest peer profiles on SQLite and PostgreSQL 16; the documented selectors can choose one profile or database.
- A test run fails when its filters execute no tests or when any test is skipped or pending, even if the test process would otherwise exit successfully. Failed tests and regressions also fail the run.
- A passing check establishes only the selected source and profile results; a skipped profile is not consumer or database evidence.

## User flow

```mermaid
flowchart TD
    A["Choose pnpm check or pnpm check --full"] --> B["Run repository checks in order"]
    B --> C{"Every selected check passes?"}
    C -->|No| D["Read the failing step and correct or retry"]
    C -->|Yes| E["Review evidence for the selected profile"]
    E --> F["Use full-profile results for consumer and database coverage only when those checks ran"]
```

## Code flow

Scope: repository check selection and result propagation; this story does not claim that a command was run.

```mermaid
flowchart TD
    A["pnpm check [--full]"] --> B["bin/check.ts calls listSelectedSteps"]
    B --> C["Run each selected pnpm step sequentially"]
    C --> D{"Is this the test:consumer step?"}
    D -->|Yes| E["bin/test_consumer.ts tests selected peer profiles and databases"]
    D -->|No| F["Run selected step; bin/test.ts rejects zero-run, skipped or pending Japa suites"]
    E --> G{"Step exits successfully?"}
    F --> G
    G -->|No| H["Report failed step and exit nonzero"]
    G -->|Yes| I{"More selected steps?"}
    I -->|Yes| C
    I -->|No| J["Report check pass"]
```

**Code references:** [Check profiles](../../bin/check_profiles.ts), [check runner](../../bin/check.ts), [Japa test runner](../../bin/test.ts), [consumer runner](../../bin/test_consumer.ts), [runner tests](../../tests/tooling/test_runner.spec.ts), [maintainer verification](../../docs/maintainers/verification.md).
