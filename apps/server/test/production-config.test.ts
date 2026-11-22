import { describe, expect, it } from 'vitest'
import { appConfig, localDatabaseUrl } from '../src/local-config.ts'

const database = 'postgresql://wordclass_service:synthetic-password@127.0.0.1/wordclass'
const token = 'a'.repeat(43)
const production = {
  NODE_ENV: 'production', WC_ENABLE_HTTPS_PILOT: '1', WC_PUBLIC_ORIGIN: 'https://school.example',
  WC_PROXY_TOKEN: token, DATABASE_URL: database,
}

describe('entrypoint configuration', () => {
  it('keeps the normal local server and CLI on loopback', () => {
    expect(appConfig({ PORT: '5200', DATABASE_URL: database })).toEqual({
      bind: '127.0.0.1', port: 5200, databaseUrl: database, origin: 'http://127.0.0.1:5200', production: false,
    })
    expect(localDatabaseUrl(database)).toBe(database)
  })

  it('binds a production pilot only to loopback even with a public HTTPS origin', () => {
    expect(appConfig(production)).toEqual({
      bind: '127.0.0.1', port: 5190, databaseUrl: database, origin: 'https://school.example', production: true, proxyToken: token,
    })
  })

  it('does not silently fall back to local mode when production or proxy settings are incomplete', () => {
    expect(() => appConfig({ ...production, WC_ENABLE_HTTPS_PILOT: undefined })).toThrow(/WC_ENABLE_HTTPS_PILOT/)
    expect(() => appConfig({ ...production, WC_PROXY_TOKEN: undefined })).toThrow(/WC_PROXY_TOKEN/)
    expect(() => appConfig({ ...production, WC_PROXY_TOKEN: 'short' })).toThrow(/WC_PROXY_TOKEN/)
    expect(() => appConfig({ ...production, NODE_ENV: 'development' })).toThrow(/production/)
    expect(() => appConfig({ ...production, WC_PUBLIC_ORIGIN: undefined })).toThrow(/WC_PUBLIC_ORIGIN/)
  })

  it.each(['http://school.example', 'https://School.example', 'https://school.example/a', 'https://school.example/',
    'https://school.example?x=1', 'https://school.example#one', 'https://fake@school.example', 'https://127.0.0.1',
    'https://localhost', 'https://school.example.', 'https://a..example'])(
    'rejects unusable public origins: %s', (origin) => {
      expect(() => appConfig({ ...production, WC_PUBLIC_ORIGIN: origin })).toThrow(/WC_PUBLIC_ORIGIN/)
    },
  )

  it('still requires a named loopback database and valid TCP port', () => {
    expect(() => appConfig({ ...production, DATABASE_URL: 'postgresql://user@host.example/wordclass' })).toThrow(/127\.0\.0\.1/)
    expect(() => appConfig({ ...production, DATABASE_URL: `${database}?options=-c%20role=postgres` })).toThrow(/URL overrides/)
    expect(() => appConfig({ ...production, PORT: '65536' })).toThrow(/PORT/)
  })
})
