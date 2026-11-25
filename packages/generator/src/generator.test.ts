/// <reference types="node" />

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'
import { pathToFileURL } from 'node:url'

import {
  Generator,
  getConfig,
  KanjouAggregateBuildError,
  KanjouLoadError,
  KanjouMessageError,
} from '../dist/index.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanjou-generator-test-'))
  try {
    await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

await it('Should accept a real locale file exporting an empty object and throw KanjouLoadError when baseLocale is missing', async () => {
  await withTempDir(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.writeFile(path.join(localesDir, 'en.ts'), 'export default {}', 'utf-8')

    const okConfig = getConfig(
      {
        target: 'core',
        baseLocale: 'en',
        localesDir,
        compile: { outDir: './out' },
        dts: { outDir: './out' },
      },
      dir,
    )
    const okGen = new Generator(okConfig)
    const compiled = await okGen.compile()
    assert.equal(compiled.length, 1)
    const [dtsPath] = await okGen.emitDts()
    assert.ok(dtsPath)
    const dts = await fs.readFile(dtsPath, 'utf-8')
    assert.match(dts, /locale: "en";/)

    const missingBaseConfig = getConfig(
      {
        target: 'core',
        baseLocale: 'uk',
        localesDir,
        compile: { outDir: './out2' },
        dts: { outDir: './out2' },
      },
      dir,
    )
    const missingGen = new Generator(missingBaseConfig)
    await assert.rejects(
      () => missingGen.compile(),
      (err: unknown) => err instanceof KanjouLoadError && err.path === localesDir,
    )
    await assert.rejects(
      () => missingGen.emitDts(),
      (err: unknown) => err instanceof KanjouLoadError && err.path === localesDir,
    )
    await assert.rejects(
      () => missingGen.emitVirtualDts(),
      (err: unknown) => err instanceof KanjouLoadError && err.path === localesDir,
    )
  })
})

await it('Should stage compile outputs in memory and leave prior .mjs files untouched and zero partial outputs on failure', async () => {
  await withTempDir(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    const outDir = path.join(dir, 'generated')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.writeFile(path.join(localesDir, 'en.ts'), 'export default { hi: "Hello v1" }', 'utf-8')
    await fs.writeFile(path.join(localesDir, 'de.ts'), 'export default { hi: "Hallo v1" }', 'utf-8')

    const config = getConfig(
      {
        target: 'core',
        baseLocale: 'en',
        localesDir,
        compile: { outDir },
        dts: false,
      },
      dir,
    )
    const generator = new Generator(config)
    await generator.compile()

    const enOut = path.join(outDir, 'en.mjs')
    const priorEnContent = await fs.readFile(enOut, 'utf-8')

    await fs.writeFile(path.join(localesDir, 'en.ts'), 'export default { hi: "Hello v2" }', 'utf-8')
    await fs.writeFile(path.join(localesDir, 'de.ts'), 'export default { hi: "Hallo v2" }', 'utf-8')
    await fs.writeFile(path.join(localesDir, 'fr.ts'), 'export default { hi: "{$broken" }', 'utf-8')

    await assert.rejects(() => generator.compile(), KanjouMessageError)

    assert.equal(await fs.readFile(enOut, 'utf-8'), priorEnContent)
    await assert.rejects(() => fs.access(path.join(outDir, 'fr.mjs')))
  })
})

await it('Should prune only stale compile-owned .mjs files after full compile success while preserving .d.ts and unrelated files', async () => {
  await withTempDir(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    const outDir = path.join(dir, 'generated')
    await fs.mkdir(path.join(localesDir, 'en'), { recursive: true })
    await fs.mkdir(path.join(localesDir, 'fr'), { recursive: true })
    await fs.writeFile(
      path.join(localesDir, 'en', 'common.ts'),
      'export default { hi: "Hi" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(localesDir, 'en', 'auth.ts'),
      'export default { login: "Login" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(localesDir, 'fr', 'common.ts'),
      'export default { hi: "Salut" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(localesDir, 'fr', 'auth.ts'),
      'export default { login: "Connexion" }',
      'utf-8',
    )

    const config = getConfig(
      {
        target: 'core',
        baseLocale: 'en',
        localesDir,
        compile: { outDir },
        dts: { outDir },
      },
      dir,
    )
    const generator = new Generator(config)
    await generator.compile()
    await generator.emitDts()

    const userNote = path.join(outDir, 'notes.txt')
    const userJs = path.join(outDir, 'custom.js')
    await fs.writeFile(userNote, 'keep me', 'utf-8')
    await fs.writeFile(userJs, 'export const custom = true\n', 'utf-8')

    await fs.rm(path.join(localesDir, 'fr'), { recursive: true, force: true })
    await fs.rm(path.join(localesDir, 'en', 'auth.ts'))

    await generator.compile()

    await assert.rejects(() => fs.access(path.join(outDir, 'fr', 'common.mjs')))
    await assert.rejects(() => fs.access(path.join(outDir, 'fr')))
    await assert.rejects(() => fs.access(path.join(outDir, 'en', 'auth.mjs')))
    assert.equal(await fs.readFile(userNote, 'utf-8'), 'keep me')
    assert.equal(await fs.readFile(userJs, 'utf-8'), 'export const custom = true\n')
    await fs.access(path.join(outDir, 'locales.kanjou.d.ts'))
    await fs.access(path.join(outDir, 'en', 'common.mjs'))
  })
})

