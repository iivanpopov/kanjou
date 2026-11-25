/// <reference types="node" />

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'

import {
  compareLocales,
  getConfig,
  KanjouAggregateBuildError,
  KanjouLoadError,
} from '../dist/index.mjs'

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanjou-compare-test-'))
  try {
    await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

await it('Should compare flat and namespace locales only against baseLocale and report missing or extra namespaces once', async () => {
  await withTempDir(async (dir) => {
    const flatLocales = path.join(dir, 'flat')
    await fs.mkdir(flatLocales, { recursive: true })
    await fs.writeFile(
      path.join(flatLocales, 'en.ts'),
      'export default { a: "A", b: "B" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(flatLocales, 'uk.ts'),
      'export default { a: "А", c: "В" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(flatLocales, 'fr.ts'),
      'export default { a: "A", d: "D" }',
      'utf-8',
    )

    const flatRes = await compareLocales(
      getConfig({ target: 'core', baseLocale: 'en', localesDir: flatLocales }, dir),
    )
    assert.equal(flatRes.baseLocale, 'en')
    assert.equal(flatRes.layout, 'flat')
    assert.equal(flatRes.hasDifferences, true)
    assert.deepEqual(flatRes.locales, [
      {
        locale: 'fr',
        missingNamespaces: [],
        extraNamespaces: [],
        files: [{ missingIds: ['b'], extraIds: ['d'] }],
      },
      {
        locale: 'uk',
        missingNamespaces: [],
        extraNamespaces: [],
        files: [{ missingIds: ['b'], extraIds: ['c'] }],
      },
    ])

    const nsLocales = path.join(dir, 'ns')
    await fs.mkdir(path.join(nsLocales, 'en'), { recursive: true })
    await fs.mkdir(path.join(nsLocales, 'uk'), { recursive: true })
    await fs.writeFile(
      path.join(nsLocales, 'en', 'common.ts'),
      'export default { save: "Save", cancel: "Cancel" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(nsLocales, 'en', 'auth.ts'),
      'export default { login: "Login" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(nsLocales, 'uk', 'common.ts'),
      'export default { save: "Зберегти", extra: "Extra" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(nsLocales, 'uk', 'billing.ts'),
      'export default { plan: "Plan" }',
      'utf-8',
    )

    const nsRes = await compareLocales(
      getConfig({ target: 'react', baseLocale: 'en', localesDir: nsLocales }, dir),
    )
    assert.equal(nsRes.layout, 'namespace')
    assert.equal(nsRes.hasDifferences, true)
    assert.deepEqual(nsRes.locales, [
      {
        locale: 'uk',
        missingNamespaces: ['auth'],
        extraNamespaces: ['billing'],
        files: [{ namespace: 'common', missingIds: ['cancel'], extraIds: ['extra'] }],
      },
    ])
  })
})

await it('Should reject missing localesDir or missing baseLocale with KanjouLoadError and aggregate multiple broken locale files', async () => {
  await withTempDir(async (dir) => {
    const missingConfig = getConfig(
      { target: 'core', baseLocale: 'en', localesDir: './missing' },
      dir,
    )
    await assert.rejects(() => compareLocales(missingConfig), KanjouLoadError)

    const noBaseDir = path.join(dir, 'no-base')
    await fs.mkdir(noBaseDir, { recursive: true })
    await fs.writeFile(path.join(noBaseDir, 'fr.ts'), 'export default { hi: "Salut" }', 'utf-8')
    await assert.rejects(
      () =>
        compareLocales(getConfig({ target: 'core', baseLocale: 'en', localesDir: noBaseDir }, dir)),
      (err: unknown) => err instanceof KanjouLoadError && err.path === noBaseDir,
    )

    const brokenDir = path.join(dir, 'broken')
    await fs.mkdir(brokenDir, { recursive: true })
    await fs.writeFile(path.join(brokenDir, 'en.ts'), 'export default { hi: "Hi" }', 'utf-8')
    await fs.writeFile(path.join(brokenDir, 'fr.ts'), 'export default { hi: 123 }', 'utf-8')
    await fs.writeFile(path.join(brokenDir, 'uk.ts'), 'export default "not-an-object"', 'utf-8')
    await assert.rejects(
      () =>
        compareLocales(getConfig({ target: 'core', baseLocale: 'en', localesDir: brokenDir }, dir)),
      (err: unknown) => err instanceof KanjouAggregateBuildError && err.errors.length === 2,
    )
  })
})

await it('Should detect empty locale subdirectory as missing baseLocale namespaces', async () => {
  await withTempDir(async (dir) => {
    const nsLocales = path.join(dir, 'ns-empty-sub')
    await fs.mkdir(path.join(nsLocales, 'en'), { recursive: true })
    await fs.mkdir(path.join(nsLocales, 'uk'), { recursive: true })
    await fs.writeFile(
      path.join(nsLocales, 'en', 'common.ts'),
      'export default { save: "Save" }',
      'utf-8',
    )

    const result = await compareLocales(
      getConfig({ target: 'core', baseLocale: 'en', localesDir: nsLocales }, dir),
    )
    assert.equal(result.hasDifferences, true)
    assert.deepEqual(result.locales, [
      {
        locale: 'uk',
        missingNamespaces: ['common'],
        extraNamespaces: [],
        files: [],
      },
    ])
  })
})
