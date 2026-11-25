/// <reference types="node" />

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { pathToFileURL } from 'node:url'

import { KanjouError } from '../../core/dist/index.mjs'
import * as generatorPkg from '../dist/index.mjs'
import {
  canonicalizeLocale,
  compareLocales,
  compileMessages,
  Generator,
  getConfig,
  KanjouAggregateBuildError,
  KanjouBuildError,
  KanjouConfigError,
  KanjouLoadError,
  KanjouMessageError,
  load,
  NAMESPACE_RE,
  parse,
  readAllLocales,
  RESERVED_LOCALE_NAMES,
  validateNamespaceName,
} from '../dist/index.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const PACKAGES = ['core', 'generator', 'react', 'plugin', 'cli'] as const

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanjou-generator-contract-'))
  try {
    await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

await describe('M0b packaging and error hierarchy contracts', async () => {
  await it('Should enforce ESM-only, Node >=24, and test scripts across all 5 packages', async () => {
    await Promise.all(
      PACKAGES.map(async (pkgName) => {
        const pkgPath = path.join(REPO_ROOT, 'packages', pkgName, 'package.json')
        const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf-8')) as {
          type?: string
          main?: string
          types?: string
          engines?: { node?: string }
          scripts?: { test?: string }
          exports?: Record<string, unknown>
        }
        assert.equal(pkg.type, 'module', `${pkgName}: expected type=module`)
        assert.equal(pkg.engines?.node, '>=24', `${pkgName}: expected engines.node >=24`)
        assert.equal(typeof pkg.scripts?.test, 'string', `${pkgName}: expected test script`)
        assert.ok(
          pkg.scripts?.test && pkg.scripts.test.length > 0,
          `${pkgName}: test script must be non-empty`,
        )
        assert.equal(pkg.main, undefined, `${pkgName}: should not expose legacy main`)
        assert.equal(pkg.types, undefined, `${pkgName}: should not expose legacy top-level types`)
        assert.ok(pkg.exports && '.' in pkg.exports, `${pkgName}: expected exports["."]`)
      }),
    )

    const pluginPkg = JSON.parse(
      await fs.readFile(path.join(REPO_ROOT, 'packages/plugin/package.json'), 'utf-8'),
    ) as {
      files?: string[]
      exports?: Record<string, unknown>
    }
    assert.deepEqual(Object.keys(pluginPkg.exports ?? {}).sort(), ['.', './vite'])
    assert.equal(pluginPkg.files?.includes('client.d.ts'), false)
    assert.equal(pluginPkg.files?.includes('client-core.d.ts'), false)
  })

  await it('Should separate KanjouBuildError hierarchy from runtime KanjouError', () => {
    assert.equal('KanjouError' in generatorPkg, false)
    assert.notEqual(KanjouBuildError, KanjouError)

    const configErr = new KanjouConfigError('bad config', '/tmp/kanjou.config.json', {
      source: 'config-file',
    })
    const loadErr = new KanjouLoadError('bad file', '/tmp/en.ts')
    const msgErr = new KanjouMessageError('bad msg', '/tmp/en.ts', 'greeting')
    const aggErr = new KanjouAggregateBuildError([configErr, loadErr])

    for (const err of [configErr, loadErr, msgErr, aggErr]) {
      assert.ok(err instanceof KanjouBuildError)
      assert.equal(err instanceof KanjouError, false)
    }

    assert.equal(configErr.source, 'config-file')
    assert.equal(loadErr.path, '/tmp/en.ts')
    assert.equal(msgErr.filePath, '/tmp/en.ts')
    assert.equal(msgErr.messageKey, 'greeting')
    assert.equal(aggErr.errors.length, 2)
  })
})

