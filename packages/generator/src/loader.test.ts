/// <reference types="node" />

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'

import {
  canonicalizeLocale,
  KanjouAggregateBuildError,
  KanjouLoadError,
  load,
  loadWithDependencies,
  parse,
  readAllLocales,
  validateNamespaceName,
} from '../dist/index.mjs'

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanjou-loader-test-'))
  try {
    await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

await it('Should reject missing, non-directory, unreadable, and empty localesDir with KanjouLoadError carrying path and cause', async () => {
  await withTempDir(async (dir) => {
    const missingDir = path.join(dir, 'does-not-exist')
    await assert.rejects(
      () => readAllLocales(missingDir),
      (err: unknown) =>
        err instanceof KanjouLoadError && err.path === missingDir && Boolean(err.cause),
    )

    const emptyDir = path.join(dir, 'empty-locales')
    await fs.mkdir(emptyDir, { recursive: true })
    await assert.rejects(
      () => readAllLocales(emptyDir),
      (err: unknown) => err instanceof KanjouLoadError && err.path === emptyDir,
    )

    const fileAsDir = path.join(dir, 'not-a-dir.ts')
    await fs.writeFile(fileAsDir, 'export default { hi: "Hi" }', 'utf-8')
    await assert.rejects(
      () => readAllLocales(fileAsDir),
      (err: unknown) => err instanceof KanjouLoadError && err.path === fileAsDir,
    )

    if (typeof process.getuid === 'function' && process.getuid() !== 0) {
      const restrictedDir = path.join(dir, 'restricted')
      await fs.mkdir(restrictedDir, { recursive: true })
      await fs.chmod(restrictedDir, 0o000)
      try {
        await assert.rejects(
          () => readAllLocales(restrictedDir),
          (err: unknown) =>
            err instanceof KanjouLoadError && err.path === restrictedDir && Boolean(err.cause),
        )
      } finally {
        await fs.chmod(restrictedDir, 0o755)
      }
    }
  })
})

await it('Should canonicalize BCP47 locales, reject reserved locale names including functions and fn, and allow fn as a namespace', async () => {
  const validLocales = ['en', 'en-US', 'zh-Hant-TW', 'de-DE-u-co-phonebk']
  validLocales.forEach((loc) => {
    assert.equal(canonicalizeLocale(loc), loc)
  })

  const invalidLocales = [
    'pt_BR',
    'en-us',
    'sr@latin',
    'x-private',
    'i-klingon',
    'locales',
    'namespaces',
    'namespace',
    'functions',
    'fn',
    'cafe\u0301',
  ]
  invalidLocales.forEach((loc) => {
    assert.throws(() => canonicalizeLocale(loc), KanjouLoadError)
  })

  assert.equal(parse('cafe\u0301.ts').name, 'caf\u00e9')
  assert.equal(validateNamespaceName('fn'), 'fn')
  assert.equal(validateNamespaceName('common-ui_1'), 'common-ui_1')
  ;['Bad', '123ns', 'a.b', 'cafe\u0301', ''].forEach((ns) => {
    assert.throws(() => validateNamespaceName(ns), KanjouLoadError)
  })

  await withTempDir(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    await fs.mkdir(path.join(localesDir, 'en'), { recursive: true })
    await fs.writeFile(path.join(localesDir, 'en', 'fn.ts'), 'export default { ok: "OK" }', 'utf-8')
    const discovered = await readAllLocales(localesDir)
    assert.equal(discovered.layout, 'namespace')
    assert.deepEqual(discovered.locales, ['en'])
    assert.deepEqual(
      discovered.localeNamespaces.en?.map((f) => f.name),
      ['fn'],
    )
  })
})

