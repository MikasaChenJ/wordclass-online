import { isIP } from 'node:net'

export const localHost = '127.0.0.1'
export const serviceDatabaseRole = 'wordclass_service'

function validatedDatabaseUrl(value: string | undefined): string {
  if (!value) throw new Error('Set DATABASE_URL to a dedicated local PostgreSQL database')
  const url = new URL(value)
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== localHost || url.search || url.hash || !/^\/[^/]+$/.test(url.pathname)) {
    throw new Error('Use a PostgreSQL URL at 127.0.0.1 with a database name and no URL overrides')
  }
  return value
}

export function localDatabaseUrl(value = process.env.DATABASE_URL): string {
  if (process.env.NODE_ENV === 'production') throw new Error('Use a separate maintenance process for database migrations and account bootstrap')
  return validatedDatabaseUrl(value)
}

export function publicHttpsOrigin(value: string | undefined): string {
  let url: URL | undefined
  try { url = new URL(value ?? '') } catch { /* The configuration error below applies. */ }
  const labels = url?.hostname.split('.') ?? []
  if (!url || url.origin !== value || url.protocol !== 'https:' || isIP(url.hostname) || labels.length < 2
    || !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new Error('Set WC_PUBLIC_ORIGIN to a canonical HTTPS DNS origin with no trailing slash')
  }
  return url.origin
}

export function productionProxyToken(value: string | undefined): string {
  if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
    throw new Error('Set WC_PROXY_TOKEN to a random 32-byte base64url token')
  }
  return value
}

export function appConfig(env: NodeJS.ProcessEnv = process.env) {
  const port = Number(env.PORT ?? 5190)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')
  const local = { bind: localHost, port, databaseUrl: validatedDatabaseUrl(env.DATABASE_URL) }
  if (env.NODE_ENV !== 'production') {
    if (env.WC_ENABLE_HTTPS_PILOT !== undefined || env.WC_PUBLIC_ORIGIN !== undefined || env.WC_PROXY_TOKEN !== undefined) {
      throw new Error('HTTPS pilot configuration requires NODE_ENV=production')
    }
    return { ...local, origin: `http://${localHost}:${port}`, production: false as const }
  }
  if (env.WC_ENABLE_HTTPS_PILOT !== '1') throw new Error('Production is disabled without WC_ENABLE_HTTPS_PILOT=1')
  const databaseUrl = new URL(local.databaseUrl)
  if (databaseUrl.username !== serviceDatabaseRole || !databaseUrl.password) {
    throw new Error(`Production DATABASE_URL must use the ${serviceDatabaseRole} role and its own password`)
  }
  return { ...local, origin: publicHttpsOrigin(env.WC_PUBLIC_ORIGIN), production: true as const, proxyToken: productionProxyToken(env.WC_PROXY_TOKEN) }
}
