/// <reference types="node" />

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'

import * as generatorPkg from '../dist/index.mjs'
import { getConfig, KanjouConfigError } from '../dist/index.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanjou-config-test-'))
  try {
    await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

await it('Should deep-merge inline config over kanjou.config.json and defaults while preserving undefined and dts overrides', async () => {
  await withTempDir(async (dir) => {
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({
        target: 'core',
        baseLocale: 'uk',
        localesDir: './file-locales',
        compile: { outDir: './file-compile' },
        dts: { outDir: './file-dts' },
        prettier: { semi: false, tabWidth: 4 },
      }),
      'utf-8',
    )

    const merged = getConfig(
      {
        target: undefined,
        baseLocale: undefined,
        compile: {},
        dts: { outDir: './inline-dts' },
        prettier: { semi: true, singleQuote: undefined },
      },
      dir,
    )

    assert.equal(merged.target, 'core')
    assert.equal(merged.baseLocale, 'uk')
    assert.equal(merged.localesDir, path.join(dir, 'file-locales'))
    assert.deepEqual(merged.compile, { outDir: path.join(dir, 'file-compile') })
    assert.deepEqual(merged.dts, { outDir: path.join(dir, 'inline-dts') })
    assert.deepEqual(merged.prettier, { semi: true, tabWidth: 4 })

    const disabledDts = getConfig({ dts: false }, dir)
    assert.equal(disabledDts.dts, false)

    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ target: 'react', dts: false }),
      'utf-8',
    )
    const reEnabledDts = getConfig({ dts: {} }, dir)
    assert.deepEqual(reEnabledDts.dts, { outDir: path.join(dir, 'generated') })
    assert.equal(reEnabledDts.prettier, false)
  })
})

await it('Should reject config when target is missing from both file and inline options', async () => {
  await withTempDir(async (dir) => {
    assert.throws(
      () => getConfig({}, dir),
      (err: unknown) =>
        err instanceof KanjouConfigError &&
        err.source === 'inline-options' &&
        err.configPath === undefined,
    )

    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ baseLocale: 'en', localesDir: './locales' }),
      'utf-8',
    )
    assert.throws(
      () => getConfig({ baseLocale: 'uk' }, dir),
      (err: unknown) =>
        err instanceof KanjouConfigError &&
        err.source === 'config-file' &&
        err.configPath === path.join(dir, 'kanjou.config.json'),
    )
  })
})

await it('Should reject compile.outDir and dts.outDir equal to or inside localesDir including via symlinks while allowing shared outDir', async () => {
  await withTempDir(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    const realLocalesDir = path.join(dir, 'real-locales')
    const linkedLocalesDir = path.join(dir, 'linked-locales')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.mkdir(realLocalesDir, { recursive: true })
    await fs.symlink(realLocalesDir, linkedLocalesDir, 'dir')

    const badCompileTargets = [
      { label: 'equal', outDir: './locales' },
      { label: 'nested', outDir: './locales/generated' },
    ]
    badCompileTargets.forEach(({ outDir }) => {
      assert.throws(
        () =>
          getConfig(
            {
              target: 'core',
              localesDir: './locales',
              compile: { outDir },
              dts: { outDir: './dts-out' },
            },
            dir,
          ),
        (err: unknown) =>
          err instanceof KanjouConfigError &&
          err.source === 'inline-options' &&
          err.message.includes('compile.outDir'),
      )
    })

    const badDtsTargets = ['./locales', './locales/types']
    badDtsTargets.forEach((outDir) => {
      assert.throws(
        () =>
          getConfig(
            {
              target: 'react',
              localesDir: './locales',
              compile: { outDir: './compile-out' },
              dts: { outDir },
            },
            dir,
          ),
        (err: unknown) =>
          err instanceof KanjouConfigError &&
          err.source === 'inline-options' &&
          err.message.includes('dts.outDir'),
      )
    })

    assert.throws(
      () =>
        getConfig(
          {
            target: 'react',
            localesDir: './linked-locales',
            compile: { outDir: './compile-out' },
            dts: { outDir: './real-locales/types' },
          },
          dir,
        ),
      (err: unknown) => err instanceof KanjouConfigError && err.message.includes('dts.outDir'),
    )

    const shared = getConfig(
      {
        target: 'react',
        localesDir: './locales',
        compile: { outDir: './generated' },
        dts: { outDir: './generated' },
      },
      dir,
    )
    assert.equal(shared.compile.outDir, path.join(dir, 'generated'))
    assert.deepEqual(shared.dts, { outDir: path.join(dir, 'generated') })
  })
})

