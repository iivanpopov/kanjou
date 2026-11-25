import type { ConfigInput } from '@kanjou/generator'
import type { AddressInfo } from 'node:net'

import { KanjouBuildError, KanjouPluginError } from '@kanjou/plugin'
import kanjou from '@kanjou/plugin/vite'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'
import { pathToFileURL } from 'node:url'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const requireFromExample = createRequire(
  path.join(REPO_ROOT, 'examples/react-vite-plugin/package.json'),
)

interface ViteBuildWatcherEvent {
  code: string
  error?: Error | undefined
}

interface ViteRollupWatcher {
  on(event: 'event', listener: (ev: ViteBuildWatcherEvent) => void): void
  close(): Promise<void>
}

interface ViteTransformResult {
  code: string
}

interface ViteServer {
  httpServer: { address(): AddressInfo | string | null } | null
  watcher: {
    getWatched(): Record<string, string[]>
    unwatch(paths: string | readonly string[]): Promise<void> | void
    on?(event: string, listener: () => void): void
    off?(event: string, listener: () => void): void
  }
  listen(port?: number): Promise<ViteServer>
  close(): Promise<void>
  transformRequest(url: string): Promise<ViteTransformResult | null>
  ssrLoadModule(url: string): Promise<Record<string, unknown>>
}

interface ViteInlineConfig {
  root?: string
  logLevel?: 'info' | 'warn' | 'error' | 'silent'
  plugins?: unknown[]
  server?: {
    port?: number
    host?: string
    strictPort?: boolean
  }
  build?: {
    outDir?: string
    emptyOutDir?: boolean
    minify?: boolean
    watch?: Record<string, unknown> | null
    lib?: {
      entry: string
      formats?: string[]
      fileName?: string
    }
    rolldownOptions?: {
      external?: string[]
      output?: {
        dir?: string
      }
    }
  }
}

interface ViteApi {
  build(config?: ViteInlineConfig): Promise<unknown>
  createServer(config?: ViteInlineConfig): Promise<ViteServer>
}

interface HmrPayload {
  type: string
  err?: {
    message?: string
    plugin?: string
    id?: string
  }
  updates?: Array<{ path: string; acceptedPath: string; type: string }>
  path?: string
}

let cachedVite: ViteApi | undefined

async function getVite(): Promise<ViteApi> {
  if (!cachedVite) {
    const resolved = requireFromExample.resolve('vite')
    cachedVite = (await import(pathToFileURL(resolved).href)) as ViteApi
  }
  return cachedVite
}

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanjou-vite-test-'))
  try {
    await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

async function linkWorkspacePackages(
  projectDir: string,
  names: readonly ('core' | 'react' | 'plugin')[],
): Promise<void> {
  const scopeDir = path.join(projectDir, 'node_modules', '@kanjou')
  await fs.mkdir(scopeDir, { recursive: true })
  await Promise.all(
    names.map((name) =>
      fs.symlink(path.join(REPO_ROOT, 'packages', name), path.join(scopeDir, name), 'dir'),
    ),
  )
}

async function readDirRecursive(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return await readDirRecursive(full)
      return [full]
    }),
  )
  return nested.flat()
}

async function readOutFilesText(outDir: string): Promise<string> {
  const files = await readDirRecursive(outDir)
  const jsFiles = files.filter((f) => f.endsWith('.js') || f.endsWith('.mjs'))
  const contents = await Promise.all(jsFiles.map((f) => fs.readFile(f, 'utf-8')))
  return contents.join('\n')
}

async function waitForFileMatch(
  filePath: string,
  pattern: RegExp,
  timeoutMs = 3000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs
  const check = async (): Promise<string> => {
    const content = await fs.readFile(filePath, 'utf-8').catch(() => '')
    if (pattern.test(content)) return content
    if (Date.now() >= deadline) {
      assert.match(content, pattern)
      return content
    }
    await new Promise((r) => setTimeout(r, 30))
    return await check()
  }
  return await check()
}

async function waitForWatcherReady(server: ViteServer): Promise<void> {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 150)
    if (typeof server.watcher.on === 'function') {
      // Allow Chokidar's initial fs.watch + 5ms throttle window to settle after listen()
      const noop = (): void => {}
      server.watcher.on('ready', noop)
      server.watcher.off?.('ready', noop)
    }
    void timer
  })
}

interface HmrSocketClient {
  mark(): number
  waitFor(
    predicate: (msg: HmrPayload) => boolean,
    fromIndex?: number,
    timeoutMs?: number,
  ): Promise<HmrPayload>
  close(): void
}

