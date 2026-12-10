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
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { runConsumerApp } from './helpers/consumer/consumer_app.ts'
import { interruptionExitCode, runCommand } from './helpers/consumer/harness.ts'
import {
  databases,
  externalPostgres,
  profiles,
  repoRoot,
  tempRoot,
} from './helpers/consumer/settings.ts'

async function packCandidate() {
  runCommand({ command: 'pnpm', args: ['build'], cwd: repoRoot })
  const destination = join(tempRoot, 'package')
  await mkdir(destination)
  runCommand({ command: 'pnpm', args: ['pack', '--pack-destination', destination], cwd: repoRoot })
  const destinationEntries = await readdir(destination)
  const archives = destinationEntries.filter((name) => name.endsWith('.tgz'))
  if (archives.length !== 1) {
    throw new Error(`Expected one packed package archive; found ${archives.length}`)
  }
  return join(destination, archives[0])
}

const clusterInUse =
  'The bin/pg.sh cluster is already running for another run. Stop it with `pnpm pg:stop`, or ' +
  'set CONSUMER_PG_EXTERNAL=1 and DB_* to use a server you manage.'
let ownsPostgres = false

/**
 * Start the managed cluster unless one is supplied. A run uses only a cluster it started, so no
 * other run can stop it midway and this run never stops a cluster someone else relies on.
 */
function startPostgres() {
  if (!databases.includes('pg') || externalPostgres) return
  // `pg.sh status` exits 0 for a running cluster. Other states fail in `pg.sh start`, and
  // `pg.sh stop` refuses a cluster it cannot identify as its own.
  if (spawnSync('bash', ['bin/pg.sh', 'status'], { cwd: repoRoot }).status === 0) {
    throw new Error(clusterInUse)
  }
  // Own the cluster before starting it, so an interrupted start is still stopped. Stopping a
  // cluster that never started is a no-op.
  ownsPostgres = true
  const output = runCommand({
    command: 'bash',
    args: ['bin/pg.sh', 'start'],
    cwd: repoRoot,
    cleanup: true,
  })
  if (output.includes('already running')) {
    // Another run started it between the status check and this start.
    ownsPostgres = false
    throw new Error(clusterInUse)
  }
}

try {
  const archive = await packCandidate()
  startPostgres()
  for (const profile of profiles) {
    const result = await runConsumerApp(archive, profile)
    console.log(`\nInstalled-consumer gate passed (${profile}: ${databases.join(', ')})`)
    console.log(`Installed package: ${result.installedPath}`)
    console.log(`Installed version: ${result.version}`)
  }
  await rm(tempRoot, { recursive: true, force: true })
} catch (error) {
  console.error(error?.stack ?? error)
  console.error(`Consumer run directory kept for inspection: ${tempRoot}`)
  process.exitCode = 1
} finally {
  if (ownsPostgres) {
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
