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

function checkPrimitiveMessageRich() {
  const messages = { number: 123, zero: 0, disabled: false, enabled: true }
  function Child() {
    const t = useTranslate()
    return createElement(
      'div',
      null,
      Object.keys(messages).map((id) => createElement('i', { key: id }, t.rich(id))),
    )
  }
  const { html, error } = render(createElement(TranslateProvider, { locale: 'en', messages }, createElement(Child)))
  assert(!error, `render failed: ${error && error.message}`)
  assertEqual(html, '<div><i></i><i></i><i></i><i></i></div>', 'primitive messages unexpectedly produced rich content')

  const t = core.createTranslate({ locale: 'en', messages, cache: core.createTranslateCache() })
  for (const id of Object.keys(messages)) assertEqual(t(id), id, `core output for ${id}`)
}

function checkRichDropsDirection() {
  const parts = [{ type: 'dirpart', value: 'שלום', dir: 'rtl' }]
  const node = formatRich(parts)
  const { html } = render(createElement('div', null, node))
  assertEqual(html, '<div>שלום</div>', 'unexpected rich output')
  assert(!/dir=|bdi/.test(html), `direction metadata reached the DOM: ${html}`)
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

await run([
  { id: 'BUG-react-14', title: 'primitive messages render as ids but rich output is empty', check: checkPrimitiveMessageRich },
  { id: 'BUG-react-17', title: 't.rich() drops part dir/locale metadata', check: checkRichDropsDirection },
])
