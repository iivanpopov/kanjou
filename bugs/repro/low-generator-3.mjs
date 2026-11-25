// low/generator (chunk 3)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ConfigSchema } from '../../packages/generator/dist/index.mjs'
import { assert, assertEqual, cleanupOnExit, repo, run, tmpdir } from './lib.mjs'

cleanupOnExit()
const TSC = repo('node_modules', '.bin', 'tsc')

function makeProject(label, files, { lib = 'ES2022', skipLibCheck = false } = {}) {
  const dir = tmpdir(label)
  fs.mkdirSync(path.join(dir, 'node_modules', '@kanjou'), { recursive: true })
  fs.symlinkSync(repo('packages', 'generator'), path.join(dir, 'node_modules', '@kanjou', 'generator'), 'dir')
  fs.symlinkSync(repo('packages', 'generator', 'node_modules', 'zod'), path.join(dir, 'node_modules', 'zod'), 'dir')
  fs.writeFileSync(
    path.join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        skipLibCheck,
        module: 'esnext',
        moduleResolution: 'bundler',
        target: 'es2022',
        lib: [lib, 'DOM'],
        types: [],
      },
      include: ['*.ts'],
    }),
  )
  for (const [name, contents] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), contents)
  return dir
}

function runTsc(dir) {
  try {
    execFileSync(TSC, ['-p', dir], { encoding: 'utf8', stdio: 'pipe' })
    return ''
  } catch (err) {
    return `${err.stdout ?? ''}${err.stderr ?? ''}`
  }
}

function ensureProject(project, label, files, options) {
  if (fs.existsSync(project)) return project
  return makeProject(label, files, options)
}

const OPTIONS_FILES = {
  'consumer.ts': `
import { KanjouError } from '@kanjou/generator'
export class MyError extends KanjouError {}
void MyError
`,
}
const SCHEMA_FILES = {
  'consumer.ts': `
import { ConfigSchema } from '@kanjou/generator'
export const extended = ConfigSchema.extend({ extra: true })
void extended
`,
}
let optionsProject = makeProject('gen-32', OPTIONS_FILES, { lib: 'ES2020' })
let schemaProject = makeProject('gen-33', SCHEMA_FILES)

function checkErrorOptionsLib() {
  optionsProject = ensureProject(optionsProject, 'gen-32', OPTIONS_FILES, { lib: 'ES2020' })
  const output = runTsc(optionsProject)
  assert(/error TS2304: Cannot find name 'ErrorOptions'/.test(output), `expected TS2304 ErrorOptions, got:\n${output}`)
  assert(/index\.d\.mts/.test(output), `the error does not point at the published declarations:\n${output}`)
}

await run([
  { id: 'BUG-generator-32', title: 'ErrorOptions breaks consumers below ES2022 lib', check: checkErrorOptionsLib },
])
