// A throwaway PostgreSQL cluster for tests: initdb in a temp dir, random port, removed afterwards.
// Never touches any other database on the machine. No Docker needed.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CANDIDATE_BINS = [process.env.PG_BIN, '/opt/homebrew/opt/postgresql@16/bin', '/opt/homebrew/opt/postgresql@17/bin', '/usr/lib/postgresql/16/bin', '/usr/local/bin'].filter(Boolean) as string[]

export function pgBin(): string {
  const found = CANDIDATE_BINS.find((dir) => existsSync(join(dir, 'initdb')))
  if (!found) throw new Error('PostgreSQL binaries not found. Install PostgreSQL 16 or set PG_BIN to its bin directory.')
  return found
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number }
      srv.close(() => resolve(port))
    })
    srv.on('error', reject)
  })
}

export type Cluster = { port: number; dir: string; stop: () => Promise<void> }

export async function startCluster(): Promise<Cluster> {
  const bin = pgBin()
  const dir = mkdtempSync(join(tmpdir(), 'wc-pg-'))
  const data = join(dir, 'data')
  execFileSync(join(bin, 'initdb'), ['-D', data, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--no-sync'], { stdio: 'pipe' })
  const port = await freePort()
  const proc: ChildProcess = spawn(join(bin, 'postgres'), ['-D', data, '-p', String(port), '-h', '127.0.0.1', '-k', dir, '-c', 'fsync=off', '-c', 'full_page_writes=off', '-c', 'synchronous_commit=off'], { stdio: 'pipe' })
  let log = ''
  proc.stderr?.on('data', (d) => (log += String(d)))
  // wait until it accepts connections
  const deadline = Date.now() + 20_000
  for (;;) {
    try {
      execFileSync(join(bin, 'pg_isready'), ['-h', '127.0.0.1', '-p', String(port)], { stdio: 'pipe' })
      break
    } catch {
      if (Date.now() > deadline) {
        proc.kill('SIGKILL')
        throw new Error(`PostgreSQL did not start in time:\n${log}`)
      }
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  return {
    port,
    dir,
    stop: async () => {
      const exited = new Promise<void>((resolve) => proc.once('exit', () => resolve()))
      proc.kill('SIGTERM')
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))])
      proc.kill('SIGKILL')
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
