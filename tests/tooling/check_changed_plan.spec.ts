/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { test } from '@japa/runner'
import { consumerStep, planChecks, readTestOutcome } from '../../bin/check_changed_plan.ts'

const changed = (...paths: string[]) => paths.map((path) => ({ path, deleted: false }))

test.group('check:changed plan', () => {
  test('a changed spec runs on its own with lint and typecheck', ({ assert }) => {
    assert.deepEqual(planChecks(changed('tests/scope.spec.ts')), {
      lint: ['tests/scope.spec.ts'],
      typecheck: true,
      tests: ['tests/scope.spec.ts'],
      consumer: false,
      docsBuild: false,
      builtExports: false,
      skipped: [],
    })
  })

  test('{$self} runs the full suite')
    .with([
      'src/scope.ts',
      'providers/lucid_soft_delete_provider.ts',
      'index.ts',
      'configure.ts',
      'tests/helpers.ts',
      'tests/helpers/database.ts',
      'tests/fixtures/models.ts',
      'tests/types/builder.ts',
      'bin/test.ts',
      'tsconfig.json',
      'package.json',
      'pnpm-lock.yaml',
    ])
    .run(({ assert }, path) => {
      assert.equal(planChecks(changed(path, 'tests/scope.spec.ts')).tests, 'all')
    })

  test('{$self} lints the whole project')
    .with(['eslint.config.js', 'package.json', 'pnpm-lock.yaml'])
    .run(({ assert }, path) => {
      assert.equal(planChecks(changed(path, 'src/scope.ts')).lint, 'all')
    })

  test('docs and changelog select no code or consumer checks', ({ assert }) => {
    assert.deepEqual(planChecks(changed('README.md', 'CHANGELOG.md')), {
      lint: [],
      typecheck: false,
      tests: [],
      consumer: false,
      docsBuild: false,
      builtExports: false,
      skipped: [],
    })
  })

  test('documentation inputs select a build in static mode, including deletions')
    .with([
      'docs/guide.md',
      'docs/.vitepress/config.mts',
      '.vitepress/config.ts',
      'typedoc.json',
      'package.json',
      'pnpm-lock.yaml',
    ])
    .run(({ assert }, path) => {
      for (const deleted of [false, true]) {
        const plan = planChecks([{ path, deleted }], { staticOnly: true })
        assert.isTrue(plan.docsBuild, path)
        assert.isFalse(plan.consumer)
        assert.notEqual(plan.tests, 'all')
      }
    })

  test('build, tmp and coverage output is ignored', ({ assert }) => {
    const plan = planChecks(changed('build/index.js', 'tmp/x.ts', 'coverage/lcov.info'))
    assert.deepEqual(plan, {
      lint: [],
      typecheck: false,
      tests: [],
      consumer: false,
      docsBuild: false,
      builtExports: false,
      skipped: [],
    })
  })

  test('{$self} runs only the consumer gate')
    .with(['examples/app/tests/consumer.spec.ts', 'examples/app/start/routes.ts'])
    .run(({ assert }, path) => {
      assert.deepEqual(planChecks(changed(path)), {
        lint: [],
        typecheck: false,
        tests: [],
        consumer: true,
        docsBuild: false,
        builtExports: false,
        skipped: [],
      })
    })

  for (const deleted of [false, true]) {
    test(`shipped inputs select the consumer gate (${deleted ? 'deleted' : 'added or modified'})`)
      .with([
        'src/mixin.ts',
        'providers/lucid_soft_delete_provider.ts',
        'index.ts',
        'configure.ts',
        'pnpm-lock.yaml',
        'pnpm-workspace.yaml',
        'tsconfig.json',
        'tsconfig.build.json',
      ])
      .run(({ assert }, path) => {
        assert.isTrue(planChecks([{ path, deleted }]).consumer)
      })
  }

  test('unshipped files do not select the consumer gate')
    .with([
      'tests/x.spec.ts',
      'tests/helpers.ts',
      'tests/helpers/database.ts',
      'bin/test.ts',
      'README.md',
      'docs/x.md',
      '.github/workflows/checks.yml',
      'build/index.js',
      'tmp/x.ts',
    ])
    .run(({ assert }, path) => {
      assert.isFalse(planChecks(changed(path)).consumer)
    })

  test('package.json runs the consumer gate', ({ assert }) => {
    assert.isTrue(planChecks(changed('package.json')).consumer)
  })

  test('consumer gate files run the gate and lint', ({ assert }) => {
    const plan = planChecks(changed('bin/helpers/consumer/harness.ts'))
    assert.isTrue(plan.consumer)
    assert.deepEqual(plan.lint, ['bin/helpers/consumer/harness.ts'])
    assert.isTrue(plan.typecheck)
  })

  test('a changed tooling spec runs on its own', ({ assert }) => {
    assert.deepEqual(planChecks(changed('tests/tooling/check_changed_plan.spec.ts')).tests, [
      'tests/tooling/check_changed_plan.spec.ts',
    ])
  })

  test('tooling and workflow inputs select the specs that read them', ({ assert }) => {
    const cases: [string, string[]][] = [
      ['bin/release_check.sh', ['tests/tooling/release_check.spec.ts']],
      ['bin/pg.sh', ['tests/tooling/pg_lock.spec.ts']],
      ['bin/check_profiles.ts', ['tests/tooling/check_profiles.spec.ts']],
      ['bin/helpers/consumer/fixture.ts', ['tests/tooling/consumer_fixture.spec.ts']],
      ['bin/helpers/consumer/arguments.ts', ['tests/tooling/consumer_arguments.spec.ts']],
      [
        'bin/helpers/consumer/managed_postgres.ts',
        ['tests/tooling/consumer_managed_postgres.spec.ts'],
      ],
      ['.github/workflows/checks.yml', ['tests/tooling/check_profiles.spec.ts']],
      ['.github/workflows/compat.yml', ['tests/tooling/check_profiles.spec.ts']],
      ['.github/workflows/release.yml', ['tests/tooling/release_workflow.spec.ts']],
      [
        '.github/workflows/docs.yml',
        ['tests/docs_workflow.spec.ts', 'tests/tooling/check_profiles.spec.ts'],
      ],
    ]
    for (const [path, specs] of cases) {
      assert.deepEqual(planChecks(changed(path)).tests, specs, path)
    }
  })

  test('a deleted spec is not selected by the input it read', ({ assert }) => {
    const plan = planChecks([
      { path: 'bin/release_check.sh', deleted: false },
      { path: 'tests/tooling/release_check.spec.ts', deleted: true },
    ])
    assert.deepEqual(plan.tests, [])
  })

  test('release workflow routing survives deletion without selecting a deleted spec', ({
    assert,
  }) => {
    assert.deepEqual(planChecks([{ path: '.github/workflows/release.yml', deleted: true }]).tests, [
      'tests/tooling/release_workflow.spec.ts',
    ])
    assert.deepEqual(
      planChecks([
        { path: '.github/workflows/release.yml', deleted: false },
        { path: 'tests/tooling/release_workflow.spec.ts', deleted: true },
      ]).tests,
      []
    )
    assert.deepEqual(
      planChecks(changed('.github/workflows/release.yml'), { staticOnly: true }).tests,
      ['tests/tooling/release_workflow.spec.ts']
    )
  })

  test('the check itself runs its own spec', ({ assert }) => {
    assert.deepEqual(planChecks(changed('bin/check_changed.ts')).tests, [
      'tests/tooling/check_changed_plan.spec.ts',
      'tests/tooling/check_changed_runner.spec.ts',
    ])
  })

  test('shipped export inputs select the built exports gate after build')
    .with([
      'index.ts',
      'src/types.ts',
      'src/types/querybuilder.ts',
      'src/receipts.ts',
      'src/mixin.ts',
      'tests/declarations.spec.ts',
      'tsconfig.build.json',
    ])
    .run(({ assert }, path) => {
      const plan = planChecks(changed(path))
      assert.isTrue(plan.builtExports)
    })

  test('the runner process helper selects planner and runner specs', ({ assert }) => {
    assert.deepEqual(planChecks(changed('bin/check_changed_process.ts')).tests, [
      'tests/tooling/check_changed_plan.spec.ts',
      'tests/tooling/check_changed_runner.spec.ts',
    ])
  })

  test('the changed-check planner runs both affected specs', ({ assert }) => {
    assert.deepEqual(planChecks(changed('bin/check_changed_plan.ts')).tests, [
      'tests/tooling/check_changed_plan.spec.ts',
      'tests/tooling/check_changed_runner.spec.ts',
    ])
  })

  test('the documentation checker runs its own spec', ({ assert }) => {
    assert.deepEqual(planChecks(changed('bin/docs_check.ts')).tests, [
      'tests/tooling/docs_check.spec.ts',
    ])
  })

  test('deleted files select checks but are never passed to a tool', ({ assert }) => {
    const plan = planChecks([
      { path: 'tests/old.spec.ts', deleted: true },
      { path: 'src/old.ts', deleted: true },
    ])
    assert.deepEqual(plan.lint, [])
    assert.isTrue(plan.typecheck)
    assert.equal(plan.tests, 'all')

    const specOnly = planChecks([{ path: 'tests/old.spec.ts', deleted: true }])
    assert.deepEqual(specOnly.tests, [])
    assert.isTrue(specOnly.typecheck)
  })
})

