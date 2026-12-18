#!/usr/bin/env node

/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  suppliedCandidateArchive,
  writeConsumerEvidence,
  type CandidateArchive,
} from './helpers/consumer_archive.ts'
import { runConsumerApp } from './helpers/consumer/consumer_app.ts'
import { interruptionExitCode, runCommand } from './helpers/consumer/harness.ts'
import { startManagedPostgres } from './helpers/consumer/managed_postgres.ts'
import {
  databases,
  externalPostgres,
  profiles,
  repoRoot,
  tempRoot,
} from './helpers/consumer/settings.ts'

async function packCandidate(): Promise<CandidateArchive> {
  const sourceManifest = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8')) as {
    name: string
    version: string
  }
  const supplied = await suppliedCandidateArchive(sourceManifest.name, sourceManifest.version)
  if (supplied) return supplied
  runCommand({ command: 'pnpm', args: ['build'], cwd: repoRoot })
  const destination = join(tempRoot, 'package')
  await mkdir(destination)
  runCommand({ command: 'pnpm', args: ['pack', '--pack-destination', destination], cwd: repoRoot })
  const destinationEntries = await readdir(destination)
  const archives = destinationEntries.filter((name) => name.endsWith('.tgz'))
  if (archives.length !== 1) {
    throw new Error(`Expected one packed package archive; found ${archives.length}`)
  }
  const path = join(destination, archives[0])
  return {
    path,
    sha256: createHash('sha256')
      .update(await readFile(path))
      .digest('hex'),
    name: sourceManifest.name,
    version: sourceManifest.version,
  }
}

const postgres = { owned: false }

function startPostgres() {
  if (!databases.includes('pg') || externalPostgres) return
  startManagedPostgres(
    {
      isRunning: () => spawnSync('bash', ['bin/pg.sh', 'status'], { cwd: repoRoot }).status === 0,
      start: () =>
        runCommand({ command: 'bash', args: ['bin/pg.sh', 'start'], cwd: repoRoot, cleanup: true }),
    },
    postgres
  )
}

try {
  const archive = await packCandidate()
  startPostgres()
  for (const profile of profiles) {
    const result = await runConsumerApp(archive, profile)
    console.log(`\nInstalled-consumer gate passed (${profile}: ${databases.join(', ')})`)
    console.log(`Installed package: ${result.installedPath}`)
    console.log(`Installed version: ${result.version}`)
    await writeConsumerEvidence(archive, profile, databases[0] ?? '')
  }
  await rm(tempRoot, { recursive: true, force: true })
} catch (error) {
  console.error(error?.stack ?? error)
  console.error(`Consumer run directory kept for inspection: ${tempRoot}`)
  process.exitCode = 1
} finally {
  if (postgres.owned) {
    try {
      runCommand({ command: 'bash', args: ['bin/pg.sh', 'stop'], cwd: repoRoot, cleanup: true })
    } catch (error) {
      console.error(error?.stack ?? error)
      process.exitCode = 1
    }
  }
}
// Let a pending signal handler run before choosing the exit code.
await new Promise((resolve) => setImmediate(resolve))
process.exitCode = interruptionExitCode() ?? process.exitCode