async function connectHmrSocket(server: ViteServer): Promise<HmrSocketClient> {
  const addr = server.httpServer?.address()
  assert.ok(addr && typeof addr === 'object', 'Expected HTTP server address')
  const ws = new WebSocket(`ws://127.0.0.1:${addr.port}`, 'vite-hmr')
  const messages: HmrPayload[] = []
  const waiters: Array<{
    fromIndex: number
    predicate: (msg: HmrPayload) => boolean
    resolve: (msg: HmrPayload) => void
    reject: (err: Error) => void
    timer: ReturnType<typeof setTimeout>
  }> = []

  ws.addEventListener('message', (event) => {
    let parsed: HmrPayload
    try {
      parsed = JSON.parse(String(event.data)) as HmrPayload
    } catch {
      return
    }
    messages.push(parsed)
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const waiter = waiters[i]
      if (messages.length - 1 >= waiter.fromIndex && waiter.predicate(parsed)) {
        waiters.splice(i, 1)
        clearTimeout(waiter.timer)
        waiter.resolve(parsed)
      }
    }
  })

  const waitFor = (
    predicate: (msg: HmrPayload) => boolean,
    fromIndex = 0,
    timeoutMs = 8000,
  ): Promise<HmrPayload> => {
    for (let i = fromIndex; i < messages.length; i += 1) {
      if (predicate(messages[i])) {
        return Promise.resolve(messages[i])
      }
    }
    return new Promise<HmrPayload>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.timer === timer)
        if (idx !== -1) waiters.splice(idx, 1)
        reject(
          new Error(
            `Timed out waiting for HMR message. Received so far: ${JSON.stringify(messages.slice(fromIndex))}`,
          ),
        )
      }, timeoutMs)
      waiters.push({ fromIndex, predicate, resolve, reject, timer })
    })
  }

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out opening HMR WebSocket')), 5000)
    ws.addEventListener('open', () => {
      clearTimeout(timer)
      resolve()
    })
    ws.addEventListener('error', () => {
      clearTimeout(timer)
      reject(new Error('WebSocket connection error'))
    })
  })
  await waitFor((msg) => msg.type === 'connected', 0)

  return {
    mark: () => messages.length,
    waitFor,
    close: () => {
      for (const waiter of waiters) {
        clearTimeout(waiter.timer)
      }
      waiters.length = 0
      ws.close()
    },
  }
}

interface WatchBuildSession {
  readonly watcher: ViteRollupWatcher
  mark(): number
  waitFor(
    predicate: (ev: ViteBuildWatcherEvent) => boolean,
    fromIndex?: number,
    timeoutMs?: number,
  ): Promise<ViteBuildWatcherEvent>
  close(): Promise<void>
}

function createWatchBuildSession(watcher: ViteRollupWatcher): WatchBuildSession {
  const events: ViteBuildWatcherEvent[] = []
  const waiters: Array<{
    fromIndex: number
    predicate: (ev: ViteBuildWatcherEvent) => boolean
    resolve: (ev: ViteBuildWatcherEvent) => void
    reject: (err: Error) => void
    timer: ReturnType<typeof setTimeout>
  }> = []

  watcher.on('event', (ev) => {
    events.push(ev)
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const waiter = waiters[i]
      if (events.length - 1 >= waiter.fromIndex && waiter.predicate(ev)) {
        waiters.splice(i, 1)
        clearTimeout(waiter.timer)
        waiter.resolve(ev)
      }
    }
  })

  return {
    watcher,
    mark: () => events.length,
    waitFor(
      predicate: (ev: ViteBuildWatcherEvent) => boolean,
      fromIndex = 0,
      timeoutMs = 10000,
    ): Promise<ViteBuildWatcherEvent> {
      for (let i = fromIndex; i < events.length; i += 1) {
        if (predicate(events[i])) {
          return Promise.resolve(events[i])
        }
      }
      return new Promise<ViteBuildWatcherEvent>((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = waiters.findIndex((w) => w.timer === timer)
          if (idx !== -1) waiters.splice(idx, 1)
          reject(
            new Error(
              `Timed out waiting for watch event. Events so far: ${JSON.stringify(events.slice(fromIndex).map((e) => e.code))}`,
            ),
          )
        }, timeoutMs)
        waiters.push({ fromIndex, predicate, resolve, reject, timer })
      })
    },
    async close(): Promise<void> {
      for (const waiter of waiters) {
        clearTimeout(waiter.timer)
      }
      waiters.length = 0
      await watcher.close()
    },
  }
}

function createViteBaseConfig(
  root: string,
  entry: string,
  pluginOptions?: ConfigInput,
  outDir = 'dist',
): ViteInlineConfig {
  return {
    root,
    logLevel: 'silent',
    plugins: [kanjou(pluginOptions)],
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
    },
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry,
        formats: ['es'],
        fileName: 'entry',
      },
      rolldownOptions: {
        external: ['@kanjou/core', '@kanjou/react'],
      },
    },
  }
}

