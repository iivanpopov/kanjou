// low/react (chunk 2)
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import * as core from '../../../packages/core/dist/index.mjs'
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

function checkDefineTranslateNullBundle() {
  const getTranslate = defineTranslate({ resources: { en: null } })
  const t = getTranslate('en')
  assertEqual(typeof t, 'function', 'getTranslate did not return a translator')
  const err = catchError(() => t('hi'), "t('hi')")
  assert(err instanceof TypeError, `expected TypeError, got ${err.constructor.name}`)
  assertEqual(err instanceof core.KanjouError, false, 'the null-bundle error is a KanjouError')
  assert(/Cannot convert undefined or null to object/.test(err.message), `unexpected error: ${err.message}`)
}

function checkNfdComponentKey() {
  const parts = [
    { type: 'markup', kind: 'open', name: 'caf\u00e9' },
    { type: 'text', value: 'hello' },
    { type: 'markup', kind: 'close', name: 'caf\u00e9' },
  ]
  const nfd = 'cafe\u0301'
  const node = formatRich(parts, [{ [nfd]: 'mark' }])
  const { html } = render(createElement('div', null, node))
  assert(!html.includes('<mark>'), `the NFD component key unexpectedly matched: ${html}`)
  assertEqual(html, '<div>hello</div>', 'unexpected fallback output')
  assertEqual(Object.hasOwn({ [nfd]: 'mark' }, 'caf\u00e9'), false, 'the keys are not distinct')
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

function checkProviderMessagesRequired() {
  const output = runTsc(providerMessagesProject)
  assert(/TS2741/.test(output), `expected TS2741 for the missing messages prop, got:\n${output}`)
  assert(/Property 'messages' is missing/.test(output), `unexpected tsc output:\n${output}`)
}

await run([
  { id: 'BUG-react-13', title: 'defineTranslate accepts null/getter-backed resources', check: checkDefineTranslateNullBundle },
  { id: 'BUG-react-16', title: 'findComponent compares markup names byte-for-byte', check: checkNfdComponentKey },
  { id: 'BUG-react-19', title: 'TranslateProviderProps.messages is required', check: checkProviderMessagesRequired },
])
