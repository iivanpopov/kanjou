/// <reference types="node" />

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'
import { pathToFileURL } from 'node:url'

const CLI_ROOT = path.resolve(import.meta.dirname, '..')
const REPO_ROOT = path.resolve(CLI_ROOT, '../..')
const CLI_BIN = path.join(CLI_ROOT, 'dist', 'cli.mjs')
const CORE_PKG_DIR = path.join(REPO_ROOT, 'packages', 'core')

async function withTempProject(fn: (dir: string) => Promise<void>): Promise<void> {
  const rawDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanjou-cli-bin-'))
  const dir = await fs.realpath(rawDir)
  try {
    await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

function runCli(
  cwd: string,
  args: string[],
  timeout = 10000,
): {
  status: number | null
  stdout: string
  stderr: string
  signal: NodeJS.Signals | null
} {
  const res = spawnSync(process.execPath, [CLI_BIN, ...args], {
    cwd,
    encoding: 'utf-8',
    timeout,
  })
  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    signal: res.signal,
  }
}

await it('Should declare ESM module type, Node >= 24 engine, and no legacy CJS exports', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(CLI_ROOT, 'package.json'), 'utf-8')) as {
    type?: string
    main?: string
    types?: string
    engines?: { node?: string }
    exports?: Record<string, Record<string, string>>
  }
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.engines?.node, '>=24')
  assert.equal(pkg.main, undefined)
  assert.equal(pkg.types, undefined)
  assert.equal(pkg.exports?.['.']?.import, './dist/index.mjs')
  assert.equal(pkg.exports?.['.']?.require, undefined)
})

await it('Should compile .mjs modules loadable from both ESM and CommonJS host packages', async () => {
  await withTempProject(async (dir) => {
    await fs.mkdir(path.join(dir, 'node_modules', '@kanjou'), { recursive: true })
    await fs.symlink(CORE_PKG_DIR, path.join(dir, 'node_modules', '@kanjou', 'core'), 'dir')
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'export default { hello: "Hello {$name}" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({
        target: 'core',
        baseLocale: 'en',
        localesDir: './locales',
        compile: { outDir: './generated' },
      }),
      'utf-8',
    )

    const res = runCli(dir, ['compile'])
    assert.equal(res.status, 0)

    const compiledPath = path.join(dir, 'generated', 'en.mjs')
    const esmLoaded = (await import(pathToFileURL(compiledPath).href)) as {
      default: Record<string, (values?: Record<string, unknown>) => string>
    }
    assert.match(esmLoaded.default['hello']?.({ name: 'Ada' }) ?? '', /Ada/)

    const req = createRequire(path.join(dir, 'host.cjs'))
    const cjsLoaded = req(compiledPath) as {
      default: Record<string, (values?: Record<string, unknown>) => string>
    }
    assert.match(cjsLoaded.default['hello']?.({ name: 'Grace' }) ?? '', /Grace/)
  })
})

await it('Should exit 0 on generate and emit Register declaration without @kanjou/plugin or virtual.kanjou.d.ts', async () => {
  await withTempProject(async (dir) => {
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'export default { greet: "Hi {$name}" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({
        target: 'core',
        baseLocale: 'en',
        localesDir: './locales',
        dts: { outDir: './types' },
      }),
      'utf-8',
    )

    const res = runCli(dir, ['generate'])
    assert.equal(res.status, 0)

    const dts = await fs.readFile(path.join(dir, 'types', 'locales.kanjou.d.ts'), 'utf-8')
    assert.match(dts, /declare module "@kanjou\/core"/)
    assert.match(dts, /interface Register/)
    assert.equal(dts.includes('@kanjou/plugin'), false)
    assert.equal(dts.includes('virtual:kanjou/'), false)
    await assert.rejects(() => fs.stat(path.join(dir, 'types', 'virtual.kanjou.d.ts')))
  })
})