await it('Should rebuild bundle and dts in vite build --watch when locale or namespace files are added, renamed, or deleted', async () => {
  const vite = await getVite()

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['core', 'react', 'plugin'])
    const localesDir = path.join(dir, 'locales')
    const dtsDir = path.join(dir, 'generated')
    const outDir = path.join(dir, 'dist')
    const entry = path.join(dir, 'src', 'entry.js')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(path.join(localesDir, 'en.ts'), 'export default { hi: "Hello" }', 'utf-8')
    await fs.writeFile(
      entry,
      `import locales from 'virtual:kanjou/locales'\nexport default locales\n`,
      'utf-8',
    )

    const watcher = (await vite.build({
      ...createViteBaseConfig(dir, entry, {
        target: 'react',
        localesDir: './locales',
        dts: { outDir: './generated' },
      }),
      build: {
        ...createViteBaseConfig(dir, entry).build,
        watch: {},
      },
    })) as ViteRollupWatcher
    const session = createWatchBuildSession(watcher)

    try {
      await session.waitFor((ev) => ev.code === 'BUNDLE_END')
      let bundleText = await readOutFilesText(outDir)
      assert.match(bundleText, /"Hello"/)
      let dtsText = await fs.readFile(path.join(dtsDir, 'locales.kanjou.d.ts'), 'utf-8')
      assert.match(dtsText, /"en"/)

      let mark = session.mark()
      await fs.writeFile(
        path.join(localesDir, 'fr.ts'),
        'export default { hi: "Bonjour" }',
        'utf-8',
      )
      await session.waitFor((ev) => ev.code === 'BUNDLE_END', mark)
      bundleText = await readOutFilesText(outDir)
      assert.match(bundleText, /"Bonjour"/)
      dtsText = await fs.readFile(path.join(dtsDir, 'locales.kanjou.d.ts'), 'utf-8')
      assert.match(dtsText, /"fr"/)

      mark = session.mark()
      await fs.rename(path.join(localesDir, 'fr.ts'), path.join(localesDir, 'es.ts'))
      await session.waitFor((ev) => ev.code === 'BUNDLE_END', mark)
      bundleText = await readOutFilesText(outDir)
      assert.match(bundleText, /__internal\/locale\/es/)
      assert.doesNotMatch(bundleText, /__internal\/locale\/fr/)
      dtsText = await fs.readFile(path.join(dtsDir, 'locales.kanjou.d.ts'), 'utf-8')
      assert.match(dtsText, /"es"/)
      assert.doesNotMatch(dtsText, /"fr"/)

      mark = session.mark()
      await fs.rm(path.join(localesDir, 'es.ts'))
      await session.waitFor((ev) => ev.code === 'BUNDLE_END', mark)
      bundleText = await readOutFilesText(outDir)
      assert.doesNotMatch(bundleText, /__internal\/locale\/es/)
      dtsText = await fs.readFile(path.join(dtsDir, 'locales.kanjou.d.ts'), 'utf-8')
      assert.doesNotMatch(dtsText, /"es"/)
    } finally {
      await session.close()
    }
  })

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['core', 'react', 'plugin'])
    const localesDir = path.join(dir, 'locales')
    const dtsDir = path.join(dir, 'generated')
    const outDir = path.join(dir, 'dist')
    const entry = path.join(dir, 'src', 'entry.js')
    await fs.mkdir(path.join(localesDir, 'en'), { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(
      path.join(localesDir, 'en', 'common.ts'),
      'export default { save: "Save" }',
      'utf-8',
    )
    await fs.writeFile(
      entry,
      `import common from 'virtual:kanjou/namespace/common'\nexport default common\n`,
      'utf-8',
    )

    const watcher = (await vite.build({
      ...createViteBaseConfig(dir, entry, {
        target: 'react',
        localesDir: './locales',
        dts: { outDir: './generated' },
      }),
      build: {
        ...createViteBaseConfig(dir, entry).build,
        watch: {},
      },
    })) as ViteRollupWatcher
    const session = createWatchBuildSession(watcher)

    try {
      await session.waitFor((ev) => ev.code === 'BUNDLE_END')

      let mark = session.mark()
      await fs.mkdir(path.join(localesDir, 'uk'), { recursive: true })
      await fs.writeFile(
        path.join(localesDir, 'uk', 'common.ts'),
        'export default { save: "Зберегти" }',
        'utf-8',
      )
      await session.waitFor((ev) => ev.code === 'BUNDLE_END', mark)
      let bundleText = await readOutFilesText(outDir)
      assert.match(bundleText, /Зберегти/)
      const dtsText = await fs.readFile(path.join(dtsDir, 'locales.kanjou.d.ts'), 'utf-8')
      assert.match(dtsText, /"uk"/)

      mark = session.mark()
      await fs.writeFile(
        path.join(localesDir, 'en', 'admin.ts'),
        'export default { panel: "Panel" }',
        'utf-8',
      )
      await session.waitFor((ev) => ev.code === 'BUNDLE_END', mark)
      let virtualDts = await fs.readFile(path.join(dtsDir, 'virtual.kanjou.d.ts'), 'utf-8')
      assert.match(virtualDts, /virtual:kanjou\/namespace\/admin/)

      mark = session.mark()
      await fs.rename(
        path.join(localesDir, 'en', 'admin.ts'),
        path.join(localesDir, 'en', 'settings.ts'),
      )
      await session.waitFor((ev) => ev.code === 'BUNDLE_END', mark)
      virtualDts = await fs.readFile(path.join(dtsDir, 'virtual.kanjou.d.ts'), 'utf-8')
      assert.match(virtualDts, /virtual:kanjou\/namespace\/settings/)
      assert.doesNotMatch(virtualDts, /virtual:kanjou\/namespace\/admin/)

      mark = session.mark()
      await fs.rm(path.join(localesDir, 'uk', 'common.ts'))
      await session.waitFor((ev) => ev.code === 'BUNDLE_END', mark)
      bundleText = await readOutFilesText(outDir)
      assert.doesNotMatch(bundleText, /__internal\/namespace\/uk\/common/)
    } finally {
      await session.close()
    }
  })
})

