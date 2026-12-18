/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

export type Change = { path: string; deleted: boolean }

export type Plan = {
  /** Files for ESLint, or the whole project. Empty skips the step. */
  lint: 'all' | string[]
  typecheck: boolean
  /** Spec files to run, or the full test suite. Empty skips the step. */
  tests: 'all' | string[]
  consumer: boolean
  docsBuild: boolean
  builtExports: boolean
  /** Suites selected by the change but left out by `--static`. */
  skipped: string[]
}

const IGNORED = /^(build|tmp|examples|coverage)\//
const LINTABLE = /\.(ts|mts|cts|js|mjs|cjs)$/
const TYPED = /\.(ts|mts|cts)$/
const SPEC = /^tests\/(?:tooling\/.+|[^/]+)\.spec\.ts$/
const DOCS_BUILD = /^(docs|\.vitepress)\//
const DEPENDENCIES = new Set(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'])
const LINT_CONFIG = new Set(['eslint.config.js', ...DEPENDENCIES])
const TYPE_CONFIG = new Set(['tsconfig.json', ...DEPENDENCIES])
/** Package source, shared test setup and tooling config: no dependency map, so run every spec. */
const FULL_SUITE = [
  /^(src|providers|tests\/fixtures|tests\/helpers|tests\/types)\//,
  /^(index|configure)\.ts$/,
  /^tests\/helpers\.ts$/,
  /^bin\/test\.ts$/,
  /^tsconfig\.json$/,
]
const PLAN_SPEC = 'tests/tooling/check_changed_plan.spec.ts'
const RUNNER_SPEC = 'tests/tooling/check_changed_runner.spec.ts'
const DOCS_CHECK_SPEC = 'tests/tooling/docs_check.spec.ts'
/** Specs that read one tooling or workflow file and have no import path to follow. */
const SPEC_BY_INPUT: [RegExp, string[]][] = [
  [/^bin\/release_check\.sh$/, ['tests/tooling/release_check.spec.ts']],
  [/^\.github\/workflows\/release\.yml$/, ['tests/tooling/release_workflow.spec.ts']],
  [/^bin\/pg\.sh$/, ['tests/tooling/pg_lock.spec.ts']],
  [/^bin\/check_profiles\.ts$/, ['tests/tooling/check_profiles.spec.ts']],
  [/^bin\/helpers\/consumer\/fixture\.ts$/, ['tests/tooling/consumer_fixture.spec.ts']],
  [/^bin\/helpers\/consumer\/arguments\.ts$/, ['tests/tooling/consumer_arguments.spec.ts']],
  [
    /^bin\/helpers\/consumer\/managed_postgres\.ts$/,
    ['tests/tooling/consumer_managed_postgres.spec.ts'],
  ],
  [/^\.github\/workflows\/(checks|compat|docs)\.yml$/, ['tests/tooling/check_profiles.spec.ts']],
  [/^\.github\/workflows\/docs\.yml$/, ['tests/docs_workflow.spec.ts']],
]
/** The consumer gate, its fixture, and every source/configuration input it packs. */
const CONSUMER =
  /^(bin\/helpers\/consumer|examples\/app|src|providers)\/|^bin\/test_consumer\.ts$|^(index|configure)\.ts$|^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig(?:\.build)?\.json)$/
/** Inputs whose package export shape is asserted against the compiled package. */
const BUILT_EXPORTS =
  /^(tsconfig\.build\.json$|index\.ts|src\/types(\.ts$|\/)|src\/(receipts|mixin)\.ts|tests\/declarations\.spec\.ts$)/

/**
 * Map changed files to the checks they can affect. `staticOnly` keeps changed spec files but
 * leaves out the full test suite and the consumer gate, which a batch run covers once.
 */