await describe('M0b Config, Discovery, Compiler, and Generator contracts', async () => {
  await it('Should require target, omit ConfigSchema, default prettier to false, and deep-merge undefined safely', async () => {
    assert.equal('ConfigSchema' in generatorPkg, false)

    await withTempDir(async (dir) => {
      assert.throws(
        () => getConfig({}, dir),
        (err: unknown) => {
          assert.ok(err instanceof KanjouConfigError)
          return true
        },
      )

      await fs.writeFile(
        path.join(dir, 'kanjou.config.json'),
        JSON.stringify({
          target: 'react',
          baseLocale: 'uk',
          compile: { outDir: './out-js' },
          dts: { outDir: './out-dts' },
        }),
        'utf-8',
      )

      const cfg = getConfig({ target: undefined, localesDir: './custom-locales' }, dir)
      assert.equal(cfg.target, 'react')
      assert.equal(cfg.baseLocale, 'uk')
      assert.equal(cfg.prettier, false)
      assert.equal(cfg.localesDir, path.join(dir, 'custom-locales'))
      assert.equal(cfg.compile.outDir, path.join(dir, 'out-js'))
      assert.deepEqual(cfg.dts, { outDir: path.join(dir, 'out-dts') })

      assert.throws(
        () => getConfig({ localesDir: '' }, dir),
        (err: unknown) => err instanceof KanjouConfigError && err.source === 'inline-options',
      )
      assert.throws(
        () => getConfig({ dts: { module: '@kanjou/core' } } as never, dir),
        KanjouConfigError,
      )
    })
  })

  await it('Should validate canonical BCP47 locales, namespace names, single layout, symlinks, and thenable exports', async () => {
    assert.equal(canonicalizeLocale('en-US'), 'en-US')
    assert.throws(() => canonicalizeLocale('cafe\u0301'), KanjouLoadError)
    assert.throws(() => validateNamespaceName('cafe\u0301'), KanjouLoadError)
    assert.equal(parse('cafe\u0301.ts').name, 'caf\u00e9')
    assert.equal(validateNamespaceName('common-ui_1'), 'common-ui_1')
    assert.match('auth', NAMESPACE_RE)

    for (const reserved of ['locales', 'namespaces', 'namespace', 'functions', 'fn']) {
      assert.ok(RESERVED_LOCALE_NAMES.has(reserved))
      assert.throws(() => canonicalizeLocale(reserved), KanjouLoadError)
    }
    for (const bad of ['pt_BR', 'en-us', 'x-private', 'i-klingon', '日本語', '']) {
      assert.throws(() => canonicalizeLocale(bad), KanjouLoadError)
    }
    for (const badNs of ['Common', '123', 'a.b', 'a/b', '']) {
      assert.throws(() => validateNamespaceName(badNs), KanjouLoadError)
    }

    await withTempDir(async (dir) => {
      const localesDir = path.join(dir, 'locales')
      await fs.mkdir(path.join(localesDir, 'en'), { recursive: true })
      await fs.writeFile(path.join(localesDir, 'en.ts'), 'export default { a: "A" }', 'utf-8')
      await fs.writeFile(
        path.join(localesDir, 'en', 'common.ts'),
        'export default { b: "B" }',
        'utf-8',
      )
      await assert.rejects(() => readAllLocales(localesDir), KanjouLoadError)

      const flatDir = path.join(dir, 'flat')
      await fs.mkdir(flatDir, { recursive: true })
      const thenableFile = path.join(flatDir, 'en.ts')
      await fs.writeFile(thenableFile, 'export default { then: () => "hi" }', 'utf-8')
      await assert.rejects(() => load(thenableFile), KanjouLoadError)
    })
  })

  await it('Should compile target-specific .mjs modules with flat keys and emit Register + virtual.kanjou.d.ts', async () => {
    const reactCode = compileMessages(
      { greet: 'Hi {$user.name}, count {$n :number}!' },
      '<inline>',
      { target: 'react' },
    )
    assert.match(reactCode, /from '@kanjou\/react'/)
    assert.match(reactCode, /v\?\.\["user\.name"\]/)

    const coreCode = compileMessages({ count: '{$n :number}' }, '<inline>', { target: 'core' })
    assert.match(coreCode, /from '@kanjou\/core'/)

    await withTempDir(async (dir) => {
      const localesDir = path.join(dir, 'locales')
      await fs.mkdir(localesDir, { recursive: true })
      await fs.writeFile(
        path.join(localesDir, 'en.ts'),
        'export default { hello: "Hi {$user.name}", badge: "{|VIP| :badge}" }',
        'utf-8',
      )

      const config = getConfig(
        {
          target: 'react',
          localesDir: './locales',
          compile: { outDir: './generated' },
          dts: { outDir: './generated' },
        },
        dir,
      )
      const generator = new Generator(config)

      const compiled = await generator.compile()
      assert.equal(compiled.length, 1)
      assert.ok(compiled[0]?.outputFile.endsWith('.mjs'))
      const compiledContent = await fs.readFile(compiled[0].outputFile, 'utf-8')
      assert.match(compiledContent, /v\?\.\["user\.name"\]/)

      const [dtsPath] = await generator.emitDts()
      assert.ok(dtsPath)
      const dts = await fs.readFile(dtsPath, 'utf-8')
      assert.doesNotMatch(dts, /@kanjou\/plugin/)
      assert.doesNotMatch(dts, /flatLocales/)
      assert.doesNotMatch(dts, /localeNamespaces/)
      assert.match(dts, /declare module "@kanjou\/react"/)
      assert.match(dts, /"badge": "badge"/)

      const [virtualDtsPath] = await generator.emitVirtualDts()
      assert.ok(virtualDtsPath)
      const virtualDts = await fs.readFile(virtualDtsPath, 'utf-8')
      assert.match(virtualDts, /declare module 'virtual:kanjou\/locales'/)
      assert.doesNotMatch(virtualDts, /virtual:kanjou\/namespaces/)

      const virtualMod = await generator.virtual('locales')
      assert.ok(virtualMod)
      assert.match(virtualMod.code, /import\("virtual:kanjou\/__internal\/locale\/en"\)/)
      assert.doesNotMatch(virtualMod.code, /\.then\(/)

      const compareRes = await compareLocales(config)
      assert.equal(compareRes.hasDifferences, false)
      assert.equal(compareRes.layout, 'flat')
    })
  })

  await it('Should emit loadable .mjs modules even inside a type=commonjs host package on Node >=24', async () => {
    await withTempDir(async (dir) => {
      await fs.writeFile(
        path.join(dir, 'package.json'),
        JSON.stringify({ name: 'cjs-host', type: 'commonjs' }),
        'utf-8',
      )
      await fs.mkdir(path.join(dir, 'node_modules', '@kanjou'), { recursive: true })
      await fs.symlink(
        path.join(REPO_ROOT, 'packages', 'react'),
        path.join(dir, 'node_modules', '@kanjou', 'react'),
        'dir',
      )
      await fs.symlink(
        path.join(REPO_ROOT, 'packages', 'core'),
        path.join(dir, 'node_modules', '@kanjou', 'core'),
        'dir',
      )

      const localesDir = path.join(dir, 'locales')
      await fs.mkdir(localesDir, { recursive: true })
      await fs.writeFile(
        path.join(localesDir, 'en.ts'),
        'export default { greet: "Hello {$name}!" }',
        'utf-8',
      )

      const config = getConfig(
        {
          target: 'react',
          localesDir: './locales',
          compile: { outDir: './generated' },
          dts: false,
        },
        dir,
      )
      const [compiled] = await new Generator(config).compile()
      assert.ok(compiled?.outputFile.endsWith('.mjs'))

      const mod = (await import(pathToFileURL(compiled.outputFile).href)) as {
        default: Record<string, unknown>
      }
      const { createTranslate } = (await import(
        pathToFileURL(path.join(REPO_ROOT, 'packages/react/dist/index.mjs')).href
      )) as typeof import('../../react/dist/index.mjs')
      const t = createTranslate({
        locale: 'en',
        messages: mod.default as never,
        options: { bidiIsolation: 'none' },
      })
      assert.equal(t('greet', { name: 'Ada' }), 'Hello Ada!')
    })
  })
})
