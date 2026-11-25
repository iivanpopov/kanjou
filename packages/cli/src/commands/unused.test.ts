/// <reference types="node" />

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'

import { findUnusedKeys, KanjouCliError, unused } from '../../dist/index.mjs'

const CLI_ROOT = path.resolve(import.meta.dirname, '../..')
const REPO_ROOT = path.resolve(CLI_ROOT, '../..')
const CLI_BIN = path.join(CLI_ROOT, 'dist', 'cli.mjs')
const CORE_PKG_DIR = path.join(REPO_ROOT, 'packages', 'core')
const REACT_PKG_DIR = path.join(REPO_ROOT, 'packages', 'react')

async function linkKanjouPackages(projectDir: string): Promise<void> {
  const scopeDir = path.join(projectDir, 'node_modules', '@kanjou')
  await fs.mkdir(scopeDir, { recursive: true })
  await fs.symlink(CORE_PKG_DIR, path.join(scopeDir, 'core'), 'dir')
  await fs.symlink(REACT_PKG_DIR, path.join(scopeDir, 'react'), 'dir')
}

async function withTempProject(fn: (dir: string) => Promise<void>): Promise<void> {
  const rawDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanjou-cli-unused-'))
  const dir = await fs.realpath(rawDir)
  try {
    await linkKanjouPackages(dir)
    await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

function runCliUnused(
  cwd: string,
  args: string[] = [],
): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI_BIN, 'unused', ...args], {
    cwd,
    encoding: 'utf-8',
    timeout: 15000,
  })
  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
  }
}

function writeBasicTsconfig(dir: string, extra: Record<string, unknown> = {}): Promise<void> {
  return fs.writeFile(
    path.join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ESNext',
        module: 'ESNext',
        moduleResolution: 'bundler',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
      },
      include: ['src/**/*'],
      ...extra,
    }),
    'utf-8',
  )
}

await it('Should satisfy ESM and engines.node >= 24 metadata and run TS7 unused analysis under Node >= 24', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(CLI_ROOT, 'package.json'), 'utf-8')) as {
    type?: string
    engines?: { node?: string }
  }
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.engines?.node, '>=24')
  const major = Number(process.versions.node.split('.')[0])
  assert.ok(major >= 24, `Expected Node >= 24, got ${process.versions.node}`)

  await withTempProject(async (dir) => {
    await writeBasicTsconfig(dir)
    await fs.mkdir(path.join(dir, 'src'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'src', 'app.ts'),
      `import { useTranslate } from '@kanjou/react'\nconst t = useTranslate()\nexport const out = t('used')\n`,
      'utf-8',
    )
    const result = findUnusedKeys({
      tsconfigPath: path.join(dir, 'tsconfig.json'),
      allKeys: ['used', 'stale'],
    })
    assert.deepEqual(result, ['stale'])
  })
})

await it('Should mark literal keys, finite unions, enum values, and bounded templates as used while reporting remaining unused keys', async () => {
  await withTempProject(async (dir) => {
    await writeBasicTsconfig(dir)
    await fs.mkdir(path.join(dir, 'src'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'src', 'i18n.ts'),
      `import { createTranslate } from '@kanjou/core'\nexport const t = createTranslate({ locale: 'en', messages: {} })\n`,
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'src', 'app.ts'),
      `
import { defineTranslate, useTranslate } from '@kanjou/react'
import { formatMessage, formatMessageParts } from '@kanjou/core'
import * as i18n from './i18n'

enum Section { A = 'enum.a', B = 'enum.b' }
declare const unionKey: 'union.x' | 'union.y'
declare const enumKey: Section
declare const errCode: string
declare const finiteCode: 'only.one' | 'only.two'

const rt = useTranslate()
const makeBound = defineTranslate({ locale: 'en', messages: {} })
const boundT = makeBound('en')
export const v1 = rt('lit.key')
export const v2 = rt(unionKey)
export const v3 = rt(enumKey)
export const v4 = rt(\`errors.\${errCode}\`)
export const v5 = rt(\`\${finiteCode}\`)
export const v6 = defineTranslate({ locale: 'en', messages: {} })('en')('define.key')
export const v6b = boundT('define.bound')
export const v7 = i18n.t('ns.direct')
export const v8 = i18n.t.rich('ns.rich')
export const v9 = formatMessage('en', {}, 'fmt.key')
export const v10 = formatMessageParts('en', {}, 'fmt.parts')
`,
      'utf-8',
    )

    const result = findUnusedKeys({
      tsconfigPath: path.join(dir, 'tsconfig.json'),
      allKeys: [
        'lit.key',
        'union.x',
        'union.y',
        'enum.a',
        'enum.b',
        'errors.notFound',
        'errors.timeout',
        'only.one',
        'only.two',
        'define.key',
        'define.bound',
        'ns.direct',
        'ns.rich',
        'fmt.key',
        'fmt.parts',
        'truly.unused.1',
        'truly.unused.2',
      ],
    })

    assert.deepEqual(result, ['truly.unused.1', 'truly.unused.2'])
  })
})