await it('Should reject dts.outDir inside or equal to Vite build.outDir', async () => {
  const vite = await getVite()

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['core', 'react', 'plugin'])
    const localesDir = path.join(dir, 'locales')
    const entry = path.join(dir, 'src', 'entry.js')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(path.join(localesDir, 'en.ts'), 'export default { hi: "Hi" }', 'utf-8')
    await fs.writeFile(
      entry,
      `import locales from 'virtual:kanjou/locales'\nexport default locales\n`,
      'utf-8',
    )

    await assert.rejects(
      async () => {
        await vite.build(
          createViteBaseConfig(
            dir,
            entry,
            { target: 'react', localesDir: './locales', dts: { outDir: './dist' } },
            'dist',
          ),
        )
      },
      (err: unknown) => {
        assert.ok(err instanceof KanjouPluginError)
        assert.ok(err instanceof KanjouBuildError)
        assert.match(err.message, /dts\.outDir/)
        assert.match(err.message, /build\.outDir/)
        return true
      },
    )

    await assert.rejects(
      async () => {
        await vite.build(
          createViteBaseConfig(
            dir,
            entry,
            { target: 'react', localesDir: './locales', dts: { outDir: './custom-out/types' } },
            'custom-out',
          ),
        )
      },
      (err: unknown) => {
        assert.ok(err instanceof KanjouPluginError)
        return true
      },
    )

    await assert.rejects(
      async () => {
        const base = createViteBaseConfig(dir, entry, {
          target: 'react',
          localesDir: './locales',
          dts: { outDir: './bundle-out/dts' },
        })
        await vite.build({
          ...base,
          build: {
            ...base.build,
            rolldownOptions: {
              external: ['@kanjou/core', '@kanjou/react'],
              output: { dir: 'bundle-out' },
            },
          },
        })
      },
      (err: unknown) => {
        assert.ok(err instanceof KanjouPluginError)
        return true
      },
    )

    await assert.rejects(
      async () => {
        await vite.createServer(
          createViteBaseConfig(
            dir,
            entry,
            { target: 'react', localesDir: './locales', dts: { outDir: './dist' } },
            'dist',
          ),
        )
      },
      (err: unknown) => {
        assert.ok(err instanceof KanjouPluginError)
        return true
      },
    )

    await vite.build(
      createViteBaseConfig(dir, entry, { target: 'react', localesDir: './locales', dts: false }),
    )
  })
})

await it('Should ignore invalid kanjou.config.json in process.cwd() and load config from Vite root', async () => {
  const vite = await getVite()

  await withTempDir(async (brokenCwd) => {
    await withTempDir(async (validRoot) => {
      await fs.writeFile(path.join(brokenCwd, 'kanjou.config.json'), '{ broken json', 'utf-8')
      await linkWorkspacePackages(validRoot, ['core', 'react', 'plugin'])
      const localesDir = path.join(validRoot, 'i18n')
      const entry = path.join(validRoot, 'src', 'entry.js')
      await fs.mkdir(localesDir, { recursive: true })
      await fs.mkdir(path.dirname(entry), { recursive: true })
      await fs.writeFile(
        path.join(localesDir, 'en.ts'),
        'export default { ok: "FromRoot" }',
        'utf-8',
      )
      await fs.writeFile(
        path.join(validRoot, 'kanjou.config.json'),
        JSON.stringify({
          target: 'react',
          localesDir: './i18n',
          dts: { outDir: './types-out' },
        }),
        'utf-8',
      )
      await fs.writeFile(
        entry,
        `import locales from 'virtual:kanjou/locales'\nexport default locales\n`,
        'utf-8',
      )

      const prevCwd = process.cwd()
      process.chdir(brokenCwd)
      try {
        await vite.build(createViteBaseConfig(validRoot, entry))
        const dts = await fs.readFile(
          path.join(validRoot, 'types-out', 'locales.kanjou.d.ts'),
          'utf-8',
        )
        assert.match(dts, /ok/)

        const server = await vite.createServer(createViteBaseConfig(validRoot, entry))
        try {
          await server.listen(0)
          const res = await server.transformRequest('\0virtual:kanjou/__internal/locale/en')
          assert.ok(res)
          assert.match(res.code, /FromRoot/)
        } finally {
          await server.close()
        }
      } finally {
        process.chdir(prevCwd)
      }
    })
  })
})

