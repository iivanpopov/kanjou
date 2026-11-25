// low/react (chunk 2)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import * as core from '../../packages/core/dist/index.mjs'
import { assert, assertEqual, catchError, cleanupOnExit, repo, run, tmpdir } from './lib.mjs'
import {
  KanjouReactError,
  TranslateProvider,
  createElement,
  defineTranslate,
  formatRich,
  render,
  useTranslate,
} from './react-common.mjs'

cleanupOnExit()
const TSC = repo('node_modules', '.bin', 'tsc')

function checkLocaleCaseSensitivity() {
  const getTranslate = defineTranslate({
    resources: { en: { hi: 'Hello' }, uk: { hi: 'Привіт' } },
  })
  assertEqual(getTranslate('en')('hi'), 'Hello', 'the exact locale did not work')
  assertEqual(new Intl.NumberFormat('EN').format(1234.5), '1,234.5', 'Intl rejected the upper-case tag')
  const err = catchError(() => getTranslate('EN'), "getTranslate('EN')")
  assertEqual(err instanceof KanjouReactError, true, 'expected KanjouReactError')
  assert(/No resources defined for locale "EN"/.test(err.message), `unexpected error: ${err.message}`)
  assert(/Available locales: en, uk/.test(err.message), `unexpected locale hint: ${err.message}`)
}

function makeProject(files) {
  const dir = tmpdir('react-ts')
  fs.mkdirSync(path.join(dir, 'node_modules', '@kanjou'), { recursive: true })
  fs.symlinkSync(repo('packages', 'react'), path.join(dir, 'node_modules', '@kanjou', 'react'), 'dir')
  fs.symlinkSync(repo('packages', 'core'), path.join(dir, 'node_modules', '@kanjou', 'core'), 'dir')
  fs.symlinkSync(repo('packages', 'react', 'node_modules', 'react'), path.join(dir, 'node_modules', 'react'), 'dir')
  fs.symlinkSync(repo('packages', 'react', 'node_modules', 'react-dom'), path.join(dir, 'node_modules', 'react-dom'), 'dir')
  fs.symlinkSync(repo('packages', 'react', 'node_modules', '@types'), path.join(dir, 'node_modules', '@types'), 'dir')
  fs.writeFileSync(
    path.join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        module: 'esnext',
        moduleResolution: 'bundler',
        target: 'es2022',
        lib: ['ES2022', 'DOM'],
        jsx: 'react-jsx',
        types: ['react'],
      },
      include: ['*.ts', '*.tsx'],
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

const register = `
declare module '@kanjou/core' {
  interface Register {
    locale: 'en'
    messages: {
      greet: { name: string }
      plain: {}
    }
  }
}
`

const richValuesProject = makeProject({
  'repro.tsx': `
${register}
import { useTranslate } from '@kanjou/react'
export function App() {
  const t = useTranslate()
  // @ts-expect-error values are required for greet
  t.rich('greet')
  // @ts-expect-error values are required for greet
  t('greet')
  return null
}
`,
})

const providerMessagesProject = makeProject({
  'repro.tsx': `
import { TranslateProvider } from '@kanjou/react'
export const a = <TranslateProvider locale="en"><div /></TranslateProvider>
`,
})

const errorValueProject = makeProject({
  'repro.tsx': `
import { KanjouFormatError } from '@kanjou/react'
export const isFormatError = (err: unknown) => err instanceof KanjouFormatError
`,
})

function checkRichValuesOptional() {
  const output = runTsc(richValuesProject)
  assert(/TS2578/.test(output), `expected an unused @ts-expect-error (rich values are optional), got:\n${output}`)
  assert(/t\.rich\('greet'\)|t\('greet'\)/.test(output) || /repro\.tsx/.test(output), `unexpected tsc output:\n${output}`)
}

function checkErrorNotExportedAsValue() {
  const output = runTsc(errorValueProject)
  assert(/TS1362/.test(output), `expected TS1362 for KanjouFormatError, got:\n${output}`)
  assert(/cannot be used as a value because it was exported using 'export type'/.test(output), `unexpected tsc output:\n${output}`)
}

await run([
  { id: 'BUG-react-15', title: 'defineTranslate keys resources by raw locale case', check: checkLocaleCaseSensitivity },
  { id: 'BUG-react-18', title: 't.rich() types values as optional', check: checkRichValuesOptional },
  { id: 'BUG-react-20', title: 'KanjouFormatError is not exported as a value from @kanjou/react', check: checkErrorNotExportedAsValue },
])