await it('Should exit 0 with unused keys on stdout and exit 0 with empty stdout when no keys are unused', async () => {
  await withTempProject(async (dir) => {
    await writeBasicTsconfig(dir)
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
    await fs.mkdir(path.join(dir, 'src'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ target: 'core', baseLocale: 'en', localesDir: './locales' }),
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'export default { used: "Used", leftover: "Leftover" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'src', 'app.ts'),
      `import { createTranslate } from '@kanjou/core'\nconst t = createTranslate({ locale: 'en', messages: {} })\nexport const x = t('used')\n`,
      'utf-8',
    )

    const withUnused = runCliUnused(dir)
    assert.equal(withUnused.status, 0)
    assert.equal(withUnused.stdout.trim(), 'leftover')

    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'export default { used: "Used" }',
      'utf-8',
    )
    const noneUnused = runCliUnused(dir)
    assert.equal(noneUnused.status, 0)
    assert.equal(noneUnused.stdout.trim(), '')
  })
})

const UNBOUNDED_CASES = [
  {
    name: 'unbounded string',
    snippet: `declare const key: string\nexport const x = t(key)`,
  },
  {
    name: 'any type',
    snippet: `declare const key: any\nexport const x = t(key)`,
  },
  {
    name: 'unknown type',
    snippet: `declare const key: unknown\nexport const x = t(key as any)`,
  },
  {
    name: 'branded string union',
    snippet: `declare const key: 'a' | (string & {})\nexport const x = t(key)`,
  },
  {
    name: 'bare unbounded template',
    snippet: `declare const raw: string\nexport const x = t(\`\${raw}\`)`,
  },
  {
    name: 'template cast to any',
    snippet: `declare const raw: string\nexport const x = t(\`errors.\${raw}\` as any)`,
  },
]

UNBOUNDED_CASES.forEach(({ name, snippet }) => {
  void it(`Should throw KanjouCliError with file and line when recognized translator receives ${name}`, async () => {
    await withTempProject(async (dir) => {
      await writeBasicTsconfig(dir)
      await fs.mkdir(path.join(dir, 'src'), { recursive: true })
      const appPath = path.join(dir, 'src', 'app.ts')
      await fs.writeFile(
        appPath,
        [
          `import { useTranslate } from '@kanjou/react'`,
          `function helper(msg: string) { return msg }`,
          `declare const unrelated: string`,
          `export const ignored = helper(unrelated)`,
          `const t = useTranslate()`,
          snippet,
        ].join('\n'),
        'utf-8',
      )

      assert.throws(
        () =>
          findUnusedKeys({
            tsconfigPath: path.join(dir, 'tsconfig.json'),
            allKeys: ['a', 'b'],
          }),
        (err: unknown) => {
          assert.ok(err instanceof KanjouCliError)
          assert.ok(err.message.includes('app.ts:7:'))
          return true
        },
      )
    })
  })
})

const RECOGNIZED_UNBOUNDED_CALLERS = [
  {
    name: 'createTranslate',
    code: `import { createTranslate } from '@kanjou/core'\nconst t = createTranslate({ locale: 'en', messages: {} })\ndeclare const dyn: string\nexport const out = t(dyn)\n`,
    expectedLine: 'app.ts:4:',
  },
  {
    name: 'defineTranslate curried inline call',
    code: `import { defineTranslate } from '@kanjou/react'\ndeclare const dyn: string\nexport const out = defineTranslate({ locale: 'en', messages: {} })('en')(dyn)\n`,
    expectedLine: 'app.ts:3:',
  },
  {
    name: 'namespace i18n.t call',
    code: `import * as i18n from './i18n'\ndeclare const dyn: string\nexport const out = i18n.t(dyn)\n`,
    expectedLine: 'app.ts:3:',
  },
  {
    name: 'formatMessage',
    code: `import { formatMessage } from '@kanjou/core'\ndeclare const dyn: string\nexport const out = formatMessage('en', {}, dyn)\n`,
    expectedLine: 'app.ts:3:',
  },
  {
    name: 'formatMessageParts',
    code: `import { formatMessageParts } from '@kanjou/core'\ndeclare const dyn: string\nexport const out = formatMessageParts('en', {}, dyn)\n`,
    expectedLine: 'app.ts:3:',
  },
]

