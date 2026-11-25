// medium/generator
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as core from '../../packages/core/dist/index.mjs'
import { compileMessages, readLocaleFiles } from '../../packages/generator/dist/index.mjs'
import { assert, assertEqual, cleanupOnExit, compileBundle, run, tmpdir } from './lib.mjs'
import { generator, listGenerated, project, readGenerated } from './generator-common.mjs'

cleanupOnExit()

const baseConfig = {
  baseLocale: 'en',
  localesDir: './locales',
  dts: { outDir: './generated', module: '@kanjou/core' },
  compile: { outDir: './generated' },
}

let thenableFixture = null
async function setupThenable() {
  if (thenableFixture) return thenableFixture
  const root = project(
    {
      'locales/en.ts': "export default { hello: 'Hello', then: 'Then {$step}' }\n",
      'locales/fr.ts': "export default { hello: 'Bonjour', then: 'Ensuite' }\n",
    },
    { packageJson: { name: 'fixture', private: true, type: 'module' }, config: { ...baseConfig, dts: false } },
  )
  const gen = generator(root)
  await gen.compile()
  const vm = await gen.virtual('locales')
  const code = vm.code
    .replaceAll('"virtual:kanjou/en"', JSON.stringify(path.join(root, 'generated', 'en.js')))
    .replaceAll('"virtual:kanjou/fr"', JSON.stringify(path.join(root, 'generated', 'fr.js')))
  const file = path.join(root, 'locales-map.mjs')
  fs.writeFileSync(file, code)
  const mod = await import(pathToFileURL(file).href)
  thenableFixture = { map: mod.default, root }
  return thenableFixture
}

let freshnessFixture = null
async function setupFreshness() {
  if (freshnessFixture) return freshnessFixture
  const root = project(
    {
      'locales/fr.mjs': 'export default { hi: "Bonjour v1" }\n',
      'data/en.json': JSON.stringify({ hi: 'Hello (json v1)' }),
      'locales/en.ts': 'import data from "../data/en.json"\nexport default { hi: data.hi }\n',
    },
    { packageJson: { name: 'fixture', private: true, type: 'module' }, config: { ...baseConfig, dts: false } },
  )
  freshnessFixture = { root, gen: generator(root), version: 1 }
  await freshnessFixture.gen.compile()
  return freshnessFixture
}

const EMFILE_SCRIPT = `
import fs from 'node:fs'
import path from 'node:path'
import { Generator, getConfig } from ${JSON.stringify(new URL('../../packages/generator/dist/index.mjs', import.meta.url).pathname)}
const root = process.argv[2]
fs.rmSync(root, { recursive: true, force: true })
fs.mkdirSync(path.join(root, 'locales'), { recursive: true })
for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(root, 'locales', \`l\${i}.ts\`), \`export default { hi: 'Hi \${i}' }\\n\`)
fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify({ baseLocale: 'l0', localesDir: './locales', dts: false, compile: { outDir: './generated' } }))
try {
  await new Generator(getConfig({}, root)).compile()
  console.log('OK')
} catch (err) {
  console.log('THREW ' + err.code + ' ' + err.name)
}
`

function checkEmfile() {
  const dir = tmpdir('emfile')
  const script = path.join(dir, 'run.mjs')
  fs.writeFileSync(script, EMFILE_SCRIPT)
  const output = execFileSync('bash', ['-c', `ulimit -n 40; "${process.execPath}" "${script}" "${path.join(dir, 'proj')}"`], {
    encoding: 'utf8',
    stdio: 'pipe',
  })
  assert(/THREW EMFILE/.test(output), `compile did not fail with EMFILE: ${output.trim()}`)
}

await run([
  { id: 'BUG-generator-34', title: 'compile() opens one handle per file and hits EMFILE', check: checkEmfile },
])