await it('Should reject empty or whitespace path options and report the offending field and source', async () => {
  await withTempDir(async (dir) => {
    const cases: Array<{ name: string; input: Record<string, unknown>; field: string }> = [
      { name: 'empty localesDir', input: { target: 'core', localesDir: '' }, field: 'localesDir' },
      {
        name: 'whitespace localesDir',
        input: { target: 'core', localesDir: '   ' },
        field: 'localesDir',
      },
      { name: 'empty baseLocale', input: { target: 'core', baseLocale: '' }, field: 'baseLocale' },
      {
        name: 'empty compile.outDir',
        input: { target: 'core', compile: { outDir: '' } },
        field: 'compile.outDir',
      },
      {
        name: 'whitespace dts.outDir',
        input: { target: 'core', dts: { outDir: ' \t ' } },
        field: 'dts.outDir',
      },
    ]

    cases.forEach(({ input, field }) => {
      assert.throws(
        () => getConfig(input, dir),
        (err: unknown) =>
          err instanceof KanjouConfigError &&
          err.source === 'inline-options' &&
          err.configPath === undefined &&
          err.message.includes(field),
      )
    })

    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ target: 'core', compile: { outDir: '' } }),
      'utf-8',
    )
    assert.throws(
      () => getConfig({}, dir),
      (err: unknown) =>
        err instanceof KanjouConfigError &&
        err.source === 'config-file' &&
        err.configPath === path.join(dir, 'kanjou.config.json') &&
        err.message.includes('compile.outDir'),
    )
  })
})

await it('Should attribute inline option errors with undefined configPath and file errors to config-file', async () => {
  await withTempDir(async (dir) => {
    const configPath = path.join(dir, 'kanjou.config.json')

    assert.throws(
      () => getConfig({ target: 'core', unknownTop: true } as never, dir),
      (err: unknown) =>
        err instanceof KanjouConfigError &&
        err.source === 'inline-options' &&
        err.configPath === undefined &&
        err.message.includes('inline options') &&
        !err.message.includes('kanjou.config.json'),
    )

    await fs.writeFile(
      configPath,
      JSON.stringify({ target: 'react', baseLocale: 'en', localesDir: './locales' }),
      'utf-8',
    )

    assert.throws(
      () => getConfig({ unknownTop: true } as never, dir),
      (err: unknown) =>
        err instanceof KanjouConfigError &&
        err.source === 'inline-options' &&
        err.configPath === undefined &&
        err.message.includes('inline options') &&
        !err.message.includes('kanjou.config.json'),
    )

    assert.throws(
      () => getConfig({ dts: { module: '@kanjou/core' } } as never, dir),
      (err: unknown) =>
        err instanceof KanjouConfigError &&
        err.source === 'inline-options' &&
        err.configPath === undefined &&
        err.message.includes('inline options'),
    )

    await fs.writeFile(
      configPath,
      JSON.stringify({ target: 'react', dts: { module: '@kanjou/core' } }),
      'utf-8',
    )

    assert.throws(
      () => getConfig({ dts: { outDir: './types' } }, dir),
      (err: unknown) =>
        err instanceof KanjouConfigError &&
        err.source === 'config-file' &&
        err.configPath === configPath &&
        err.message.includes('kanjou.config.json'),
    )

    await fs.writeFile(configPath, '{ invalid json', 'utf-8')
    assert.throws(
      () => getConfig({ target: 'core' }, dir),
      (err: unknown) =>
        err instanceof KanjouConfigError &&
        err.source === 'config-file' &&
        err.configPath === configPath,
    )
  })
})

await it('Should validate canonical BCP47 baseLocale and reject reserved or non-canonical names in getConfig', async () => {
  await withTempDir((dir) => {
    const invalidBaseLocales = [
      'pt_BR',
      'en-us',
      'sr@latin',
      'functions',
      'fn',
      'x-private',
      '日本語',
    ]
    invalidBaseLocales.forEach((baseLocale) => {
      assert.throws(
        () => getConfig({ target: 'core', baseLocale }, dir),
        (err: unknown) =>
          err instanceof KanjouConfigError &&
          err.source === 'inline-options' &&
          err.message.includes('baseLocale'),
      )
    })

    const valid = getConfig({ target: 'core', baseLocale: 'zh-Hant-TW' }, dir)
    assert.equal(valid.baseLocale, 'zh-Hant-TW')
    return Promise.resolve()
  })
})

await it('Should omit ConfigSchema and Zod internals from public runtime and declaration exports', async () => {
  assert.equal('ConfigSchema' in generatorPkg, false)
  assert.equal(typeof generatorPkg.getConfig, 'function')

  const dts = await fs.readFile(
    path.join(REPO_ROOT, 'packages', 'generator', 'dist', 'index.d.mts'),
    'utf-8',
  )
  assert.doesNotMatch(dts, /\bConfigSchema\b/)
  assert.doesNotMatch(dts, /\bzod\b/i)
  assert.match(dts, /\bConfigInput\b/)
  assert.match(dts, /\bConfig\b/)
  assert.match(dts, /\bgetConfig\b/)
})