RECOGNIZED_UNBOUNDED_CALLERS.forEach(({ name, code, expectedLine }) => {
  void it(`Should throw KanjouCliError with file and line for unbounded key in ${name}`, async () => {
    await withTempProject(async (dir) => {
      await writeBasicTsconfig(dir)
      await fs.mkdir(path.join(dir, 'src'), { recursive: true })
      await fs.writeFile(
        path.join(dir, 'src', 'i18n.ts'),
        `import { createTranslate } from '@kanjou/core'\nexport const t = createTranslate({ locale: 'en', messages: {} })\n`,
        'utf-8',
      )
      await fs.writeFile(path.join(dir, 'src', 'app.ts'), code, 'utf-8')

      assert.throws(
        () =>
          findUnusedKeys({
            tsconfigPath: path.join(dir, 'tsconfig.json'),
            allKeys: ['a', 'b'],
          }),
        (err: unknown) => {
          assert.ok(err instanceof KanjouCliError)
          assert.ok(err.message.includes(expectedLine))
          return true
        },
      )
    })
  })
})

await it('Should exit non-zero and omit unused key list when CLI unused encounters unbounded key types', async () => {
  await withTempProject(async (dir) => {
    await writeBasicTsconfig(dir)
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
    await fs.mkdir(path.join(dir, 'src'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ target: 'react', baseLocale: 'en', localesDir: './locales' }),
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'export default { a: "A", b: "B" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'src', 'app.ts'),
      `import { useTranslate } from '@kanjou/react'\nconst t = useTranslate()\ndeclare const dyn: string\nexport const out = t(dyn)\n`,
      'utf-8',
    )

    const res = runCliUnused(dir)
    assert.equal(res.status, 1)
    assert.equal(res.stdout.trim(), '')
    assert.match(res.stderr, /app\.ts:4:/)
  })
})

await it('Should ignore finite unions under --ignore-full-catalog-union only when every catalog ID is covered and never by cardinality alone', async () => {
  await withTempProject(async (dir) => {
    await writeBasicTsconfig(dir)
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
    await fs.mkdir(path.join(dir, 'src'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ target: 'react', baseLocale: 'en', localesDir: './locales' }),
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'export default { a: "A", b: "B", c: "C", d: "D" }',
      'utf-8',
    )
    // Cardinality 4 == catalog size 4, but only 'a' is in catalog
    await fs.writeFile(
      path.join(dir, 'src', 'app.ts'),
      `import { useTranslate } from '@kanjou/react'\nconst t = useTranslate()\ndeclare const k: 'a' | 'x' | 'y' | 'z'\nexport const out = t(k)\n`,
      'utf-8',
    )

    const sameCardinality = findUnusedKeys({
      tsconfigPath: path.join(dir, 'tsconfig.json'),
      allKeys: ['a', 'b', 'c', 'd'],
      ignoreFullCatalogUnion: true,
    })
    assert.deepEqual(sameCardinality, ['b', 'c', 'd'])

    const cliSameCard = runCliUnused(dir, ['--ignore-full-catalog-union'])
    assert.equal(cliSameCard.status, 0)
    assert.deepEqual(cliSameCard.stdout.trim().split('\n'), ['b', 'c', 'd'])

    // True full catalog coverage (+ extra member) IS ignored
    await fs.writeFile(
      path.join(dir, 'src', 'app.ts'),
      `import { useTranslate } from '@kanjou/react'\nconst t = useTranslate()\ndeclare const full: 'a' | 'b' | 'c' | 'd' | 'extra'\nexport const out = t(full)\n`,
      'utf-8',
    )
    const cliFull = runCliUnused(dir, ['--ignore-full-catalog-union'])
    assert.equal(cliFull.status, 0)
    assert.deepEqual(cliFull.stdout.trim().split('\n'), ['a', 'b', 'c', 'd'])
  })
})

await it('Should never ignore unbounded string or any even when --ignore-full-catalog-union is passed', async () => {
  await withTempProject(async (dir) => {
    await writeBasicTsconfig(dir)
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
    await fs.mkdir(path.join(dir, 'src'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ target: 'react', baseLocale: 'en', localesDir: './locales' }),
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'export default { a: "A", b: "B" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'src', 'app.ts'),
      `import { useTranslate } from '@kanjou/react'\nconst t = useTranslate()\ndeclare const k: string\nexport const out = t(k)\n`,
      'utf-8',
    )

    assert.throws(
      () =>
        findUnusedKeys({
          tsconfigPath: path.join(dir, 'tsconfig.json'),
          allKeys: ['a', 'b'],
          ignoreFullCatalogUnion: true,
        }),
      (err: unknown) => err instanceof KanjouCliError,
    )

    const res = runCliUnused(dir, ['--ignore-full-catalog-union'])
    assert.equal(res.status, 1)
    assert.equal(res.stdout.trim(), '')
  })
})