await it('Should follow symlinked locale files and directories outside localesDir using symlink names and reject broken or cyclic symlinks', async () => {
  await withTempDir(async (dir) => {
    const sharedDir = path.join(dir, 'shared')
    const flatLocales = path.join(dir, 'flat-locales')
    await fs.mkdir(sharedDir, { recursive: true })
    await fs.mkdir(flatLocales, { recursive: true })

    const realEn = path.join(sharedDir, 'source-en-file.ts')
    await fs.writeFile(realEn, 'export default { hi: "Hello from target" }', 'utf-8')
    const symlinkEn = path.join(flatLocales, 'en.ts')
    await fs.symlink(realEn, symlinkEn, 'file')

    const flatDiscovered = await readAllLocales(flatLocales)
    assert.equal(flatDiscovered.layout, 'flat')
    assert.deepEqual(flatDiscovered.locales, ['en'])
    const firstLocaleFile = flatDiscovered.localeFiles[0]
    assert.ok(firstLocaleFile)
    const loadedFlat = await loadWithDependencies(firstLocaleFile)
    assert.deepEqual(loadedFlat.messages, { hi: 'Hello from target' })
    assert.ok(loadedFlat.watchFiles.includes(symlinkEn))
    assert.ok(loadedFlat.watchFiles.includes(await fs.realpath(realEn)))

    const nsLocales = path.join(dir, 'ns-locales')
    const sharedNsDir = path.join(dir, 'shared-uk-dir')
    await fs.mkdir(nsLocales, { recursive: true })
    await fs.mkdir(sharedNsDir, { recursive: true })
    await fs.writeFile(
      path.join(sharedNsDir, 'common.ts'),
      'export default { save: "Зберегти" }',
      'utf-8',
    )
    await fs.symlink(sharedNsDir, path.join(nsLocales, 'uk'), 'dir')

    const nsDiscovered = await readAllLocales(nsLocales)
    assert.equal(nsDiscovered.layout, 'namespace')
    assert.deepEqual(nsDiscovered.locales, ['uk'])
    assert.deepEqual(
      nsDiscovered.localeNamespaces.uk?.map((f) => f.name),
      ['common'],
    )

    const brokenDir = path.join(dir, 'broken-locales')
    await fs.mkdir(brokenDir, { recursive: true })
    const brokenLink = path.join(brokenDir, 'en.ts')
    await fs.symlink(path.join(dir, 'missing-target.ts'), brokenLink, 'file')
    await assert.rejects(
      () => readAllLocales(brokenDir),
      (err: unknown) =>
        err instanceof KanjouLoadError && err.path === brokenLink && Boolean(err.cause),
    )

    const cyclicDir = path.join(dir, 'cyclic-locales')
    const cyclicExternalDir = path.join(dir, 'cyclic-external')
    await fs.mkdir(cyclicDir, { recursive: true })
    await fs.mkdir(cyclicExternalDir, { recursive: true })
    const loopA = path.join(cyclicDir, 'en.ts')
    const loopB = path.join(cyclicExternalDir, 'loop-b.ts')
    await fs.symlink(loopB, loopA, 'file')
    await fs.symlink(loopA, loopB, 'file')
    await assert.rejects(
      () => readAllLocales(cyclicDir),
      (err: unknown) => err instanceof KanjouLoadError && err.path === loopA && Boolean(err.cause),
    )
  })
})

