#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { chmodSync, closeSync, existsSync, openSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

const pgBin = process.env.PG_BIN ?? ''
const tool = (name) => (pgBin ? join(pgBin, name) : name)
const dbNamePattern = /^[A-Za-z_][A-Za-z0-9_]*$/
const restoreNamePattern = /^wc_restore_[a-z0-9_]+$/

function fail(message) {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

function runTool(name, args) {
  const result = spawnSync(tool(name), args, { encoding: 'utf8', env: process.env })
  if (result.error) fail(`${name} failed: ${result.error.message}`)
  if (result.status !== 0) fail(result.stderr.trim() || `${name} exited with code ${result.status}`)
  return result.stdout
}

function backup(sourceDb, archivePath) {
  if (!sourceDb || !archivePath) fail('Usage: db-snapshot.mjs backup <database> <archive>')
  if (!dbNamePattern.test(sourceDb)) fail(`Invalid database name: ${sourceDb}`)
  if (existsSync(archivePath)) fail(`Backup archive already exists: ${archivePath}`)
  let fd
  try {
    fd = openSync(archivePath, 'wx', 0o600)
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error))
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
  const result = spawnSync(tool('pg_dump'), [
    '--format=custom',
    '--no-owner',
    '--exclude-table-data=public.sessions',
    '--exclude-table-data=public.platform_sessions',
    '--file', archivePath,
    sourceDb,
  ], { encoding: 'utf8', env: process.env })
  if (result.error || result.status !== 0) {
    try { unlinkSync(archivePath) } catch { /* ignore cleanup error */ }
    fail(result.error ? `pg_dump failed: ${result.error.message}` : (result.stderr.trim() || `pg_dump exited with code ${result.status}`))
  }
  chmodSync(archivePath, 0o600)
}

function restoreRoles() {
  const sql = `
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wordclass_runtime') THEN
        CREATE ROLE wordclass_runtime NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wordclass_platform') THEN
        CREATE ROLE wordclass_platform NOLOGIN;
      END IF;
    END $$;
  `
  runTool('psql', ['-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', sql])
}

function readArchiveSourceDb(archivePath) {
  const listing = runTool('pg_restore', ['--list', archivePath])
  const match = listing.match(/^;\s*dbname:\s*(\S+)/m)
  return match?.[1] ?? null
}

function restore(archivePath, targetDb) {
  if (!archivePath || !targetDb) fail('Usage: db-snapshot.mjs restore <archive> <target_database>')
  if (!existsSync(archivePath)) fail(`Backup archive does not exist: ${archivePath}`)
  const sourceDb = readArchiveSourceDb(archivePath)
  if (sourceDb && targetDb === sourceDb) {
    fail(`Refusing to restore into the source database: ${targetDb}`)
  }
  if (!restoreNamePattern.test(targetDb)) {
    fail(`Target database name must start with wc_restore_ and use lowercase letters, digits, or underscores: ${targetDb}`)
  }
  const isSuper = runTool('psql', ['-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1', '-c',
    'SELECT rolsuper FROM pg_roles WHERE rolname = current_user']).trim()
  if (isSuper === 't') {
    fail('Restore must run as a non-superuser role')
  }
  runTool('psql', ['-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE ${targetDb}`])
  runTool('pg_restore', ['--no-owner', '--exit-on-error', '--dbname', targetDb, archivePath])
}

const [command, ...args] = process.argv.slice(2)
if (command === 'backup') backup(args[0], args[1])
else if (command === 'restore-roles') restoreRoles()
else if (command === 'restore') restore(args[0], args[1])
else fail('Usage: db-snapshot.mjs <backup|restore-roles|restore> ...')