await it('Should update virtual maps, virtual.kanjou.d.ts, and send Vite HMR notifications when adding a locale or namespace in dev', async () => {
  const vite = await getVite()

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['core', 'react', 'plugin'])
    const localesDir = path.join(dir, 'locales')
    const dtsDir = path.join(dir, 'generated')
    const entry = path.join(dir, 'src', 'entry.js')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(path.join(localesDir, 'en.ts'), 'export default { hi: "Hello" }', 'utf-8')
    await fs.writeFile(
      entry,
      `import locales from 'virtual:kanjou/locales'\nexport default locales\n`,
      'utf-8',
    )

    const server = await vite.createServer(
      createViteBaseConfig(dir, entry, {
        target: 'react',
        localesDir: './locales',
        dts: { outDir: './generated' },
      }),
    )
    let ws: HmrSocketClient | undefined
    try {
      await server.listen(0)
      await waitForWatcherReady(server)
      ws = await connectHmrSocket(server)
      const initial = await server.transformRequest('virtual:kanjou/locales')
      assert.ok(initial)
      assert.doesNotMatch(initial.code, /"de"/)

      let mark = ws.mark()
      const dePath = path.join(localesDir, 'de.ts')
      await fs.writeFile(dePath, 'export default { hi: "Hallo" }', 'utf-8')
      const addMsg = await ws.waitFor((m) => m.type === 'update' || m.type === 'full-reload', mark)
      assert.ok(addMsg.type === 'update' || addMsg.type === 'full-reload')

      const updatedLocales = await server.transformRequest('virtual:kanjou/locales')
      assert.ok(updatedLocales)
      assert.match(updatedLocales.code, /"de"/)
      const dts = await fs.readFile(path.join(dtsDir, 'locales.kanjou.d.ts'), 'utf-8')
      assert.match(dts, /"de"/)

      await new Promise((r) => setTimeout(r, 50))
      mark = ws.mark()
      await fs.writeFile(dePath, 'export default { hi: "Guten Tag" }', 'utf-8')
      const editMsg = await ws.waitFor((m) => m.type === 'update' || m.type === 'full-reload', mark)
      assert.ok(editMsg.type === 'update' || editMsg.type === 'full-reload')
    } finally {
      ws?.close()
      await server.close()
    }
  })

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['core', 'react', 'plugin'])
    const localesDir = path.join(dir, 'locales')
    const dtsDir = path.join(dir, 'generated')
    const entry = path.join(dir, 'src', 'entry.js')
    await fs.mkdir(path.join(localesDir, 'en'), { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(
      path.join(localesDir, 'en', 'common.ts'),
      'export default { save: "Save" }',
      'utf-8',
    )
    await fs.writeFile(
      entry,
      `import common from 'virtual:kanjou/namespace/common'\nexport default common\n`,
      'utf-8',
    )

    const server = await vite.createServer(
      createViteBaseConfig(dir, entry, {
        target: 'react',
        localesDir: './locales',
        dts: { outDir: './generated' },
      }),
    )
    let ws: HmrSocketClient | undefined
    try {
      await server.listen(0)
      await waitForWatcherReady(server)
      ws = await connectHmrSocket(server)
      const initial = await server.transformRequest('virtual:kanjou/namespace/common')
      assert.ok(initial)
      assert.doesNotMatch(initial.code, /"uk"/)

      const mark = ws.mark()
      await fs.mkdir(path.join(localesDir, 'uk'), { recursive: true })
      await fs.writeFile(
        path.join(localesDir, 'uk', 'common.ts'),
        'export default { save: "Зберегти" }',
        'utf-8',
      )
      await ws.waitFor((m) => m.type === 'update' || m.type === 'full-reload', mark)

      const updatedNs = await server.transformRequest('virtual:kanjou/namespace/common')
      assert.ok(updatedNs)
      assert.match(updatedNs.code, /"uk"/)

      await fs.writeFile(
        path.join(localesDir, 'en', 'admin.ts'),
        'export default { title: "Admin" }',
        'utf-8',
      )
      const virtualDts = await waitForFileMatch(
        path.join(dtsDir, 'virtual.kanjou.d.ts'),
        /virtual:kanjou\/namespace\/admin/,
      )
      assert.match(virtualDts, /virtual:kanjou\/namespace\/admin/)
    } finally {
      ws?.close()
      await server.close()
    }
  })
})

await it('Should watch initially failing locale files so fixing them recovers in dev HMR and vite build --watch', async () => {
  const vite = await getVite()

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['core', 'react', 'plugin'])
    const localesDir = path.join(dir, 'locales')
    const entry = path.join(dir, 'src', 'entry.js')
    const enPath = path.join(localesDir, 'en.ts')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(enPath, 'export default { hi: "Hi {" }', 'utf-8')
    await fs.writeFile(
      entry,
      `import locales from 'virtual:kanjou/locales'\nexport default locales\n`,
      'utf-8',
    )

    const server = await vite.createServer(
      createViteBaseConfig(dir, entry, {
        target: 'react',
        localesDir: './locales',
        dts: false,
      }),
    )
    let ws: HmrSocketClient | undefined
    try {
      await server.listen(0)
      await waitForWatcherReady(server)
      ws = await connectHmrSocket(server)

      await assert.rejects(async () => {
        await server.transformRequest('\0virtual:kanjou/__internal/locale/en')
      })

      const mark = ws.mark()
      await fs.writeFile(enPath, 'export default { hi: "Fixed" }', 'utf-8')
      await ws.waitFor((m) => m.type === 'update' || m.type === 'full-reload', mark)

      const recovered = await server.transformRequest('\0virtual:kanjou/__internal/locale/en')
      assert.ok(recovered)
      assert.match(recovered.code, /"Fixed"/)
    } finally {
      ws?.close()
      await server.close()
    }
  })

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['core', 'react', 'plugin'])
    const localesDir = path.join(dir, 'locales')
    const outDir = path.join(dir, 'dist')
    const entry = path.join(dir, 'src', 'entry.js')
    const enPath = path.join(localesDir, 'en.ts')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(enPath, 'export default { hi: "Hi {" }', 'utf-8')
    await fs.writeFile(
      entry,
      `import locales from 'virtual:kanjou/locales'\nexport default locales\n`,
      'utf-8',
    )

    const watcher = (await vite.build({
      ...createViteBaseConfig(dir, entry, {
        target: 'react',
        localesDir: './locales',
        dts: { outDir: './generated' },
      }),
      build: {
        ...createViteBaseConfig(dir, entry).build,
        watch: {},
      },
    })) as ViteRollupWatcher
    const session = createWatchBuildSession(watcher)

    try {
      await session.waitFor((ev) => ev.code === 'ERROR')
      const mark = session.mark()
      await fs.writeFile(enPath, 'export default { hi: "FixedInWatch" }', 'utf-8')
      await session.waitFor((ev) => ev.code === 'BUNDLE_END', mark)

      const bundleText = await readOutFilesText(outDir)
      assert.match(bundleText, /FixedInWatch/)
    } finally {
      await session.close()
    }
  })
})

