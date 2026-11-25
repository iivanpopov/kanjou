/// <reference types="node" />

import { KanjouConfigError, KanjouMessageError } from '@kanjou/generator'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'

import { compile, KanjouBuildError, KanjouCliError } from '../../dist/index.mjs'

async function withTempCwd(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanjou-cli-compile-'))
  const prevCwd = process.cwd()
  process.chdir(dir)
  try {
    await fn(dir)
  } finally {
    process.chdir(prevCwd)
    await fs.rm(dir, { recursive: true, force: true })
  }
}

await it('Should compile flat and namespace catalogs to .mjs modules relative to process.cwd()', async () => {
  await withTempCwd(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.writeFile(
      path.join(localesDir, 'en.ts'),
      'export default { greeting: "Hello {$name}" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({
        target: 'core',
        baseLocale: 'en',
        localesDir: './locales',
        compile: { outDir: './out' },
      }),
      'utf-8',
    )

    await compile()

    const enOut = await fs.readFile(path.join(dir, 'out', 'en.mjs'), 'utf-8')
    assert.match(enOut, /@kanjou\/core/)
    assert.match(enOut, /export default/)
    await assert.rejects(() => fs.stat(path.join(dir, 'out', 'en.d.mts')))
  })

  await withTempCwd(async (dir) => {
    const enNsDir = path.join(dir, 'locales', 'en')
    await fs.mkdir(enNsDir, { recursive: true })
    await fs.writeFile(
      path.join(enNsDir, 'common.ts'),
      'export default { ok: "OK {$user}" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({
        target: 'react',
        baseLocale: 'en',
        localesDir: './locales',
        compile: { outDir: './out' },
      }),
      'utf-8',
    )

    await compile()

    const nsOut = await fs.readFile(path.join(dir, 'out', 'en', 'common.mjs'), 'utf-8')
    assert.match(nsOut, /@kanjou\/react/)
    assert.match(nsOut, /export default/)
  })
})

await it('Should propagate KanjouMessageError and KanjouConfigError without wrapping on compile()', async () => {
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
      () => compile(),
      (err: unknown) => {
        assert.ok(err instanceof KanjouMessageError)
        assert.ok(err instanceof KanjouBuildError)
        assert.equal(err instanceof KanjouCliError, false)
        assert.equal(err.messageKey, 'broken')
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
      () => compile(),
      (err: unknown) => {
        assert.ok(err instanceof KanjouConfigError)
        assert.ok(err instanceof KanjouBuildError)
        assert.equal(err instanceof KanjouCliError, false)
        return true
      },
    )
  })
})

await it('Should throw KanjouCliError with resolved localesDir and cause when localesDir is missing', async () => {
  await withTempCwd(async (dir) => {
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ target: 'core', baseLocale: 'en', localesDir: './missing-locales' }),
      'utf-8',
    )

    const expectedLocalesDir = await fs
      .realpath(path.join(dir))
      .then((r) => path.join(r, 'missing-locales'))

    await assert.rejects(
      () => compile(),
      (err: unknown) => {
        assert.ok(err instanceof KanjouCliError)
        assert.equal(err.localesDir, expectedLocalesDir)
        assert.ok(err.message.includes(expectedLocalesDir))
        assert.ok(err.cause instanceof Error)
        return true
      },
    )
  })
})