await it('Should enforce matching namespaces, matching IDs, and static input parameter compatibility against baseLocale', async () => {
  await withTempDir(async (dir) => {
    const nsLocales = path.join(dir, 'ns-locales')
    await fs.mkdir(path.join(nsLocales, 'en'), { recursive: true })
    await fs.mkdir(path.join(nsLocales, 'uk'), { recursive: true })
    await fs.writeFile(
      path.join(nsLocales, 'en', 'common.ts'),
      'export default { ok: "OK" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(nsLocales, 'uk', 'common.ts'),
      'export default { ok: "Гаразд" }',
      'utf-8',
    )
    await fs.writeFile(path.join(nsLocales, 'uk', 'extra.ts'), 'export default { x: "X" }', 'utf-8')

    const nsGen = new Generator(
      getConfig(
        {
          target: 'core',
          localesDir: nsLocales,
          compile: { outDir: './out-ns' },
          dts: false,
        },
        dir,
      ),
    )
    await assert.rejects(
      () => nsGen.compile(),
      (err: unknown) => err instanceof KanjouLoadError && err.message.includes('extra namespace'),
    )

    const paramLocales = path.join(dir, 'param-locales')
    await fs.mkdir(paramLocales, { recursive: true })
    const paramGen = new Generator(
      getConfig(
        {
          target: 'core',
          localesDir: paramLocales,
          compile: { outDir: './out-param' },
          dts: false,
        },
        dir,
      ),
    )

    // Compatible cases: omitted base variable, .local variable, :number -> :integer, :number -> :string
    await fs.writeFile(
      path.join(paramLocales, 'en.ts'),
      `export default {
        greet: "Hi {$first} {$last}",
        numToInt: "Count: {$n :number}",
        numToStr: "Val: {$n :number}",
      }`,
      'utf-8',
    )
    await fs.writeFile(
      path.join(paramLocales, 'uk.ts'),
      `export default {
        greet: ".local $u = {$first}\\n{{Привіт {$u}}}",
        numToInt: "Кількість: {$n :integer}",
        numToStr: "Значення: {$n :string}",
      }`,
      'utf-8',
    )
    const okCompiled = await paramGen.compile()
    assert.equal(okCompiled.length, 2)

    // Incompatible: extra ID
    await fs.writeFile(
      path.join(paramLocales, 'uk.ts'),
      `export default {
        greet: "Привіт {$first}",
        numToInt: "Кількість: {$n :integer}",
        numToStr: "Значення: {$n :string}",
        extraKey: "Extra",
      }`,
      'utf-8',
    )
    await assert.rejects(
      () => paramGen.compile(),
      (err: unknown) => err instanceof KanjouMessageError && err.messageKey === 'extraKey',
    )

    // Incompatible: new external variable
    await fs.writeFile(
      path.join(paramLocales, 'uk.ts'),
      `export default {
        greet: "Привіт {$first} {$invented}",
        numToInt: "Кількість: {$n :integer}",
        numToStr: "Значення: {$n :string}",
      }`,
      'utf-8',
    )
    await assert.rejects(
      () => paramGen.compile(),
      (err: unknown) =>
        err instanceof KanjouMessageError &&
        err.messageKey === 'greet' &&
        err.message.includes('$invented'),
    )

    // Incompatible: narrowing :string -> :number
    await fs.writeFile(
      path.join(paramLocales, 'en.ts'),
      'export default { val: "Value: {$v :string}" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(paramLocales, 'uk.ts'),
      'export default { val: "Значення: {$v :number}" }',
      'utf-8',
    )
    await assert.rejects(
      () => paramGen.compile(),
      (err: unknown) =>
        err instanceof KanjouMessageError &&
        err.messageKey === 'val' &&
        err.message.includes('narrows'),
    )
  })
})