await it('Should start dev server, surface overlay, preserve last-good dts, and avoid stale virtual responses on base-locale message error with dts enabled', async () => {
  const vite = await getVite()

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['core', 'react', 'plugin'])
    const localesDir = path.join(dir, 'locales')
    const entry = path.join(dir, 'src', 'entry.js')
    const enPath = path.join(localesDir, 'en.ts')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(enPath, 'export default { hi: "Hi {" }', 'utf-8')
    await fs.writeFile(
      entry,
      `import locales from 'virtual:kanjou/locales'\nexport default locales\n`,
      'utf-8',
    )

    const server = await vite.createServer(
      createViteBaseConfig(dir, entry, {
        target: 'react',
        localesDir: './locales',
        dts: { outDir: './generated' },
      }),
    )
    let ws: HmrSocketClient | undefined
    try {
      await server.listen(0)
      await waitForWatcherReady(server)
      ws = await connectHmrSocket(server)

      await assert.rejects(async () => {
        await server.transformRequest('virtual:kanjou/locales')
      })

      const mark = ws.mark()
      await fs.writeFile(enPath, 'export default { hi: "StartedOk" }', 'utf-8')
      await ws.waitFor((m) => m.type === 'update' || m.type === 'full-reload', mark)

      const okRes = await server.transformRequest('virtual:kanjou/locales')
      assert.ok(okRes)
      const dts = await fs.readFile(path.join(dir, 'generated', 'locales.kanjou.d.ts'), 'utf-8')
      assert.match(dts, /hi/)
    } finally {
      ws?.close()
      await server.close()
    }
  })

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['core', 'react', 'plugin'])
    const localesDir = path.join(dir, 'locales')
    const dtsDir = path.join(dir, 'generated')
    const entry = path.join(dir, 'src', 'entry.js')
    const enPath = path.join(localesDir, 'en.ts')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(enPath, 'export default { greeting: "Hello" }', 'utf-8')
    await fs.writeFile(
      entry,
      `import locales from 'virtual:kanjou/locales'\nexport default locales\n`,
      'utf-8',
    )

    const server = await vite.createServer(
      createViteBaseConfig(dir, entry, {
        target: 'react',
        localesDir: './locales',
        dts: { outDir: './generated' },
      }),
    )
    let ws: HmrSocketClient | undefined
    try {
      await server.listen(0)
      await waitForWatcherReady(server)
      ws = await connectHmrSocket(server)

      assert.ok(await server.transformRequest('virtual:kanjou/locales'))
      assert.ok(await server.transformRequest('\0virtual:kanjou/__internal/locale/en'))
      const goodDts = await fs.readFile(path.join(dtsDir, 'locales.kanjou.d.ts'), 'utf-8')
      assert.match(goodDts, /greeting/)

      let mark = ws.mark()
      await fs.writeFile(enPath, 'export default { greeting: "Hi {" }', 'utf-8')
      const errMsg = await ws.waitFor((m) => m.type === 'error', mark)
      assert.equal(errMsg.type, 'error')
      assert.ok(errMsg.err?.message)

      const preservedDts = await fs.readFile(path.join(dtsDir, 'locales.kanjou.d.ts'), 'utf-8')
      assert.equal(preservedDts, goodDts)

      await assert.rejects(async () => {
        await server.transformRequest('virtual:kanjou/locales')
      })
      await assert.rejects(async () => {
        await server.transformRequest('\0virtual:kanjou/__internal/locale/en')
      })

      // Avoid Chokidar's 5ms per-file watch throttle between consecutive writes to en.ts
      await new Promise((r) => setTimeout(r, 50))
      mark = ws.mark()
      await fs.writeFile(enPath, 'export default { greeting: "Hello", farewell: "Bye" }', 'utf-8')
      await ws.waitFor((m) => m.type === 'update' || m.type === 'full-reload', mark)

      const recovered = await server.transformRequest('\0virtual:kanjou/__internal/locale/en')
      assert.ok(recovered)
      assert.match(recovered.code, /farewell/)
      const updatedDts = await fs.readFile(path.join(dtsDir, 'locales.kanjou.d.ts'), 'utf-8')
      assert.match(updatedDts, /farewell/)
    } finally {
      ws?.close()
      await server.close()
    }
  })
})

await it('Should emit Vite diagnostic with specifier, concrete reason, and importer on invalid virtual import', async () => {
  const vite = await getVite()

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['core', 'react', 'plugin'])
    const localesDir = path.join(dir, 'locales')
    const entry = path.join(dir, 'src', 'entry.js')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(path.join(localesDir, 'en.ts'), 'export default { hi: "Hi" }', 'utf-8')

    const cases = [
      { specifier: 'virtual:kanjou/zz', reasonPattern: /unsupported route/i },
      { specifier: 'virtual:kanjou/namespace/BadName', reasonPattern: /\^\[a-z\]/ },
      { specifier: 'virtual:kanjou/functions', reasonPattern: /removed/i },
      {
        specifier: 'virtual:kanjou/__internal/locale/en',
        reasonPattern: /cannot be imported directly/i,
      },
    ]

    for (const { specifier, reasonPattern } of cases) {
      // eslint-disable-next-line no-await-in-loop
      await fs.writeFile(entry, `import x from '${specifier}'\nexport default x\n`, 'utf-8')

      // eslint-disable-next-line no-await-in-loop
      await assert.rejects(
        async () => {
          await vite.build(
            createViteBaseConfig(dir, entry, {
              target: 'react',
              localesDir: './locales',
              dts: false,
            }),
          )
        },
        (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err)
          assert.ok(msg.includes(specifier), `Expected specifier ${specifier} in: ${msg}`)
          assert.match(msg, reasonPattern)
          assert.ok(msg.includes('entry.js'), `Expected importer entry.js in: ${msg}`)
          return true
        },
      )
    }

    await fs.writeFile(entry, `import x from 'virtual:kanjou/zz'\nexport default x\n`, 'utf-8')
    const server = await vite.createServer(
      createViteBaseConfig(dir, entry, { target: 'react', localesDir: './locales', dts: false }),
    )
    try {
      await server.listen(0)
      await server.transformRequest('/src/entry.js')
      await assert.rejects(
        async () => {
          await server.transformRequest('\0virtual:kanjou/zz')
        },
        (err: unknown) => {
          assert.ok(err instanceof KanjouPluginError)
          assert.equal(err.virtualId, 'virtual:kanjou/zz')
          assert.deepEqual(err.searchPaths, [localesDir])
          assert.match(err.message, /entry\.js/)
          return true
        },
      )
      await assert.rejects(
        async () => {
          await server.ssrLoadModule('/src/entry.js')
        },
        (err: unknown) => {
          assert.ok(err instanceof Error)
          assert.match(err.message, /virtual:kanjou\/zz/)
          assert.match(err.message, /entry\.js/)
          return true
        },
      )
    } finally {
      await server.close()
    }
  })
})