export function planChecks(
  changes: Change[],
  { staticOnly = false }: { staticOnly?: boolean } = {}
): Plan {
  const plan: Plan = {
    lint: [],
    typecheck: false,
    tests: [],
    consumer: false,
    docsBuild: false,
    builtExports: false,
    skipped: [],
  }
  const lint = new Set<string>()
  const tests = new Set<string>()
  const removed = new Set(changes.filter((change) => change.deleted).map((change) => change.path))
  let lintAll = false
  let testAll = false

  for (const { path, deleted } of changes) {
    if (DOCS_BUILD.test(path) || DEPENDENCIES.has(path) || path === 'typedoc.json') {
      plan.docsBuild = true
    }
    if (CONSUMER.test(path)) plan.consumer = true
    if (BUILT_EXPORTS.test(path)) plan.builtExports = true
    if (IGNORED.test(path)) continue

    if (LINT_CONFIG.has(path)) lintAll = true
    else if (LINTABLE.test(path) && !deleted) lint.add(path)

    if (TYPED.test(path) || TYPE_CONFIG.has(path)) plan.typecheck = true

    if (DEPENDENCIES.has(path) || FULL_SUITE.some((pattern) => pattern.test(path))) testAll = true
    else if (SPEC.test(path) && !deleted) tests.add(path)
    else if (/^bin\/check_changed(_plan|_process)?\.ts$/.test(path)) {
      tests.add(PLAN_SPEC)
      tests.add(RUNNER_SPEC)
    } else if (/^bin\/docs_check/.test(path)) tests.add(DOCS_CHECK_SPEC)

    for (const [pattern, specs] of SPEC_BY_INPUT) {
      if (pattern.test(path)) for (const spec of specs) if (!removed.has(spec)) tests.add(spec)
    }
  }

  plan.lint = lintAll ? 'all' : [...lint].sort()
  plan.tests = testAll && !staticOnly ? 'all' : [...tests].sort()
  if (staticOnly && testAll) plan.skipped.push('test suite')
  if (staticOnly && plan.consumer) {
    plan.consumer = false
    plan.skipped.push('consumer')
  }
  return plan
}

export type TestOutcome = { passed: boolean; executed: number }

/**
 * Read Japa's summary. A successful check must execute at least one test and report no failures.
 * A `regression` is a `.fails()` test that failed as expected, so it counts as a passing test.
 */
export function readTestOutcome(output: string, exitCode: number): TestOutcome {
  // eslint-disable-next-line no-control-regex
  const plainOutput = output.replace(/\x1b\[[0-9;]*m/g, '')
  const summaryLines = plainOutput.split(/\r?\n/).filter((line) => /^\s*Tests\b/.test(line))
  const summaryLine = summaryLines[0]
  const summary =
    summaryLines.length === 1 && summaryLine
      ? summaryLine.match(/^\s*Tests\s+([^\n]*)\((\d+)\)\s*$/)
      : null
  const counts = new Map<string, number>()
  let recognized = summary !== null
  if (summary) {
    for (const result of summary[1].split(', ').map((part) => part.trim())) {
      const match = result.match(/^(\d+) (passed|failed|todo|skipped|regression)$/)
      if (!match || counts.has(match[2])) {
        recognized = false
        break
      }
      counts.set(match[2], Number(match[1]))
    }
    recognized &&=
      [...counts.values()].reduce((total, count) => total + count, 0) === Number(summary[2])
  }
  const passed = counts.get('passed') ?? 0
  const failed = counts.get('failed') ?? 0
  const regressions = counts.get('regression') ?? 0
  return {
    passed: exitCode === 0 && recognized && passed + regressions > 0 && failed === 0,
    executed: passed + failed + regressions,
  }
}

/**
 * The consumer gate for a changed batch: latest peers, on the caller's selected database. A
 * `DB_CLIENT=pg` caller supplies its own PostgreSQL through the `DB_*` variables.
 */
export function consumerStep(environment: NodeJS.ProcessEnv) {
  const pg = environment.DB_CLIENT === 'pg'
  return {
    args: ['test:consumer', '--profile=latest', `--database=${pg ? 'pg' : 'sqlite'}`],
    environment: pg ? { CONSUMER_PG_EXTERNAL: '1' } : {},
  }
}