await it('Should reload edited .mjs locale files and transitive .json, .cjs, and .mjs imports in the same process and expose all watchFiles', async () => {
  await withTempDir(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    const dataDir = path.join(dir, 'data')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.mkdir(dataDir, { recursive: true })

    const mjsLocale = path.join(localesDir, 'fr.mjs')
    const jsonDep = path.join(dataDir, 'en.json')
    const cjsDep = path.join(dataDir, 'helper.cjs')
    const mjsDep = path.join(dataDir, 'extra.mjs')
    const tsLocale = path.join(localesDir, 'en.ts')

    await fs.writeFile(mjsLocale, 'export default { hi: "Bonjour v1" }\n', 'utf-8')
    await fs.writeFile(jsonDep, JSON.stringify({ title: 'Title v1' }), 'utf-8')
    await fs.writeFile(cjsDep, 'module.exports = { subtitle: "CJS v1" }\n', 'utf-8')
    await fs.writeFile(mjsDep, 'export const footer = "MJS v1"\n', 'utf-8')
    await fs.writeFile(
      tsLocale,
      `import jsonData from '../data/en.json'
import cjsData from '../data/helper.cjs'
import { footer } from '../data/extra.mjs'
export default {
  title: jsonData.title,
  subtitle: cjsData.subtitle,
  footer,
}
`,
      'utf-8',
    )

    const firstFr = await loadWithDependencies(mjsLocale)
    assert.deepEqual(firstFr.messages, { hi: 'Bonjour v1' })

    const firstEn = await loadWithDependencies(tsLocale)
    assert.deepEqual(firstEn.messages, {
      title: 'Title v1',
      subtitle: 'CJS v1',
      footer: 'MJS v1',
    })
    const expectedWatch = [
      await fs.realpath(cjsDep),
      await fs.realpath(jsonDep),
      await fs.realpath(mjsDep),
      await fs.realpath(tsLocale),
    ]
    for (const depPath of expectedWatch) {
      assert.ok(firstEn.watchFiles.includes(depPath), `expected watchFiles to include ${depPath}`)
    }

    await fs.writeFile(mjsLocale, 'export default { hi: "Bonjour v2" }\n', 'utf-8')
    await fs.writeFile(jsonDep, JSON.stringify({ title: 'Title v2' }), 'utf-8')
    await fs.writeFile(cjsDep, 'module.exports = { subtitle: "CJS v2" }\n', 'utf-8')
    await fs.writeFile(mjsDep, 'export const footer = "MJS v2"\n', 'utf-8')

    const secondFr = await loadWithDependencies(mjsLocale)
    assert.deepEqual(secondFr.messages, { hi: 'Bonjour v2' })

    const secondEn = await loadWithDependencies(tsLocale)
    assert.deepEqual(secondEn.messages, {
      title: 'Title v2',
      subtitle: 'CJS v2',
      footer: 'MJS v2',
    })
  })
})

await it('Should reject a locale exporting a callable then key without hanging and handle named then export', async () => {
  await withTempDir(async (dir) => {
    const thenPropFile = path.join(dir, 'en.ts')
    await fs.writeFile(thenPropFile, 'export default { then: () => "hi" }', 'utf-8')
    await assert.rejects(
      () => load(thenPropFile),
      (err: unknown) => err instanceof KanjouLoadError && err.message.includes('"then"'),
    )

    const namedThenFile = path.join(dir, 'fr.ts')
    await fs.writeFile(
      namedThenFile,
      'export const then = () => "trap"; export default { ok: "Bonjour" }',
      'utf-8',
    )
    const loaded = await load(namedThenFile)
    assert.deepEqual(loaded, { ok: 'Bonjour' })
  })
})

await it('Should reject mixed flat and namespace layouts and aggregate multiple discovery failures into KanjouAggregateBuildError', async () => {
  await withTempDir(async (dir) => {
    const mixedDir = path.join(dir, 'mixed')
    await fs.mkdir(path.join(mixedDir, 'en'), { recursive: true })
    await fs.writeFile(path.join(mixedDir, 'en.ts'), 'export default { a: "A" }', 'utf-8')
    await fs.writeFile(path.join(mixedDir, 'en', 'common.ts'), 'export default { b: "B" }', 'utf-8')
    await assert.rejects(() => readAllLocales(mixedDir), KanjouLoadError)

    const multiErrDir = path.join(dir, 'multi-err')
    await fs.mkdir(multiErrDir, { recursive: true })
    await fs.writeFile(path.join(multiErrDir, 'pt_BR.ts'), 'export default {}', 'utf-8')
    await fs.writeFile(path.join(multiErrDir, 'en-us.ts'), 'export default {}', 'utf-8')
    await assert.rejects(
      () => readAllLocales(multiErrDir),
      (err: unknown) => err instanceof KanjouAggregateBuildError && err.errors.length === 2,
    )
  })
})