await it('Should disable Prettier by default, preserve output mtime, and skip reformatting when dts content is unchanged', async () => {
  await withTempDir(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    const outDir = path.join(dir, 'generated')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.writeFile(path.join(localesDir, 'en.ts'), 'export default { hi: "Hello" }', 'utf-8')

    const defaultCfg = getConfig({ target: 'core', localesDir, dts: { outDir } }, dir)
    assert.equal(defaultCfg.prettier, false)

    const prettierCfg = getConfig(
      { target: 'core', localesDir, dts: { outDir }, prettier: true },
      dir,
    )
    const gen = new Generator(prettierCfg)

    const [dtsPath] = await gen.emitDts()
    const [vDtsPath] = await gen.emitVirtualDts()
    assert.ok(dtsPath && vDtsPath)

    const mtime1 = (await fs.stat(dtsPath, { bigint: true })).mtimeNs
    const vMtime1 = (await fs.stat(vDtsPath, { bigint: true })).mtimeNs

    await new Promise((resolve) => setTimeout(resolve, 15))
    await gen.emitDts()
    await gen.emitVirtualDts()

    const mtime2 = (await fs.stat(dtsPath, { bigint: true })).mtimeNs
    const vMtime2 = (await fs.stat(vDtsPath, { bigint: true })).mtimeNs
    assert.equal(mtime2, mtime1)
    assert.equal(vMtime2, vMtime1)
  })
})

await it('Should emit Register.parts for literal-operand and .local-chained custom functions without @kanjou/plugin reference', async () => {
  await withTempDir(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    const outDir = path.join(dir, 'generated')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.writeFile(
      path.join(localesDir, 'en.ts'),
      `export default {
        lit: "{|VIP| :badge}",
        chained: ".local $v = {|GOLD| :italic}\\n{{{$v}}}",
      }`,
      'utf-8',
    )

    const gen = new Generator(
      getConfig({ target: 'react', localesDir, compile: { outDir }, dts: { outDir } }, dir),
    )
    const compiled = await gen.compile()
    assert.equal(compiled.length, 1)
    await assert.rejects(() => fs.access(path.join(outDir, 'en.d.mts')))

    const [dtsPath] = await gen.emitDts()
    assert.ok(dtsPath)
    const dts = await fs.readFile(dtsPath, 'utf-8')
    assert.doesNotMatch(dts, /@kanjou\/plugin/)
    assert.match(dts, /"lit": "badge"/)
    assert.match(dts, /"chained": "italic"/)
  })
})

