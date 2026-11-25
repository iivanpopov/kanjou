// low/react (chunk 1)
import fs from 'node:fs'
import path from 'node:path'
import * as core from '../../packages/core/dist/index.mjs'
import { assert, assertEqual, cleanupOnExit, run, repo } from './lib.mjs'
import {
  KanjouReactError,
  React,
  TranslateContext,
  TranslateProvider,
  compiled,
  createElement,
  formatRich,
  render,
  useTranslate,
} from './react-common.mjs'

cleanupOnExit()

function checkRichKeys() {
  const node = formatRich([
    { type: 'markup', kind: 'open', name: 'b' },
    { type: 'text', value: 'x' },
    { type: 'markup', kind: 'close', name: 'b' },
  ])
  assert(node && typeof node === 'object', 'formatRich did not return an element')
  assertEqual(node.key, '0', 'the element key is the message part index')
  const sibling = formatRich([
    { type: 'markup', kind: 'open', name: 'b' },
    { type: 'text', value: 'x' },
    { type: 'markup', kind: 'close', name: 'b' },
  ])
  assertEqual(node.key, sibling.key, 'independent calls no longer collide on the same key')
}

function checkTestSuiteNotWired() {
  const pkg = JSON.parse(fs.readFileSync(repo('packages', 'react', 'package.json'), 'utf8'))
  assertEqual(pkg.scripts.test, undefined, 'a test script now exists')
  const test = fs.readFileSync(repo('packages', 'react', 'src', 'react.test.ts'), 'utf8')
  assert(/from '\.\.\/dist\/index\.mjs'|from "\.\.\/dist\/index\.mjs"/.test(test), 'the test no longer imports dist')
  assertEqual(fs.existsSync(repo('packages', 'react', 'dist', 'index.mjs')), true, 'dist/index.mjs is missing')
}

function checkMissingMessagesProp() {
  function Child() {
    const t = useTranslate()
    return createElement('span', null, t('hi'))
  }
  const { error } = render(createElement(TranslateProvider, { locale: 'en' }, createElement(Child)))
  assert(error, 'the provider unexpectedly rendered without messages')
  assertEqual(error instanceof KanjouReactError, false, 'the failure is a KanjouReactError')
  assert(error instanceof TypeError, `expected a TypeError, got ${error.constructor.name}`)
  assert(/Cannot convert undefined or null to object/.test(error.message), `unexpected error: ${error.message}`)
}

let deepParts = null
function deepMessage() {
  if (deepParts) return deepParts
  const depth = 8000
  const source = `${'{#b}'.repeat(depth)}y${'{/b}'.repeat(depth)}`
  const t = core.createTranslate({
    locale: 'en',
    messages: compiled({ m: source }),
    cache: core.createTranslateCache(),
  })
  assertEqual(t('m'), 'y', 'the plain renderer did not return y')
  deepParts = t.parts('m')
  assertEqual(deepParts.length, depth * 2 + 1, 'unexpected parts count')
  return deepParts
}

function checkDeepRichOverflow() {
  const parts = deepMessage()
  let error = null
  try {
    formatRich(parts)
  } catch (err) {
    error = err
  }
  assert(error, '8,000 nested tags rendered without overflowing')
  assert(error instanceof RangeError, `expected RangeError, got ${error.constructor.name}`)
  assert(/Maximum call stack size exceeded/.test(error.message), `unexpected error: ${error.message}`)
}

function checkFalsyPartTruncates() {
  const messages = {
    m: {
      parts: () => [
        { type: 'text', value: 'before ' },
        null,
        { type: 'text', value: 'TAIL' },
        { type: 'text', value: ' after' },
      ],
    },
  }
  const t = core.createTranslate({ locale: 'en', messages, cache: core.createTranslateCache() })
  let coreError = null
  try {
    t('m')
  } catch (err) {
    coreError = err
  }
  assert(coreError instanceof core.KanjouFormatError, 'core t() did not reject the falsy part')

  function Child() {
    const tr = useTranslate()
    return createElement('div', null, tr.rich('m'))
  }
  const { html, error } = render(createElement(TranslateProvider, { locale: 'en', messages }, createElement(Child)))
  assert(!error, `t.rich() unexpectedly threw: ${error && error.message}`)
  assertEqual(html, '<div>before </div>', 'unexpected truncated rich output')
}

function checkNonArrayParts() {
  const messages = { m: { parts: () => undefined } }
  const t = core.createTranslate({ locale: 'en', messages, cache: core.createTranslateCache() })
  const coreError = (() => {
    try {
      t('m')
      return null
    } catch (err) {
      return err
    }
  })()
  assert(coreError instanceof core.KanjouFormatError, 'core t() did not reject the non-array parts')

  function Child() {
    const tr = useTranslate()
    return createElement('div', null, tr.rich('m'))
  }
  const { error } = render(createElement(TranslateProvider, { locale: 'en', messages }, createElement(Child)))
  assert(error, 't.rich() unexpectedly rendered')
  assertEqual(error instanceof TypeError, true, `expected a raw TypeError, got ${error.constructor.name}`)
  assertEqual(error instanceof core.KanjouError, false, 'the rich error is a KanjouError')
}

function checkEmptyLocale() {
  function Child() {
    const t = useTranslate()
    return createElement('span', null, t('hi'))
  }
  const { error } = render(createElement(TranslateProvider, { locale: '', messages: { hi: 'Hi' } }, createElement(Child)))
  assert(error, 'the provider accepted an empty locale')
  assertEqual(error instanceof KanjouReactError, true, 'expected KanjouReactError')
  assert(/requires a `locale` prop/.test(error.message), `unexpected error: ${error.message}`)

  const t = core.createTranslate({ locale: '', messages: { hi: 'Hi' }, cache: core.createTranslateCache() })
  assertEqual(t('hi'), 'Hi', 'core unexpectedly rejected the empty locale for a plain message')
}

await run([
  { id: 'BUG-react-1', title: 't.rich() pre-keys elements with the part index', check: checkRichKeys },
  { id: 'BUG-react-3', title: 'the React test suite is never run', check: checkTestSuiteNotWired },
  { id: 'BUG-react-4', title: 'a missing messages prop fails later with a core TypeError', check: checkMissingMessagesProp },
  { id: 'BUG-react-5', title: 'formatRich recurses per tag and overflows on deep nesting', check: checkDeepRichOverflow },
  { id: 'BUG-react-6', title: 'a falsy part silently truncates rich output', check: checkFalsyPartTruncates },
  { id: 'BUG-react-8', title: 'non-array parts make t.rich() throw a raw TypeError', check: checkNonArrayParts },
  { id: 'BUG-react-12', title: "an empty locale is reported as a missing prop", check: checkEmptyLocale },
])
