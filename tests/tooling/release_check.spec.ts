/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'

const releaseCheck = fileURLToPath(new URL('../../bin/release_check.sh', import.meta.url))
const version = '0.0.0-wp6-test'

/** The references releasing step 2 updates, each naming `release`. */
function versionReferences(release: string) {
  const install = `pnpm add https://github.com/example/release-check-fixture/releases/download/v${release}/release-check-fixture-${release}.tgz luxon\n`
  return {
    'README.md': `# Fixture\n\n${install}`,
    'README-AGENTS.md': `# Fixture\n\n${install}`,
    'docs/guide/getting-started.md': `It checks out the [\`v${release}\` release tag](https://github.com/example/release-check-fixture/tree/v${release}).\n\ngit checkout --detach v${release}\n\nThis guide targets the \`v${release}\` tag selected above.\n`,
    'docs/reference/README.md': `This reference documents the public API of \`${release}\`.\n`,
  }
}

async function fixture(cleanup: (fn: () => Promise<void>) => void) {
  const root = await mkdtemp(join(tmpdir(), 'release-check-'))
  cleanup(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'bin'), { recursive: true })
  await mkdir(join(root, 'fake-bin'))
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'release-check-fixture', version })
  )
  await writeFile(
    join(root, 'CHANGELOG.md'),
    `# Changelog\n\n## ${version} - 2026-11-03\n\nFixture notes.\n`
  )
  for (const [file, text] of Object.entries(versionReferences(version))) {
    await mkdir(join(root, file, '..'), { recursive: true })
    await writeFile(join(root, file), text)
  }
  execFileSync('git', ['init', '--quiet'], { cwd: root })
  execFileSync('git', ['config', 'user.name', 'Release Check Test'], { cwd: root })
  execFileSync('git', ['config', 'user.email', 'release-check@example.test'], { cwd: root })
  execFileSync('git', ['commit', '--allow-empty', '--quiet', '-m', 'initialize fixture'], {
    cwd: root,
  })
  return root
}

function runReleaseCheck(root: string) {
  return spawnSync('bash', [releaseCheck], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${join(root, 'fake-bin')}:${process.env.PATH}`,
      GITHUB_REPOSITORY: 'example/release-check-fixture',
      GITHUB_SHA: 'a'.repeat(40),
      GITHUB_OUTPUT: join(root, 'github-output'),
    },
  })
}

async function packingFixture(cleanup: (fn: () => Promise<void>) => void, changelog: string) {
  const root = await fixture(cleanup)
  await writeFile(join(root, 'CHANGELOG.md'), changelog)
  const fakePnpm = join(root, 'fake-bin/pnpm')
  await writeFile(
    fakePnpm,
    `#!/usr/bin/env bash\nset -euo pipefail\ncase "$1" in\n  build) ;;\n  pack) printf 'fixture tarball' > tmp/release/release-check.tgz ;;\n  *) echo "unexpected pnpm command: $*" >&2; exit 2 ;;\nesac\n`
  )
  await chmod(fakePnpm, 0o755)
  return root
}

