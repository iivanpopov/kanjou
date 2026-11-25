// high/generator — BUG-generator-17. Run: node bugs/repro/high-generator.mjs
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { assert, assertEqual, cleanupOnExit, run } from './lib.mjs'
import { generator, project } from './generator-common.mjs'

cleanupOnExit()
let counter = 0

async function checkEsmInCommonJsProject() {
  const root = project(
    { 'locales/en.ts': "export default { hello: 'Hello' }\n" },
    {
      packageJson: { name: 'fixture', private: true, type: 'commonjs' },
      config: { baseLocale: 'en', localesDir: './locales', dts: false, compile: { outDir: './generated' } },
    },
  )
  await generator(root).compile()
  const file = path.join(root, 'generated', 'en.js')
  assert(fs.existsSync(file), 'compile did not write generated/en.js')
  const code = fs.readFileSync(file, 'utf8')
  assert(/^(?:import|export)\s/.test(code), `the generated module is not ESM:\n${code.slice(0, 80)}`)

  let error = null
  try {
    await import(`${pathToFileURL(file).href}?v=${++counter}`)
  } catch (err) {
    error = err
  }
  assert(error, 'the ESM .js module unexpectedly loaded in a commonjs package')
  assert(error instanceof SyntaxError, `expected SyntaxError, got ${error.constructor.name}`)
  assert(
    /Unexpected token 'export'|Cannot use import statement outside a module/.test(error.message),
    `unexpected error: ${error.message}`,
  )
  assertEqual(code.includes('export default'), true, 'the generated file is not an ESM default export')
}

await run([
  {
    id: 'BUG-generator-17',
    title: 'compiled locale modules are ESM in a .js file and cannot load in a commonjs project',
    check: checkEsmInCommonJsProject,
  },
])