await it('Should surface Vite error overlay on invalid kanjou.config.json in dev and recover on valid save', async () => {
  const vite = await getVite()

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['core', 'react', 'plugin'])
    const localesDirA = path.join(dir, 'locales-a')
    const localesDirB = path.join(dir, 'locales-b')
    const configPath = path.join(dir, 'kanjou.config.json')
    const entry = path.join(dir, 'src', 'entry.js')
    await fs.mkdir(localesDirA, { recursive: true })
    await fs.mkdir(localesDirB, { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(path.join(localesDirA, 'en.ts'), 'export default { src: "FromA" }', 'utf-8')
    await fs.writeFile(path.join(localesDirB, 'en.ts'), 'export default { src: "FromB" }', 'utf-8')
    await fs.writeFile(
      configPath,
      JSON.stringify({
        target: 'react',
        localesDir: './locales-a',
        dts: { outDir: './generated' },
      }),
      'utf-8',
    )
    await fs.writeFile(
      entry,
      `import locales from 'virtual:kanjou/locales'\nexport default locales\n`,
      'utf-8',
    )

    const server = await vite.createServer(createViteBaseConfig(dir, entry))
    let ws: HmrSocketClient | undefined
    try {
      await server.listen(0)
      await waitForWatcherReady(server)
      ws = await connectHmrSocket(server)

      assert.ok(await server.transformRequest('virtual:kanjou/locales'))
      const firstEn = await server.transformRequest('\0virtual:kanjou/__internal/locale/en')
      assert.ok(firstEn)
      assert.match(firstEn.code, /FromA/)

      let mark = ws.mark()
      await fs.writeFile(configPath, '{ invalid json', 'utf-8')
      const errMsg = await ws.waitFor((m) => m.type === 'error', mark)
      assert.equal(errMsg.type, 'error')

      await assert.rejects(async () => {
        await server.transformRequest('virtual:kanjou/locales')
      })

      // Avoid Chokidar's 5ms per-file watch throttle between consecutive writes to kanjou.config.json
      await new Promise((r) => setTimeout(r, 50))
      mark = ws.mark()
      await fs.writeFile(
        configPath,
        JSON.stringify({
          target: 'react',
          localesDir: './locales-b',
          dts: { outDir: './generated' },
        }),
        'utf-8',
      )
      await ws.waitFor((m) => m.type === 'update' || m.type === 'full-reload', mark)

      assert.ok(await server.transformRequest('virtual:kanjou/locales'))
      const recoveredEn = await server.transformRequest('\0virtual:kanjou/__internal/locale/en')
      assert.ok(recoveredEn)
      assert.match(recoveredEn.code, /FromB/)
    } finally {
      ws?.close()
      await server.close()
    }
  })
})

