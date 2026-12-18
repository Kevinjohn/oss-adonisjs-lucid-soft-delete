/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import assert from 'node:assert/strict'
import { readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { verifyInstalledCandidate, type CandidateArchive } from '../consumer_archive.ts'
import { copyFixture } from './fixture.ts'
import { runCommand } from './harness.ts'
import { verifyAppPostgresSchema, verifyPostgresMigration, withPostgresSchema } from './postgres.ts'
import {
  type Database,
  type Profile,
  databases,
  fixtureRoot,
  packageName,
  readConsumerEnvironment,
  repoRoot,
  tempRoot,
} from './settings.ts'

/** Lucid 22 requires Luxon ^3.4.4, above this package's own ^3.0.0 Luxon peer floor. */
const floorPeers = {
  '@adonisjs/assembler': '8.0.0',
  '@adonisjs/core': '7.0.0',
  '@adonisjs/lucid': '22.0.0',
  'luxon': '3.4.4',
}

async function installPackedPackage(appRoot: string, archive: string, profile: Profile) {
  const manifestPath = join(appRoot, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.dependencies ??= {}
  manifest.dependencies[packageName] = `file:${archive}`
  // Compile the same freshly installed declarations with both advertised compiler versions.
  manifest.devDependencies.typescript6 = 'npm:typescript@6.0.3'
  if (profile === 'floor') {
    for (const [name, version] of Object.entries(floorPeers)) {
      delete manifest.devDependencies?.[name]
      manifest.dependencies[name] = version
    }
  }
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  if (profile === 'latest') {
    await rm(join(appRoot, 'pnpm-lock.yaml'))
  }
  runCommand({ command: 'pnpm', args: ['install', '--no-frozen-lockfile'], cwd: appRoot })
}

/** The packed package must resolve exactly the floor peers, not a newer copy. */
async function verifyFloorPeers(appRoot: string) {
  const packageModules = join(await realpath(join(appRoot, 'node_modules', packageName)), '../..')
  for (const [name, version] of Object.entries(floorPeers)) {
    for (const modules of [join(appRoot, 'node_modules'), packageModules]) {
      const installed = JSON.parse(await readFile(join(modules, name, 'package.json'), 'utf8'))
      assert.equal(
        installed.version,
        version,
        `${name} resolved ${installed.version} in ${modules}`
      )
    }
  }
}

async function inspectInstalledPackage(appRoot: string, archive: CandidateArchive) {
  const packageRoot = join(appRoot, 'node_modules', packageName)
  const installedPath = await realpath(packageRoot)
  const appModules = await realpath(join(appRoot, 'node_modules'))
  const sourceRoot = await realpath(repoRoot)
  assert.ok(
    installedPath.startsWith(`${appModules}${sep}`),
    `Installed package resolves outside the temporary consumer: ${installedPath}`
  )
  await verifyInstalledCandidate(archive, installedPath)
  assert.ok(
    !installedPath.startsWith(`${sourceRoot}${sep}`),
    `Installed package resolves to repository source: ${installedPath}`
  )

  const metadata = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'))
  assert.equal(metadata.name, packageName)
  const storeEntries = await readdir(join(appModules, '.pnpm'))
  const copies = storeEntries.filter((entry) =>
    entry.startsWith('@kevinjohn+adonisjs-lucid-soft-delete@')
  )
  assert.equal(copies.length, 1, `Expected one installed package copy; found ${copies.length}`)

  const license = await readFile(join(packageRoot, 'LICENSE.md'), 'utf8')
  assert.match(license, /Copyright \(c\) 2024 Lookin Anton/)
  assert.match(license, /Copyright \(c\) 2026 Kevinjohn Gallagher/)

  const bundle = await readFile(join(packageRoot, 'build/index.js'), 'utf8')
  assert.ok(!bundle.includes('class ModelQueryBuilder'), 'Lucid was bundled into the package')

  return {
    installedPath,
    version: metadata.version,
  }
}

async function verifyPublicApi(appRoot: string, environment: NodeJS.ProcessEnv) {
  await writeFile(
    join(appRoot, 'package_exports.ts'),
    `import { compose } from '@adonisjs/core/helpers'
import { BaseModel } from '@adonisjs/lucid/orm'
import { SOFT_DELETES, withSoftDeletes, hasSoftDeletes } from '${packageName}'
import type { SoftDeleteReceipt, BulkReceiptOptions, SoftDeletesInstance } from '${packageName}/types'
import type { SoftDeleteReceipt as CompatibilityReceipt } from '${packageName}/types/index'
import type {} from '${packageName}/types/querybuilder'
import Provider from '${packageName}/lucid_soft_delete_provider'
import { extendModelQueryBuilder } from '${packageName}/bindings'

class Example extends compose(BaseModel, withSoftDeletes) {}
export function verifyContract(candidate: unknown, model: typeof BaseModel, example: Example, options: BulkReceiptOptions) {
  const instance: SoftDeletesInstance = example
  const receipt: Promise<SoftDeleteReceipt> = Example.query().onlyTrashed().softDelete({ receipt: true })
  const compatibilityReceipt: Promise<CompatibilityReceipt> = receipt
  const count: Promise<number> = Example.query().withTrashed().restore()
  if (hasSoftDeletes(candidate)) {
    const marker: true = candidate[SOFT_DELETES]
    void marker
    // @ts-expect-error An unknown value gains only the marker.
    void candidate.query
  }
  if (hasSoftDeletes(model)) model.query().withTrashed()
  return [instance, receipt, compatibilityReceipt, count, options, Provider, extendModelQueryBuilder]
}
`
  )

  runCommand({
    command: process.execPath,
    args: [
      '--input-type=module',
      '-e',
      `import assert from 'node:assert/strict'; import { errors } from '${packageName}'; const error = new errors.E_MODEL_SOFT_DELETE('User'); assert.ok(error instanceof errors.ModelSoftDeleteException); assert.equal(error.code, 'E_MODEL_SOFT_DELETE')`,
    ],
    cwd: appRoot,
    environment,
  })
}

/** Exercise distinct compiler executables, even if pnpm's shared tsc shim selects one. */
function typecheckPublicApi(appRoot: string, environment: NodeJS.ProcessEnv) {
  for (const [name, version] of [
    ['typescript', '5.9.3'],
    ['typescript6', '6.0.3'],
  ]) {
    const compiler = `node_modules/${name}/bin/tsc`
    assert.equal(
      runCommand({
        command: process.execPath,
        args: [compiler, '--version'],
        cwd: appRoot,
        environment,
      }).trim(),
      `Version ${version}`
    )
    runCommand({
      command: process.execPath,
      args: [compiler, '--noEmit'],
      cwd: appRoot,
      environment,
    })
  }
}

function runAceCommand(
  appRoot: string,
  environment: NodeJS.ProcessEnv,
  command: string,
  ...arguments_: string[]
) {
  return runCommand({
    command: process.execPath,
    args: ['ace', command, ...arguments_],
    cwd: appRoot,
    environment,
  })
}

async function configureTwice(appRoot: string, environment: NodeJS.ProcessEnv) {
  const countRegistrations = async () => {
    const rc = await readFile(join(appRoot, 'adonisrc.ts'), 'utf8')
    return (rc.match(/@kevinjohn\/adonisjs-lucid-soft-delete\/lucid_soft_delete_provider/g) ?? [])
      .length
  }

  assert.equal(await countRegistrations(), 0, 'The fixture must start without the package provider')
  runAceCommand(appRoot, environment, 'configure', packageName)
  assert.equal(await countRegistrations(), 1, 'Configure must register the provider once')
  runAceCommand(appRoot, environment, 'configure', packageName)
  assert.equal(await countRegistrations(), 1, 'Repeated configure must not duplicate the provider')
}

/**
 * The example app's test bootstrap registers `dbAssertions` from `@adonisjs/lucid/plugins/db`,
 * which Lucid ships from 22.4.0. The floor run (Lucid 22.0.0) removes the plugin and the specs that
 * use it, and still runs the remaining soft-delete, restore, force-delete and trashed-scope tests.
 */
async function dropDatabaseAssertions(appRoot: string) {
  const testsRoot = join(appRoot, 'tests')
  for (const entry of await readdir(testsRoot, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    const contents = await readFile(file, 'utf8')
    if (contents.includes('db: dbAssert')) await rm(file)
  }
  const bootstrapPath = join(testsRoot, 'bootstrap.ts')
  const bootstrap = await readFile(bootstrapPath, 'utf8')
  const withoutPlugin = bootstrap
    .replace("import { dbAssertions } from '@adonisjs/lucid/plugins/db'\n", '')
    .replace(', dbAssertions(app)]', ']')
  assert.ok(!withoutPlugin.includes('dbAssertions'), 'The fixture bootstrap changed shape')
  await writeFile(bootstrapPath, withoutPlugin)
}

async function verifyConfiguredProviderResolves(appRoot: string, environment: NodeJS.ProcessEnv) {
  const rc = await readFile(join(appRoot, 'adonisrc.ts'), 'utf8')
  assert.match(
    rc,
    /@kevinjohn\/adonisjs-lucid-soft-delete\/lucid_soft_delete_provider/,
    'Configure must register the renamed provider export'
  )
  runCommand({
    command: process.execPath,
    args: [
      '--input-type=module',
      '-e',
      "await import('@kevinjohn/adonisjs-lucid-soft-delete/lucid_soft_delete_provider'); try { await import('@kevinjohn/adonisjs-lucid-soft-delete/provider'); throw new Error('The old provider subpath must not be exported') } catch (error) { if (error.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error }",
    ],
    cwd: appRoot,
    environment,
  })
}

/** The fixture ships a generated schema; each database must write its own copy. */
async function verifyGeneratedSchema(appRoot: string) {
  const schema = await readFile(join(appRoot, 'database/schema.ts'), 'utf8')
  const userSchema = schema.split('export class ').find((part) => part.startsWith('UserSchema '))
  assert.match(
    userSchema ?? '',
    /\bdeclare deletedAt\b/,
    'Generated UserSchema must have deletedAt'
  )
}

/** Japa exits 0 when no test matches, so require a nonzero passed count. */
function runTests(appRoot: string, environment: NodeJS.ProcessEnv) {
  const output = stripVTControlCharacters(runAceCommand(appRoot, environment, 'test'))
  const passed = Number(output.match(/Tests\s+(\d+) passed/)?.[1] ?? 0)
  assert.ok(passed > 0, 'The example app ran no tests')
}

/** Migrate one database and run the app's soft-delete tests against it. */
async function verifyDatabase(appRoot: string, selected: Database) {
  await withPostgresSchema(
    readConsumerEnvironment(appRoot, selected),
    async (environment, schema, client) => {
      if (schema) await verifyAppPostgresSchema(appRoot, environment, schema)
      await rm(join(appRoot, 'database/schema.ts'), { force: true })
      runAceCommand(appRoot, environment, 'schema:generate')
      runAceCommand(appRoot, environment, 'migration:run')
      if (schema && client) await verifyPostgresMigration(client, schema)
      await verifyGeneratedSchema(appRoot)
      // Compile against this database's generated schema before the next one replaces it.
      typecheckPublicApi(appRoot, environment)
      runTests(appRoot, environment)
    }
  )
}

/** Exercise the packed package as a dependency of a separate AdonisJS application. */
export async function runConsumerApp(archive: CandidateArchive, profile: Profile) {
  const appRoot = join(tempRoot, profile)
  await copyFixture(fixtureRoot, appRoot)
  if (profile === 'floor') await dropDatabaseAssertions(appRoot)
  await installPackedPackage(appRoot, archive.path, profile)
  if (profile === 'floor') await verifyFloorPeers(appRoot)
  const installed = await inspectInstalledPackage(appRoot, archive)
  const environment = readConsumerEnvironment(appRoot, 'sqlite')
  await verifyPublicApi(appRoot, environment)
  await configureTwice(appRoot, environment)
  await verifyConfiguredProviderResolves(appRoot, environment)
  for (const selected of databases) await verifyDatabase(appRoot, selected)
  runAceCommand(appRoot, environment, 'build')
  return { appRoot, ...installed }
}
