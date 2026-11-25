// Shared helpers for the plugin chunk scripts (hooks driven directly, no Vite).
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { kanjouPluginFactory } from '../../../packages/plugin/dist/index.mjs'
import { KanjouPluginError } from '../../../packages/plugin/dist/index.mjs'
import { tmpdir } from './lib.mjs'

export { KanjouPluginError }

export function makeProject(files, config = {}) {
  const root = tmpdir('plugin')
  fs.mkdirSync(root, { recursive: true })
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, contents)
  }
  fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ dts: false, ...config }))
  return root
}

export function pluginAt(root, options) {
  const previous = process.cwd()
  process.chdir(root)
  try {
    return kanjouPluginFactory(options)
  } finally {
    process.chdir(previous)
  }
}

export function configResolved(plugin, root) {
  plugin.vite.configResolved({ root })
}

export function configureServer(plugin, server) {
  plugin.vite.configureServer(server)
}

export function makeContext(overrides = {}) {
  const watched = []
  return {
    watched,
    addWatchFile(file) {
      watched.push(file)
    },
    error(message) {
      throw new Error(message)
    },
    warn() {},
    emitFile() {},
    ...overrides,
  }
}

export async function load(plugin, id, ctx = makeContext()) {
  return plugin.load.call(ctx, id)
}

export async function buildStart(plugin, ctx = makeContext()) {
  return plugin.buildStart.call(ctx)
}

export async function watchChange(plugin, id, change) {
  return plugin.watchChange.call(makeContext(), id, change)
}

export function modulesFor(ids) {
  const modules = ids.map((id) => ({ id }))
  const invalidated = []
  const graph = {
    getModuleById(id) {
      return modules.find((m) => m.id === id)
    },
    invalidateModule(mod) {
      invalidated.push(mod.id)
    },
  }
  return { modules, invalidated, environment: { moduleGraph: graph } }
}

export async function hotUpdate(plugin, file, modules = [], env = modulesFor([]).environment) {
  return plugin.vite.hotUpdate.call({ environment: env }, { file, modules })
}
