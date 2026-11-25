// Shared fixtures for the generator chunk scripts.
import fs from 'node:fs'
import path from 'node:path'
import { Generator, getConfig } from '../../../packages/generator/dist/index.mjs'
import { repo, tmpdir } from './lib.mjs'

export const CORE = repo('packages', 'core')
export const GENERATOR = repo('packages', 'generator')

export function project(files, { config, packageJson } = {}) {
  const root = tmpdir('gen')
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, contents)
  }
  if (config) fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify(config))
  if (packageJson) fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(packageJson))
  fs.mkdirSync(path.join(root, 'node_modules', '@kanjou'), { recursive: true })
  fs.symlinkSync(CORE, path.join(root, 'node_modules', '@kanjou', 'core'), 'dir')
  fs.symlinkSync(GENERATOR, path.join(root, 'node_modules', '@kanjou', 'generator'), 'dir')
  return root
}

export function generator(root, inline = {}) {
  return new Generator(getConfig(inline, root))
}

export function readGenerated(root, name) {
  return fs.readFileSync(path.join(root, 'generated', name), 'utf8')
}

export function listGenerated(root, dir = 'generated') {
  const out = []
  const walk = (d, prefix = '') => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(path.join(d, entry.name), rel)
      else out.push(rel)
    }
  }
  if (fs.existsSync(path.join(root, dir))) walk(path.join(root, dir))
  return out.sort()
}

export function localeFiles(...names) {
  return Object.fromEntries(
    names.map((name) => [
      `locales/${name}.ts`,
      `export default { hello: 'Hello ${name}', vars: 'Hello {|5| :number}' }\n`,
    ]),
  )
}