await it('Should return raw import() promises from virtual loader maps so catalogs with a callable then message resolve', async () => {
  await withTempDir(async (dir) => {
    await fs.mkdir(path.join(dir, 'node_modules', '@kanjou'), { recursive: true })
    await fs.symlink(
      path.join(REPO_ROOT, 'packages', 'core'),
      path.join(dir, 'node_modules', '@kanjou', 'core'),
      'dir',
    )

    const localesDir = path.join(dir, 'locales')
    const outDir = path.join(dir, 'generated')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.writeFile(
      path.join(localesDir, 'en.ts'),
      'export default { then: "Step {$n :number}" }',
      'utf-8',
    )

    const gen = new Generator(
      getConfig({ target: 'core', localesDir, compile: { outDir }, dts: false }, dir),
    )
    const [compiled] = await gen.compile()
    const vMod = await gen.virtual('locales')
    assert.ok(vMod)
    assert.doesNotMatch(vMod.code, /\.then\(/)

    const rewritten = vMod.code.replace(
      'virtual:kanjou/__internal/locale/en',
      pathToFileURL(compiled.outputFile).href,
    )
    const loaderFile = path.join(dir, 'virtual-locales.mjs')
    await fs.writeFile(loaderFile, rewritten, 'utf-8')

    const map = (await import(pathToFileURL(loaderFile).href)) as {
      default: Record<string, () => Promise<{ default: Record<string, unknown> }>>
    }
    const enLoader = map.default.en
    assert.ok(enLoader)
    const loadedCatalog = await enLoader()
    assert.ok('render' in (loadedCatalog.default.then as object))
  })
})

await it('Should serve only canonical locales and namespace/<name> virtual routes and omit removed routes from virtual.kanjou.d.ts', async () => {
  await withTempDir(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    const dtsDir = path.join(dir, 'generated')
    await fs.mkdir(path.join(localesDir, 'en'), { recursive: true })
    await fs.writeFile(
      path.join(localesDir, 'en', 'common.ts'),
      'export default { ok: "OK" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(localesDir, 'en', 'fn.ts'),
      'export default { label: "Fn namespace" }',
      'utf-8',
    )

    const gen = new Generator(
      getConfig({ target: 'core', localesDir, dts: { outDir: dtsDir } }, dir),
    )

    const removedResults = await Promise.all(
      ['functions', 'fn/number', 'namespaces', 'en', 'locales'].map((route) => gen.virtual(route)),
    )
    removedResults.forEach((res) => {
      assert.equal(res, null)
    })

    const commonRoute = await gen.virtual('namespace/common')
    assert.ok(commonRoute)
    assert.match(commonRoute.code, /virtual:kanjou\/__internal\/namespace\/en\/common/)
    assert.doesNotMatch(commonRoute.code, /\.then\(/)

    const fnRoute = await gen.virtual('namespace/fn')
    assert.ok(fnRoute)
    assert.match(fnRoute.code, /virtual:kanjou\/__internal\/namespace\/en\/fn/)

    const [vDtsPath] = await gen.emitVirtualDts()
    assert.ok(vDtsPath)
    const vDts = await fs.readFile(vDtsPath, 'utf-8')
    assert.match(vDts, /declare module "virtual:kanjou\/namespace\/common"/)
    assert.match(vDts, /declare module "virtual:kanjou\/namespace\/fn"/)
    assert.doesNotMatch(vDts, /virtual:kanjou\/functions/)
    assert.doesNotMatch(vDts, /virtual:kanjou\/namespaces/)
  })
})

await it('Should isolate namespace VirtualModule.watchFiles to that namespace entry, symlink target, and transitive imports', async () => {
  await withTempDir(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    const sharedDir = path.join(dir, 'shared')
    await fs.mkdir(path.join(localesDir, 'en'), { recursive: true })
    await fs.mkdir(path.join(localesDir, 'uk'), { recursive: true })
    await fs.mkdir(sharedDir, { recursive: true })

    const depA = path.join(sharedDir, 'dep-a.json')
    const realTargetA = path.join(sharedDir, 'real-a.ts')
    const depB = path.join(sharedDir, 'dep-b.json')
    const enA = path.join(localesDir, 'en', 'a.ts')
    const enB = path.join(localesDir, 'en', 'b.ts')
    const ukA = path.join(localesDir, 'uk', 'a.ts')
    const ukB = path.join(localesDir, 'uk', 'b.ts')

    await fs.writeFile(depA, JSON.stringify({ keyA: 'Alpha v1' }), 'utf-8')
    await fs.writeFile(depB, JSON.stringify({ keyB: 'Beta' }), 'utf-8')
    await fs.writeFile(
      realTargetA,
      `import d from './dep-a.json'\nexport default { msg: d.keyA }\n`,
      'utf-8',
    )
    await fs.symlink(realTargetA, enA, 'file')
    await fs.writeFile(
      enB,
      `import d from '../../shared/dep-b.json'\nexport default { other: d.keyB }\n`,
      'utf-8',
    )
    await fs.writeFile(ukA, 'export default { msg: "Альфа" }\n', 'utf-8')
    await fs.writeFile(ukB, 'export default { other: "Бета" }\n', 'utf-8')

    const gen = new Generator(getConfig({ target: 'core', localesDir, dts: false }, dir))
    const mod1 = await gen.virtual('__internal/namespace/en/a', { internal: true })
    assert.ok(mod1)
    assert.match(mod1.code, /Alpha v1/)
    assert.ok(mod1.watchFiles.includes(enA))
    assert.ok(mod1.watchFiles.includes(await fs.realpath(realTargetA)))
    assert.ok(mod1.watchFiles.includes(await fs.realpath(depA)))
    assert.equal(mod1.watchFiles.includes(enB), false)
    assert.equal(mod1.watchFiles.includes(await fs.realpath(depB)), false)
    assert.equal(mod1.watchFiles.includes(ukA), false)

    await fs.writeFile(depA, JSON.stringify({ keyA: 'Alpha v2' }), 'utf-8')
    const mod2 = await gen.virtual('__internal/namespace/en/a', { internal: true })
    assert.ok(mod2)
    assert.match(mod2.code, /Alpha v2/)
  })
})

await it('Should collect all independent message and cross-file errors into KanjouAggregateBuildError while preserving single error subclasses', async () => {
  await withTempDir(async (dir) => {
    const localesDir = path.join(dir, 'locales')
    await fs.mkdir(localesDir, { recursive: true })

    await fs.writeFile(path.join(localesDir, 'en.ts'), 'export default { a: "{$broken" }', 'utf-8')
    const gen = new Generator(
      getConfig(
        { target: 'core', localesDir, compile: { outDir: './out' }, dts: { outDir: './out' } },
        dir,
      ),
    )

    await assert.rejects(() => gen.compile(), KanjouMessageError)
    await assert.rejects(() => gen.emitDts(), KanjouMessageError)

    await fs.writeFile(
      path.join(localesDir, 'en.ts'),
      'export default { a: "{$bad1", b: "{$bad2", c: "OK" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(localesDir, 'uk.ts'),
      'export default { a: "А", b: "Б", c: "{$bad3" }',
      'utf-8',
    )

    await assert.rejects(
      () => gen.compile(),
      (err: unknown) => err instanceof KanjouAggregateBuildError && err.errors.length === 3,
    )
    await assert.rejects(
      () => gen.emitDts(),
      (err: unknown) => err instanceof KanjouAggregateBuildError && err.errors.length === 2,
    )
  })
})