test.group('check:changed --static plan', () => {
  test('keeps changed specs but leaves out the full test suite and consumer gate', ({ assert }) => {
    const plan = planChecks(changed('src/scope.ts', 'tests/scope.spec.ts'), { staticOnly: true })
    assert.deepEqual(plan.tests, ['tests/scope.spec.ts'])
    assert.isFalse(plan.consumer)
    assert.deepEqual(plan.skipped, ['test suite', 'consumer'])
    assert.deepEqual(plan.lint, ['src/scope.ts', 'tests/scope.spec.ts'])
    assert.isTrue(plan.typecheck)
  })

  test('skips nothing when the change selects no suite', ({ assert }) => {
    const plan = planChecks(changed('tests/tooling/docs_check.spec.ts', 'README.md'), {
      staticOnly: true,
    })
    assert.deepEqual(plan.tests, ['tests/tooling/docs_check.spec.ts'])
    assert.deepEqual(plan.skipped, [])
  })
})

test.group('check:changed test outcome', () => {
  test('counts passed and failed tests, not skipped ones', ({ assert }) => {
    const output = '\u001b[32m PASSED \u001b[39m\nTests  104 passed, 2 skipped (106)\n'
    assert.deepEqual(readTestOutcome(output, 0), { passed: true, executed: 104 })
    assert.deepEqual(readTestOutcome('Tests  3 passed, 1 failed (4)', 1), {
      passed: false,
      executed: 4,
    })
  })

  test('rejects empty and unrecognized summaries', ({ assert }) => {
    for (const output of [
      '',
      ' NO TESTS EXECUTED ',
      'not a Japa summary',
      'Tests  not a count, 1 passed (1)',
      'Tests  1 passed (3)',
      'Tests  1 passed (1) trailing text',
      'Tests  1 passed (1)\nTests  0 failed (0)',
    ]) {
      assert.isFalse(readTestOutcome(output, 0).passed)
    }
    assert.deepEqual(readTestOutcome('', 0), { passed: false, executed: 0 })
  })

  test('rejects all-skipped, failed, and nonzero-exit summaries', ({ assert }) => {
    assert.deepEqual(readTestOutcome('Tests  0 passed, 1 skipped (1)', 0), {
      passed: false,
      executed: 0,
    })
    assert.deepEqual(readTestOutcome('Tests  0 passed, 1 failed (1)', 0), {
      passed: false,
      executed: 1,
    })
    assert.deepEqual(readTestOutcome('Tests  1 passed (1)', 1), {
      passed: false,
      executed: 1,
    })
  })

  test('accepts todo and expected-failure summaries with executed tests', ({ assert }) => {
    assert.deepEqual(readTestOutcome('Tests  1 passed, 1 todo (2)', 0), {
      passed: true,
      executed: 1,
    })
    assert.deepEqual(readTestOutcome('Tests  1 passed, 1 regression (2)', 0), {
      passed: true,
      executed: 2,
    })
    assert.deepEqual(readTestOutcome('Tests  1 regression (1)', 0), {
      passed: true,
      executed: 1,
    })
    assert.deepEqual(readTestOutcome('Tests  1 regression (1)', 1), {
      passed: false,
      executed: 1,
    })
    assert.deepEqual(readTestOutcome('Tests  2 todo (2)', 0), {
      passed: false,
      executed: 0,
    })
  })
})

test.group('check:changed consumer step', () => {
  test('keeps a DB_CLIENT=pg caller on its own PostgreSQL server', ({ assert }) => {
    assert.deepEqual(consumerStep({ DB_CLIENT: 'pg' }), {
      args: ['test:consumer', '--profile=latest', '--database=pg'],
      environment: { CONSUMER_PG_EXTERNAL: '1' },
    })
  })

  test('uses SQLite for any other database selection', ({ assert }) => {
    for (const client of [undefined, 'better-sqlite3', 'mysql2']) {
      assert.deepEqual(consumerStep({ DB_CLIENT: client }), {
        args: ['test:consumer', '--profile=latest', '--database=sqlite'],
        environment: {},
      })
    }
  })
})
