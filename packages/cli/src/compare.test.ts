/// <reference types="node" />

import { compareLocales, getConfig, KanjouConfigError, KanjouLoadError } from '@kanjou/generator'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'

import { KanjouError } from '../../core/dist/index.mjs'
import * as cliPkg from '../dist/index.mjs'
import { compare, KanjouBuildError, KanjouCliError } from '../dist/index.mjs'

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanjou-cli-compare-'))
  try {
    await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

await describe('M0b CLI error hierarchy and compareLocales contract', async () => {
  await it('Should extend KanjouBuildError rather than runtime KanjouError', () => {
    assert.equal('KanjouError' in cliPkg, false)
    assert.notEqual(KanjouBuildError, KanjouError)

    const cliErr = new KanjouCliError('base missing', { localesDir: '/tmp/locales' })
    assert.ok(cliErr instanceof KanjouBuildError)
    assert.equal(cliErr instanceof KanjouError, false)
    assert.equal(cliErr.localesDir, '/tmp/locales')
  })

  await it('Should compare flat locales against baseLocale and detect missing and extra IDs', async () => {
    await withTempDir(async (dir) => {
      const localesDir = path.join(dir, 'locales')
      await fs.mkdir(localesDir, { recursive: true })
      await fs.writeFile(
        path.join(localesDir, 'en.ts'),
        'export default { hello: "Hello", bye: "Bye" }',
        'utf-8',
      )
      await fs.writeFile(
        path.join(localesDir, 'uk.ts'),
        'export default { hello: "Привіт", extraKey: "Extra" }',
        'utf-8',
      )
      await fs.writeFile(
        path.join(localesDir, 'fr.ts'),
        'export default { hello: "Bonjour", bye: "Au revoir" }',
        'utf-8',
      )

      const config = getConfig({ target: 'core', baseLocale: 'en', localesDir: './locales' }, dir)
      const result = await compareLocales(config)

      assert.equal(result.baseLocale, 'en')
      assert.equal(result.layout, 'flat')
      assert.equal(result.hasDifferences, true)
      assert.equal(result.locales.length, 1)
      assert.deepEqual(result.locales[0], {
        locale: 'uk',
        missingNamespaces: [],
        extraNamespaces: [],
        files: [{ missingIds: ['bye'], extraIds: ['extraKey'] }],
      })

      const prevCwd = process.cwd()
      await fs.writeFile(
        path.join(dir, 'kanjou.config.json'),
        JSON.stringify({ target: 'core', baseLocale: 'en', localesDir: './locales' }),
        'utf-8',
      )
      process.chdir(dir)
      try {
        await compare()
      } finally {
        process.chdir(prevCwd)
      }
    })
  })

  await it('Should compare namespace layouts per corresponding namespace and throw KanjouLoadError when baseLocale is missing', async () => {
    await withTempDir(async (dir) => {
      const localesDir = path.join(dir, 'locales')
      await fs.mkdir(path.join(localesDir, 'en'), { recursive: true })
      await fs.mkdir(path.join(localesDir, 'uk'), { recursive: true })
      await fs.writeFile(
        path.join(localesDir, 'en', 'common.ts'),
        'export default { save: "Save", cancel: "Cancel" }',
        'utf-8',
      )
      await fs.writeFile(
        path.join(localesDir, 'en', 'auth.ts'),
        'export default { login: "Log in" }',
        'utf-8',
      )
      await fs.writeFile(
        path.join(localesDir, 'uk', 'common.ts'),
        'export default { save: "Зберегти", unused: "X" }',
        'utf-8',
      )
      await fs.writeFile(
        path.join(localesDir, 'uk', 'extra-ns.ts'),
        'export default { onlyUk: "Y" }',
        'utf-8',
      )

      const config = getConfig({ target: 'react', baseLocale: 'en', localesDir: './locales' }, dir)
      const result = await compareLocales(config)

      assert.equal(result.layout, 'namespace')
      assert.equal(result.hasDifferences, true)
      assert.deepEqual(result.locales, [
        {
          locale: 'uk',
          missingNamespaces: ['auth'],
          extraNamespaces: ['extra-ns'],
          files: [{ namespace: 'common', missingIds: ['cancel'], extraIds: ['unused'] }],
        },
      ])

      const missingBase = getConfig(
        { target: 'react', baseLocale: 'de', localesDir: './locales' },
        dir,
      )
      await assert.rejects(
        () => compareLocales(missingBase),
        (err: unknown) => {
          assert.ok(err instanceof KanjouLoadError)
          assert.equal(err.path, localesDir)
          return true
        },
      )
    })
  })

  await it('Should return CompareResult with hasDifferences false when locales match baseLocale', async () => {
    await withTempDir(async (dir) => {
      const localesDir = path.join(dir, 'locales')
      await fs.mkdir(localesDir, { recursive: true })
      await fs.writeFile(
        path.join(localesDir, 'en.ts'),
        'export default { hello: "Hello" }',
        'utf-8',
      )
      await fs.writeFile(
        path.join(localesDir, 'fr.ts'),
        'export default { hello: "Bonjour" }',
        'utf-8',
      )
      await fs.writeFile(
        path.join(dir, 'kanjou.config.json'),
        JSON.stringify({ target: 'core', baseLocale: 'en', localesDir: './locales' }),
        'utf-8',
      )

      const prevCwd = process.cwd()
      process.chdir(dir)
      try {
        const result = await compare()
        assert.equal(result.hasDifferences, false)
        assert.deepEqual(result.locales, [])
      } finally {
        process.chdir(prevCwd)
      }
    })
  })

  await it('Should propagate KanjouConfigError when kanjou.config.json in cwd lacks target', async () => {
    await withTempDir(async (dir) => {
      await fs.writeFile(
        path.join(dir, 'kanjou.config.json'),
        JSON.stringify({ baseLocale: 'en', localesDir: './locales' }),
        'utf-8',
      )

      const prevCwd = process.cwd()
      process.chdir(dir)
      try {
        await assert.rejects(
          () => compare(),
          (err: unknown) => {
            assert.ok(err instanceof KanjouConfigError)
            assert.equal(err instanceof KanjouCliError, false)
            return true
          },
        )
      } finally {
        process.chdir(prevCwd)
      }
    })
  })
})
