/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const packageName = '@kevinjohn/adonisjs-lucid-soft-delete'
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
export const fixtureRoot = join(repoRoot, 'examples/app')

if (Number(process.versions.node.split('.')[0]) !== 24) {
  throw new Error(`The installed-consumer gate requires Node 24; found ${process.versions.node}`)
}

export type Profile = 'floor' | 'latest'
export type Database = 'sqlite' | 'pg'

const usage =
  'Usage: node bin/test_consumer.ts [--profile=floor|latest|all] [--database=sqlite|pg|all]'
const options = new Map<string, string>()
for (const argument of process.argv.slice(2)) {
  const match = argument.match(/^--(profile|database)=(.+)$/)
  if (!match || options.has(match[1])) throw new Error(usage)
  options.set(match[1], match[2])
}
const profile = options.get('profile') ?? 'all'
const database = options.get('database') ?? 'all'
if (!['floor', 'latest', 'all'].includes(profile) || !['sqlite', 'pg', 'all'].includes(database)) {
  throw new Error(usage)
}

export const profiles: Profile[] = profile === 'all' ? ['floor', 'latest'] : [profile as Profile]
export const databases: Database[] = database === 'all' ? ['sqlite', 'pg'] : [database as Database]
/** CI and Docker runs supply their own PostgreSQL; otherwise `bin/pg.sh` manages one. */
export const externalPostgres = process.env.CONSUMER_PG_EXTERNAL === '1'

export const tempRoot = await mkdtemp(join(tmpdir(), 'adonisjs-lucid-soft-delete-consumer-'))

export function readConsumerEnvironment(appRoot: string, selected: Database) {
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    CI: 'true',
    NODE_ENV: 'test',
    PORT: process.env.PORT ?? '3333',
    HOST: process.env.HOST ?? 'localhost',
    APP_URL: process.env.APP_URL ?? 'http://localhost:3333',
    LOG_LEVEL: process.env.LOG_LEVEL ?? 'error',
    APP_KEY: process.env.APP_KEY ?? 'base64:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
  }
  if (selected === 'sqlite') {
    return {
      ...environment,
      DB_CLIENT: 'better-sqlite3',
      DB_DATABASE: join(appRoot, 'tmp', 'consumer.sqlite3'),
    }
  }
  if (externalPostgres) return { ...environment, DB_CLIENT: 'pg' }
  // A managed run targets only the cluster `bin/pg.sh` starts, whatever the caller exported.
  const managed = Object.fromEntries(
    Object.entries(environment).filter(([name]) => !name.startsWith('PG'))
  )
  return {
    ...managed,
    DB_CLIENT: 'pg',
    DB_HOST: '127.0.0.1',
    DB_PORT: process.env.DB_PORT ?? '55432',
    DB_USER: 'package_test',
    DB_PASSWORD: '',
    DB_DATABASE: 'package_test',
  }
}
