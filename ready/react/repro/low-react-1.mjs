// low/react (chunk 1)
import fs from 'node:fs'
import path from 'node:path'
import * as core from '../../../packages/core/dist/index.mjs'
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

function checkNestedLocaleMerge() {
  const messages = {
    en: { title: 'Title EN', onlyEn: 'Only EN' },
    de: { title: 'Titel DE' },
  }
  function Child() {
    const t = useTranslate()
    return createElement('span', null, `${t.locale}|${t('title')}|${t('onlyEn')}`)
  }
  const tree = createElement(
    TranslateProvider,
    { locale: 'en', messages: messages.en },
    createElement(TranslateProvider, { locale: 'de', messages: messages.de }, createElement(Child)),
  )
  const { html, error } = render(tree)
  assert(!error, `render failed: ${error && error.message}`)
  assertEqual(html, '<span>de|Titel DE|Only EN</span>', 'the parent catalog did not leak into the de provider')
}

function checkSharedDefaultCacheTimezone() {
  const messages = compiled({ time: '{$d :time}' })
  const ts = Date.UTC(2026, 0, 15, 14, 30)
  const options = { hour: 'numeric', minute: 'numeric' }
  const previous = process.env.TZ
  function Child() {
    const t = useTranslate()
    return createElement('span', null, t('time', { d: ts }))
  }
  try {
    process.env.TZ = 'UTC'
    const first = render(createElement(TranslateProvider, { locale: 'en', messages }, createElement(Child)))
    assert(!first.error, `first render failed: ${first.error && first.error.message}`)
    process.env.TZ = 'America/New_York'
    const expected = new Intl.DateTimeFormat('en', options).format(ts)
    const second = render(createElement(TranslateProvider, { locale: 'en', messages }, createElement(Child)))
    assert(!second.error, `second render failed: ${second.error && second.error.message}`)
    assertEqual(second.html, first.html, 'the shared cache followed the time-zone change')
    assert(first.html !== `<span>${expected}</span>`, 'the shared cache unexpectedly produced the new time')

    const ownCache = render(
      createElement(
        TranslateProvider,
        { locale: 'en', messages, cache: core.createTranslateCache() },
        createElement(Child),
      ),
    )
    assertEqual(ownCache.html, `<span>${expected}</span>`, 'an explicit cache did not pick up the new time zone')
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

function checkTranslateContextIsInvisible() {
  const injected = core.createTranslate({
    locale: 'en',
    messages: { hello: 'Hello' },
    cache: core.createTranslateCache(),
  })
  function Child() {
    const t = useTranslate()
    return createElement('span', null, t('hello'))
  }
  const withoutLocale = render(
    createElement(TranslateContext, { value: injected }, createElement(TranslateProvider, null, createElement(Child))),
  )
  assert(withoutLocale.error, 'a nested provider without a locale unexpectedly rendered')
  assertEqual(withoutLocale.error instanceof KanjouReactError, true, 'expected KanjouReactError')
  assert(/requires a `locale` prop/.test(withoutLocale.error.message), `unexpected error: ${withoutLocale.error.message}`)

  function LocaleChild() {
    const t = useTranslate()
    return createElement('span', null, `${t.locale}:${t('hello')}`)
  }
  const withLocale = render(
    createElement(
      TranslateContext,
      { value: injected },
      createElement(
        TranslateProvider,
        { locale: 'de', messages: { hi: 'Hallo' } },
        createElement(LocaleChild),
      ),
    ),
  )
  assert(!withLocale.error, `render failed: ${withLocale.error && withLocale.error.message}`)
  assertEqual(withLocale.html, '<span>de:hello</span>', 'the injected catalog was unexpectedly inherited')
}

await run([
  { id: 'BUG-react-7', title: 'a nested provider merges the parent-locale catalog', check: checkNestedLocaleMerge },
  { id: 'BUG-react-10', title: "the default formatter cache is a process-wide TZ-pinned singleton", check: checkSharedDefaultCacheTimezone },
  { id: 'BUG-react-11', title: 'TranslateContext is invisible to provider nesting', check: checkTranslateContextIsInvisible },
])
