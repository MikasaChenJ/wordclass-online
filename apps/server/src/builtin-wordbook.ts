import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { Pool } from 'pg'
import readXlsxFile from 'read-excel-file/node'
import { transaction } from './db/workspace.ts'
import { checkWorkbookArchive, checkWorkbookFile, parseWordbookSheets } from './wordbook-sheet.ts'

const name = '总词库'
const defaultCatalogId = '00000000-0000-4000-8000-000000000009'

export async function installBuiltinWordbook(pool: Pool, path: string) {
  const file = await stat(path)
  checkWorkbookFile({ name: basename(path), size: file.isFile() ? file.size : 0 })
  const buffer = await readFile(path)
  checkWorkbookArchive(buffer)
  const { words } = parseWordbookSheets(await readXlsxFile(buffer))
  return transaction(pool, async (db) => {
    // This conflicts with tenant creation, so each tenant is covered by backfill or its INSERT trigger.
    await db.query('LOCK TABLE tenants IN SHARE ROW EXCLUSIVE MODE')
    const payload = JSON.stringify(words)
    const { rows: [current] } = await db.query<{ matches: boolean }>('SELECT words = $2::jsonb AS matches FROM system_wordbook_catalog WHERE id = $1', [defaultCatalogId, payload])
    if (current && !current.matches) throw new Error('已安装不同的总词库；为保留现有学习进度，不能从此命令覆盖。')
    if (current) return { entries: words.length, workspaces: 0 }
    await db.query('SELECT wc_publish_system_wordbook($1, $2, NULL, $3::jsonb, NULL)', [defaultCatalogId, name, payload])
    const { rows: [count] } = await db.query<{ count: number }>('SELECT count(*)::int AS count FROM wordbooks WHERE catalog_id = $1', [defaultCatalogId])
    return { entries: words.length, workspaces: count!.count }
  })
}