await it('Should exit non-zero and include resolved localesDir and cause when baseLocale or localesDir is missing', async () => {
  await withTempProject(async (dir) => {
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ target: 'core', baseLocale: 'en', localesDir: './missing-locales' }),
      'utf-8',
    )

    const expectedPath = path.join(dir, 'missing-locales')
    const genRes = runCli(dir, ['generate'])
    assert.equal(genRes.status, 1)
    assert.equal(genRes.stdout.trim(), '')
    assert.ok(genRes.stderr.includes('en'))
    assert.ok(genRes.stderr.includes(expectedPath))
    assert.match(genRes.stderr, /ENOENT|no such file/)

    await fs.mkdir(expectedPath, { recursive: true })
    await fs.writeFile(path.join(expectedPath, 'fr.ts'), 'export default { ok: "Oui" }', 'utf-8')
    const missingBaseRes = runCli(dir, ['generate'])
    assert.equal(missingBaseRes.status, 1)
    assert.ok(missingBaseRes.stderr.includes(expectedPath))
    assert.ok(missingBaseRes.stderr.includes('en'))
  })
})

await it('Should exit non-zero and emit no success output when compile fails', async () => {
  await withTempProject(async (dir) => {
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'export default { bad: "Hello {name" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({
        target: 'core',
        baseLocale: 'en',
        localesDir: './locales',
        compile: { outDir: './generated' },
      }),
      'utf-8',
    )

    const res = runCli(dir, ['compile'])
    assert.equal(res.status, 1)
    assert.equal(res.stdout.trim(), '')
    assert.match(res.stderr, /Invalid message "bad"/)
    await assert.rejects(() => fs.stat(path.join(dir, 'generated', 'en.mjs')))
  })
})

await it('Should exit non-zero when a locale module has an unsettled top-level await', async () => {
  await withTempProject(async (dir) => {
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'await new Promise(() => {})\nexport default { a: "A" }\n',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({
        target: 'core',
        baseLocale: 'en',
        localesDir: './locales',
        compile: { outDir: './generated' },
      }),
      'utf-8',
    )

    const res = runCli(dir, ['compile'], 5000)
    assert.equal(res.signal, null)
    assert.equal(res.status, 1)
    assert.equal(res.stdout.trim(), '')
    assert.match(res.stderr, /did not finish before process exit/)
    await assert.rejects(() => fs.stat(path.join(dir, 'generated', 'en.mjs')))
  })
})

await it('Should exit non-zero when a locale exports a callable thenable property', async () => {
  await withTempProject(async (dir) => {
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'export default { then: () => {}, a: "A" }\n',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({
        target: 'core',
        baseLocale: 'en',
        localesDir: './locales',
        compile: { outDir: './generated' },
      }),
      'utf-8',
    )

    const res = runCli(dir, ['compile'], 5000)
    assert.equal(res.status, 1)
    assert.equal(res.stdout.trim(), '')
    assert.match(res.stderr, /message "then" must be a string, received function/)
  })
})

await it('Should exit 0 and compile a valid message with ID "then"', async () => {
  await withTempProject(async (dir) => {
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'export default { then: "Then value" }\n',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({
        target: 'core',
        baseLocale: 'en',
        localesDir: './locales',
        compile: { outDir: './generated' },
      }),
      'utf-8',
    )

    const res = runCli(dir, ['compile'])
    assert.equal(res.status, 0)
    const compiled = await fs.readFile(path.join(dir, 'generated', 'en.mjs'), 'utf-8')
    assert.match(compiled, /\bthen:/)
  })
})

await it('Should exit 1 with diff output when compare finds differences and exit 0 when synchronized', async () => {
  await withTempProject(async (dir) => {
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'export default { a: "A", b: "B" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'locales', 'uk.ts'),
      'export default { a: "А", extra: "X" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ target: 'core', baseLocale: 'en', localesDir: './locales' }),
      'utf-8',
    )

    const diffRes = runCli(dir, ['compare'])
    assert.equal(diffRes.status, 1)
    assert.match(diffRes.stdout, /uk/)
    assert.match(diffRes.stdout, /missing "b" from en/)
    assert.match(diffRes.stdout, /extra "extra" not in en/)

    await fs.writeFile(
      path.join(dir, 'locales', 'uk.ts'),
      'export default { a: "А", b: "Б" }',
      'utf-8',
    )
    const syncRes = runCli(dir, ['compare'])
    assert.equal(syncRes.status, 0)
    assert.equal(syncRes.stdout.trim(), '')
  })
})
