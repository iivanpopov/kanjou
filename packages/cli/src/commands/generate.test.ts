/// <reference types="node" />

import { KanjouConfigError, KanjouMessageError } from '@kanjou/generator'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'

import { generate, KanjouBuildError, KanjouCliError } from '../../dist/index.mjs'

async function withTempCwd(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanjou-cli-generate-'))
  const prevCwd = process.cwd()
  process.chdir(dir)
  try {
    await fn(dir)
  } finally {
    process.chdir(prevCwd)
    await fs.rm(dir, { recursive: true, force: true })
  }
}

await it('Should emit single Register locales.kanjou.d.ts without @kanjou/plugin reference or virtual.kanjou.d.ts', async () => {
  await withTempCwd(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.writeFile(
      path.join(localesDir, 'en.ts'),
      'export default { greeting: "Hello {$user.name}" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({
        target: 'react',
        baseLocale: 'en',
        localesDir: './locales',
        dts: { outDir: './types' },
      }),
      'utf-8',
    )

    await generate()

    const dtsPath = path.join(dir, 'types', 'locales.kanjou.d.ts')
    const dts = await fs.readFile(dtsPath, 'utf-8')
    assert.match(dts, /declare module "@kanjou\/react"/)
    assert.match(dts, /interface Register/)
    assert.match(dts, /"user\.name": DefaultMessageValue/)
    assert.equal(dts.includes('@kanjou/plugin'), false)
    assert.equal(dts.includes('virtual:kanjou/'), false)
    await assert.rejects(() => fs.stat(path.join(dir, 'types', 'virtual.kanjou.d.ts')))
  })
})

await it('Should skip declaration emission when dts is false', async () => {
  await withTempCwd(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.writeFile(path.join(localesDir, 'en.ts'), 'export default { ok: "OK" }', 'utf-8')
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({
        target: 'core',
        baseLocale: 'en',
        localesDir: './locales',
        dts: false,
      }),
      'utf-8',
    )

    await generate()

    const entries = await fs.readdir(dir)
    assert.equal(entries.includes('locales.kanjou.d.ts'), false)
  })
})

await it('Should throw KanjouCliError with resolved localesDir and cause when baseLocale or localesDir is missing', async () => {
  await withTempCwd(async (dir) => {
    const realDir = await fs.realpath(dir)
    const localesDir = path.join(realDir, 'locales')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.writeFile(path.join(localesDir, 'fr.ts'), 'export default { ok: "Oui" }', 'utf-8')
    await fs.writeFile(
      path.join(realDir, 'kanjou.config.json'),
      JSON.stringify({ target: 'core', baseLocale: 'en', localesDir: './locales' }),
      'utf-8',
    )

    await assert.rejects(
      () => generate(),
      (err: unknown) => {
        assert.ok(err instanceof KanjouCliError)
        assert.equal(err.localesDir, localesDir)
        assert.ok(err.message.includes('en'))
        assert.ok(err.message.includes(localesDir))
        return true
      },
    )

    await fs.writeFile(
      path.join(realDir, 'kanjou.config.json'),
      JSON.stringify({ target: 'core', baseLocale: 'en', localesDir: './missing-dir' }),
      'utf-8',
    )

    const missingDir = path.join(realDir, 'missing-dir')
    await assert.rejects(
      () => generate(),
      (err: unknown) => {
        assert.ok(err instanceof KanjouCliError)
        assert.equal(err.localesDir, missingDir)
        assert.ok(err.message.includes(missingDir))
        assert.ok(err.cause instanceof Error)
        return true
      },
    )
  })
})

await it('Should propagate KanjouMessageError and KanjouConfigError without wrapping on generate()', async () => {
  await withTempCwd(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.writeFile(
      path.join(localesDir, 'en.ts'),
      'export default { broken: "Hello {name" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ target: 'core', baseLocale: 'en', localesDir: './locales' }),
      'utf-8',
    )

    await assert.rejects(
      () => generate(),
      (err: unknown) => {
        assert.ok(err instanceof KanjouMessageError)
        assert.ok(err instanceof KanjouBuildError)
        assert.equal(err instanceof KanjouCliError, false)
        return true
      },
    )
  })

  await withTempCwd(async (dir) => {
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ baseLocale: 'en' }),
      'utf-8',
    )

    await assert.rejects(
      () => generate(),
      (err: unknown) => {
        assert.ok(err instanceof KanjouConfigError)
        assert.equal(err instanceof KanjouCliError, false)
        return true
      },
    )
  })
})