test.group('release check', () => {
  test('rejects a version whose tag already exists', async ({ assert, cleanup }) => {
    const root = await fixture(cleanup)
    execFileSync('git', ['tag', `v${version}`], { cwd: root })

    const result = runReleaseCheck(root)

    assert.notEqual(result.status, 0)
    assert.include(result.stderr, `tag v${version} already exists`)
  })

  test('requires a dated heading for the package version', async ({ assert, cleanup }) => {
    const root = await fixture(cleanup)
    await writeFile(join(root, 'CHANGELOG.md'), '# Changelog\n\n## Unreleased\n')

    const result = runReleaseCheck(root)

    assert.notEqual(result.status, 0)
    assert.include(result.stderr, `CHANGELOG.md has no '## ${version} - YYYY-MM-DD' heading`)
  })

  test('rejects entries under a bracketed, padded, dated or lowercase Unreleased heading', async ({
    assert,
    cleanup,
  }) => {
    const headings = [
      '## [Unreleased]',
      '## Unreleased  ',
      '## Unreleased\r',
      '## Unreleased - 2026-11-05',
      '## unreleased',
    ]
    for (const heading of headings) {
      const root = await packingFixture(
        cleanup,
        `# Changelog\n\n${heading}\n\n- Pending.\n\n## ${version} - 2026-11-03\n\nFixture notes.\n`
      )

      const result = runReleaseCheck(root)

      assert.notEqual(result.status, 0, heading)
      assert.include(result.stderr, "entries under '## Unreleased'")
    }
  })

  test('accepts an empty Unreleased section above the released version', async ({
    assert,
    cleanup,
  }) => {
    const root = await packingFixture(
      cleanup,
      `# Changelog\n\n## Unreleased\n\n## ${version} - 2026-11-03\n\nFixture notes.\n`
    )

    const result = runReleaseCheck(root)

    assert.equal(result.status, 0, result.stderr)
  })

  test('refuses entries under Unreleased, which the tarball would ship', async ({
    assert,
    cleanup,
  }) => {
    const root = await fixture(cleanup)
    await writeFile(
      join(root, 'CHANGELOG.md'),
      `# Changelog\n\n## Unreleased\n\n- Later change\n\n## ${version} - 2026-11-03\n\nFixture notes.\n`
    )

    const result = runReleaseCheck(root)

    assert.notEqual(result.status, 0)
    assert.include(result.stderr, "entries under '## Unreleased'")
  })

  test('matches the version heading literally', async ({ assert, cleanup }) => {
    const root = await fixture(cleanup)
    await writeFile(
      join(root, 'CHANGELOG.md'),
      `# Changelog\n\n## ${version.replaceAll('.', 'x')} - 2026-11-03\n\nFixture notes.\n`
    )

    const result = runReleaseCheck(root)

    assert.notEqual(result.status, 0)
    assert.include(result.stderr, `CHANGELOG.md has no '## ${version} - YYYY-MM-DD' heading`)
  })

  test('writes only the exact version section into the release notes', async ({
    assert,
    cleanup,
  }) => {
    const root = await packingFixture(
      cleanup,
      `# Changelog\n\n## ${version} - 2026-11-03\n\n- Current\n\n## ${version.replaceAll('.', 'a')} - 2025-01-01\n\n- Other\n`
    )

    const result = runReleaseCheck(root)

    assert.equal(result.status, 0, result.stderr)
    const notes = await readFile(join(root, 'tmp/release/notes.md'), 'utf8')
    assert.include(notes, '- Current')
    assert.notInclude(notes, '- Other')
  })

  test('rejects a stale version reference that releasing step 2 lists', async ({
    assert,
    cleanup,
  }) => {
    const stale = versionReferences('0.0.0-stale')
    for (const file of Object.keys(stale) as (keyof typeof stale)[]) {
      const root = await packingFixture(
        cleanup,
        `# Changelog\n\n## ${version} - 2026-11-03\n\nFixture notes.\n`
      )
      await writeFile(join(root, file), stale[file])

      const result = runReleaseCheck(root)

      assert.notEqual(result.status, 0, file)
      assert.include(result.stderr, `${file} does not name version ${version}`)
    }
  })

  test('rejects a getting-started guide that names an older tag in one place', async ({
    assert,
    cleanup,
  }) => {
    const root = await packingFixture(
      cleanup,
      `# Changelog\n\n## ${version} - 2026-11-03\n\nFixture notes.\n`
    )
    const guide = join(root, 'docs/guide/getting-started.md')
    const text = await readFile(guide, 'utf8')
    await writeFile(guide, text.replace(`--detach v${version}`, '--detach v0.0.0-stale'))

    const result = runReleaseCheck(root)

    assert.notEqual(result.status, 0)
    assert.include(result.stderr, `docs/guide/getting-started.md does not name version ${version}`)
  })

  test('packs the release, writes install notes and gives the release job its outputs', async ({
    assert,
    cleanup,
  }) => {
    const root = await fixture(cleanup)
    const fakePnpm = join(root, 'fake-bin/pnpm')
    await writeFile(
      fakePnpm,
      `#!/usr/bin/env bash\nset -euo pipefail\ncase "$1" in\n  build) ;;\n  pack) printf 'fixture tarball' > tmp/release/release-check.tgz ;;\n  *) echo "unexpected pnpm command: $*" >&2; exit 2 ;;\nesac\n`
    )
    await chmod(fakePnpm, 0o755)

    const result = runReleaseCheck(root)

    assert.equal(result.status, 0, result.stderr)
    assert.include(result.stdout, `ready: v${version} tmp/release/release-check.tgz`)
    const notes = await readFile(join(root, 'tmp/release/notes.md'), 'utf8')
    assert.include(
      notes,
      `pnpm add https://github.com/example/release-check-fixture/releases/download/v${version}/release-check.tgz`
    )
    assert.match(notes, /SHA-256: `[a-f0-9]{64}`/)
    assert.match(
      await readFile(join(root, 'github-output'), 'utf8'),
      new RegExp(
        `^version=${version}\\ntarball=release-check\.tgz\\nsha256=[a-f0-9]{64}\\ncommit=[a-f0-9]{40}\\nnotes_sha256=[a-f0-9]{64}\\n$`
      )
    )
  })
})