await it('Should surface TS7 config diagnostics and exit non-zero on broken extends without running full typecheck or printing unused list', async () => {
  await withTempProject(async (dir) => {
    await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
    await fs.mkdir(path.join(dir, 'src'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ target: 'core', baseLocale: 'en', localesDir: './locales' }),
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'locales', 'en.ts'),
      'export default { a: "A", b: "B" }',
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        extends: './missing.base.json',
        include: ['src/**/*'],
      }),
      'utf-8',
    )
    // Intentional semantic error that must NOT be reported (proves full semantic typecheck does not run)
    await fs.writeFile(
      path.join(dir, 'src', 'app.ts'),
      `export const semanticErr: number = "not a number"\n`,
      'utf-8',
    )

    const res = runCliUnused(dir)
    assert.equal(res.status, 1)
    assert.equal(res.stdout.trim(), '')
    assert.match(res.stderr, /TS5083|missing\.base\.json/)
    assert.equal(res.stderr.includes('TS2322'), false)
  })
})

const EMPTY_PROJECT_CASES = [
  {
    name: 'empty include',
    tsconfig: { include: ['nonexistent/**/*'] },
    writeFiles: async () => {},
    expectedPattern: /TS18003|No source files/,
  },
  {
    name: 'empty files array without references',
    tsconfig: { files: [] },
    writeFiles: async () => {},
    expectedPattern: /TS18002|No source files/,
  },
  {
    name: 'broken project reference',
    tsconfig: { files: [], references: [{ path: './missing.ref.json' }] },
    writeFiles: async () => {},
    expectedPattern: /TS6053|missing\.ref\.json/,
  },
  {
    name: 'only declaration files matched',
    tsconfig: { include: ['src/**/*'] },
    writeFiles: async (dir: string) => {
      await fs.mkdir(path.join(dir, 'src'), { recursive: true })
      await fs.writeFile(path.join(dir, 'src', 'types.d.ts'), 'export type Foo = string\n', 'utf-8')
    },
    expectedPattern: /No source files matched/,
  },
]

EMPTY_PROJECT_CASES.forEach(({ name, tsconfig, writeFiles, expectedPattern }) => {
  void it(`Should surface TS7 diagnostics and exit non-zero on ${name}`, async () => {
    await withTempProject(async (dir) => {
      await fs.mkdir(path.join(dir, 'locales'), { recursive: true })
      await fs.writeFile(
        path.join(dir, 'kanjou.config.json'),
        JSON.stringify({ target: 'core', baseLocale: 'en', localesDir: './locales' }),
        'utf-8',
      )
      await fs.writeFile(path.join(dir, 'locales', 'en.ts'), 'export default { a: "A" }', 'utf-8')
      await fs.writeFile(path.join(dir, 'tsconfig.json'), JSON.stringify(tsconfig), 'utf-8')
      await writeFiles(dir)

      const res = runCliUnused(dir)
      assert.equal(res.status, 1)
      assert.equal(res.stdout.trim(), '')
      assert.match(res.stderr, expectedPattern)
    })
  })
})

await it('Should support solution-style tsconfig with files: [] and valid project references', async () => {
  await withTempProject(async (dir) => {
    await fs.mkdir(path.join(dir, 'src'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        files: [],
        references: [{ path: './tsconfig.app.json' }],
      }),
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'tsconfig.app.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ESNext',
          module: 'ESNext',
          moduleResolution: 'bundler',
          composite: true,
          strict: true,
          skipLibCheck: true,
        },
        include: ['src/**/*'],
      }),
      'utf-8',
    )
    await fs.writeFile(
      path.join(dir, 'src', 'app.ts'),
      `import { createTranslate } from '@kanjou/core'\nconst t = createTranslate({ locale: 'en', messages: {} })\nexport const x = t('used')\n`,
      'utf-8',
    )

    const result = findUnusedKeys({
      tsconfigPath: path.join(dir, 'tsconfig.json'),
      allKeys: ['used', 'unusedKey'],
    })
    assert.deepEqual(result, ['unusedKey'])
  })
})

await it('Should throw KanjouCliError with resolved localesDir and cause when unused runs with missing baseLocale or localesDir', async () => {
  await withTempProject(async (dir) => {
    await fs.writeFile(
      path.join(dir, 'kanjou.config.json'),
      JSON.stringify({ target: 'core', baseLocale: 'en', localesDir: './missing-locales' }),
      'utf-8',
    )

    const prevCwd = process.cwd()
    process.chdir(dir)
    try {
      await assert.rejects(
        () => unused(),
        (err: unknown) => {
          assert.ok(err instanceof KanjouCliError)
          assert.equal(err.localesDir, path.join(dir, 'missing-locales'))
          assert.ok(err.message.includes(path.join(dir, 'missing-locales')))
          assert.ok(err.cause instanceof Error)
          return true
        },
      )
    } finally {
      process.chdir(prevCwd)
    }
  })
})