await it('Should unwatch old external localesDir when kanjou.config.json changes without leaking watcher entries', async () => {
  const vite = await getVite()

  await withTempDir(async (root) => {
    await withTempDir(async (extParent) => {
      await linkWorkspacePackages(root, ['core', 'react', 'plugin'])
      const ext0 = path.join(extParent, 'ext0')
      const ext1 = path.join(extParent, 'ext1')
      const ext2 = path.join(extParent, 'ext2')
      await Promise.all([
        fs.mkdir(ext0, { recursive: true }),
        fs.mkdir(ext1, { recursive: true }),
        fs.mkdir(ext2, { recursive: true }),
      ])
      await Promise.all([
        fs.writeFile(path.join(ext0, 'en.ts'), 'export default { v: "ext0" }', 'utf-8'),
        fs.writeFile(path.join(ext1, 'en.ts'), 'export default { v: "ext1" }', 'utf-8'),
        fs.writeFile(path.join(ext2, 'en.ts'), 'export default { v: "ext2" }', 'utf-8'),
      ])

      const configPath = path.join(root, 'kanjou.config.json')
      const entry = path.join(root, 'src', 'entry.js')
      await fs.mkdir(path.dirname(entry), { recursive: true })
      await fs.writeFile(
        configPath,
        JSON.stringify({ target: 'react', localesDir: ext0, dts: false }),
        'utf-8',
      )
      await fs.writeFile(
        entry,
        `import locales from 'virtual:kanjou/locales'\nexport default locales\n`,
        'utf-8',
      )

      const server = await vite.createServer(createViteBaseConfig(root, entry))
      const unwatchedPaths: string[] = []
      const origUnwatch = server.watcher.unwatch.bind(server.watcher)
      server.watcher.unwatch = (paths: string | readonly string[]) => {
        if (typeof paths === 'string') unwatchedPaths.push(paths)
        else unwatchedPaths.push(...paths)
        return origUnwatch(paths)
      }

      let ws: HmrSocketClient | undefined
      try {
        await server.listen(0)
        await waitForWatcherReady(server)
        ws = await connectHmrSocket(server)

        await server.transformRequest('virtual:kanjou/locales')
        await server.transformRequest('\0virtual:kanjou/__internal/locale/en')

        const realExt0 = await fs.realpath(ext0)
        const realExt1 = await fs.realpath(ext1)
        const realExt2 = await fs.realpath(ext2)

        assert.ok(Object.keys(server.watcher.getWatched()).some((k) => k === realExt0))

        let mark = ws.mark()
        await fs.writeFile(
          configPath,
          JSON.stringify({ target: 'react', localesDir: ext1, dts: false }),
          'utf-8',
        )
        await ws.waitFor((m) => m.type === 'update' || m.type === 'full-reload', mark)
        await server.transformRequest('virtual:kanjou/locales')
        await server.transformRequest('\0virtual:kanjou/__internal/locale/en')

        assert.ok(unwatchedPaths.includes(realExt0))
        assert.equal((server.watcher.getWatched()[realExt0] ?? []).length, 0)
        assert.ok((server.watcher.getWatched()[realExt1] ?? []).includes('en.ts'))

        await new Promise((r) => setTimeout(r, 50))
        mark = ws.mark()
        await fs.writeFile(
          configPath,
          JSON.stringify({ target: 'react', localesDir: ext2, dts: false }),
          'utf-8',
        )
        await ws.waitFor((m) => m.type === 'update' || m.type === 'full-reload', mark)
        await server.transformRequest('virtual:kanjou/locales')
        await server.transformRequest('\0virtual:kanjou/__internal/locale/en')

        assert.ok(unwatchedPaths.includes(realExt1))
        assert.equal((server.watcher.getWatched()[realExt1] ?? []).length, 0)
        assert.ok((server.watcher.getWatched()[realExt2] ?? []).includes('en.ts'))

        mark = ws.mark()
        await fs.writeFile(path.join(ext2, 'en.ts'), 'export default { v: "ext2-edited" }', 'utf-8')
        await ws.waitFor((m) => m.type === 'update' || m.type === 'full-reload', mark)
        const ext2Res = await server.transformRequest('\0virtual:kanjou/__internal/locale/en')
        assert.ok(ext2Res)
        assert.match(ext2Res.code, /ext2-edited/)
      } finally {
        ws?.close()
        await server.close()
      }
    })
  })
})

await it('Should build a target react project via Vite when only @kanjou/react and @kanjou/plugin are installed', async () => {
  const vite = await getVite()

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['react', 'plugin'])
    const localesDir = path.join(dir, 'locales')
    const outDir = path.join(dir, 'dist')
    const entry = path.join(dir, 'src', 'entry.js')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(
      path.join(localesDir, 'en.ts'),
      'export default { greet: "Hi {$name}" }',
      'utf-8',
    )
    await fs.writeFile(
      entry,
      `import locales from 'virtual:kanjou/locales'\nexport default locales\n`,
      'utf-8',
    )

    const base = createViteBaseConfig(dir, entry, {
      target: 'react',
      localesDir: './locales',
      dts: { outDir: './generated' },
    })
    await vite.build({
      ...base,
      build: {
        ...base.build,
        rolldownOptions: {
          external: ['@kanjou/react'],
        },
      },
    })

    const bundleText = await readOutFilesText(outDir)
    assert.match(bundleText, /@kanjou\/react/)
    assert.doesNotMatch(bundleText, /@kanjou\/core/)

    const server = await vite.createServer(
      createViteBaseConfig(dir, entry, {
        target: 'react',
        localesDir: './locales',
        dts: { outDir: './generated' },
      }),
    )
    try {
      await server.listen(0)
      const res = await server.transformRequest('\0virtual:kanjou/__internal/locale/en')
      assert.ok(res)
      assert.match(res.code, /packages\/react|@kanjou\/react/)
      assert.doesNotMatch(res.code, /@kanjou\/core|packages\/core/)
    } finally {
      await server.close()
    }
  })
})

await it('Should resolve lazy virtual loader containing a compiled "then" message id without hanging', async () => {
  const vite = await getVite()

  await withTempDir(async (dir) => {
    await linkWorkspacePackages(dir, ['core', 'react', 'plugin'])
    const localesDir = path.join(dir, 'locales')
    const entry = path.join(dir, 'src', 'entry.js')
    await fs.mkdir(localesDir, { recursive: true })
    await fs.mkdir(path.dirname(entry), { recursive: true })
    await fs.writeFile(
      path.join(localesDir, 'en.ts'),
      'export default { then: "Then {$step}" }',
      'utf-8',
    )
    await fs.writeFile(
      entry,
      `import locales from 'virtual:kanjou/locales'\nexport { locales }\n`,
      'utf-8',
    )

    const server = await vite.createServer(
      createViteBaseConfig(dir, entry, {
        target: 'react',
        localesDir: './locales',
        dts: false,
      }),
    )
    try {
      await server.listen(0)
      const mod = (await server.ssrLoadModule('/src/entry.js')) as {
        locales: Record<
          string,
          () => Promise<{ default: Record<string, (v: { step: number }, r: unknown) => string> }>
        >
      }
      const loaded = await mod.locales['en']()
      assert.equal(typeof loaded.default.then, 'function')
      const { createTranslateCache } = await import('@kanjou/react')
      const output = loaded.default.then(
        { step: 1 },
        { locale: 'en', cache: createTranslateCache() },
      )
      assert.equal(output, 'Then 1')
    } finally {
      await server.close()
    }
  })
})
