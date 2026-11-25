/// <reference types="node" />

import type {
  KanjouFormatError,
  Message,
  MessageContext,
  MessageFunctions,
  MessageStore,
  MessageValue,
} from '@kanjou/core'
import type { ReactNode } from 'react'
import type { Root } from 'react-dom/client'

// @ts-expect-error jsdom does not ship declaration files
import { JSDOM } from 'jsdom'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, it } from 'node:test'
import { act, createElement } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { renderToStaticMarkup, renderToString } from 'react-dom/server'

import type { Components, ReactTranslate, TranslateProviderProps } from '../dist/index.mjs'

import * as reactEntry from '../dist/index.mjs'
import {
  createMessageStore,
  createTranslateCache,
  KanjouFormatError as ReactKanjouFormatError,
  KanjouReactError,
  rtFn,
  rtParts,
  TranslateProvider,
  useTranslate,
} from '../dist/index.mjs'
import {
  createMessageStore as createServerMessageStore,
  createTranslateCache as createServerTranslateCache,
  defineTranslate,
} from '../dist/server.mjs'

function providerElement(
  props: Omit<TranslateProviderProps, 'children'>,
  children: ReactNode,
): ReactNode {
  // oxlint-disable-next-line react/no-children-prop
  return createElement(TranslateProvider, { ...props, children })
}

function fnMessage(name: string): Message {
  return {
    parts: (_values, runtime) => rtParts(rtFn(runtime, name, undefined)),
  }
}

function withTimeZone(tz: string, run: () => void): void {
  const prevTz = process.env.TZ
  process.env.TZ = tz
  try {
    run()
  } finally {
    if (prevTz === undefined) delete process.env.TZ
    else process.env.TZ = prevTz
  }
}

function withDom(run: (container: HTMLElement) => void): void {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>')
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const prevAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT')

  Object.defineProperty(globalThis, 'window', {
    value: dom.window,
    configurable: true,
    writable: true,
  })
  Object.defineProperty(globalThis, 'document', {
    value: dom.window.document,
    configurable: true,
    writable: true,
  })
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
    value: true,
    configurable: true,
    writable: true,
  })

  try {
    const container = dom.window.document.getElementById('root')
    assert.ok(container)
    run(container)
  } finally {
    if (prevAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', prevAct)
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')

    if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument)
    else Reflect.deleteProperty(globalThis, 'document')

    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else Reflect.deleteProperty(globalThis, 'window')

    dom.window.close()
  }
}

await describe('Package boundary and ESM contracts', async () => {
  await it('Should keep dist/index.mjs and dist/server.mjs neutral, start dist/react.mjs with use client, and expose all runtime exports', async () => {
    const distDir = path.resolve(import.meta.dirname, '../dist')
    const pkgPath = path.resolve(import.meta.dirname, '../package.json')
    const [indexCode, serverCode, reactCode, pkgRaw] = await Promise.all([
      fs.readFile(path.join(distDir, 'index.mjs'), 'utf-8'),
      fs.readFile(path.join(distDir, 'server.mjs'), 'utf-8'),
      fs.readFile(path.join(distDir, 'react.mjs'), 'utf-8'),
      fs.readFile(pkgPath, 'utf-8'),
    ])

    assert.equal(indexCode.includes('use client'), false)
    assert.equal(serverCode.includes('use client'), false)
    assert.equal(serverCode.includes('./react.mjs'), false)
    assert.equal(serverCode.includes('useSyncExternalStore'), false)
    assert.equal(serverCode.includes('createContext'), false)
    assert.equal(reactCode.startsWith('"use client";'), true)
    assert.equal('TranslateContext' in reactEntry, false)
    assert.equal(typeof createMessageStore, 'function')
    assert.equal(typeof createServerMessageStore, 'function')
    assert.equal(typeof createServerTranslateCache, 'function')
    assert.equal(typeof defineTranslate, 'function')

    const expectedRuntimeExports = [
      'rtCurrencyOpts',
      'rtDate',
      'rtDateOpts',
      'rtFn',
      'rtInteger',
      'rtNumber',
      'rtNumberForSelection',
      'rtOffset',
      'rtParts',
      'rtPlural',
      'rtSelect',
      'rtSelectPlural',
      'rtStr',
      'rtVal',
      'createMessageStore',
      'createTranslate',
      'createTranslateCache',
      'formatMessage',
      'formatMessageParts',
      'getIntlFormatter',
      'getLocaleDirection',
      'getSharedTranslateCache',
      'isCompiledIntlOptions',
      'isolateBidi',
      'resolveMessage',
      'KanjouError',
      'KanjouFormatError',
      'KanjouReactError',
      'TranslateProvider',
      'useTranslate',
    ] as const
    for (const exportName of expectedRuntimeExports) {
      assert.equal(
        typeof Reflect.get(reactEntry, exportName),
        'function',
        `Expected ${exportName} export`,
      )
    }

    const pkg = JSON.parse(pkgRaw) as {
      type?: string
      main?: string
      types?: string
      engines?: { node?: string }
      exports?: Record<string, { default?: { types?: string; import?: string }; require?: string }>
    }
    assert.equal(pkg.type, 'module')
    assert.equal(pkg.main, undefined)
    assert.equal(pkg.types, undefined)
    assert.equal(pkg.engines?.node, '>=24')
    assert.deepEqual(Object.keys(pkg.exports ?? {}), ['.', './server'])
    assert.equal(pkg.exports?.['.']?.default?.import, './dist/index.mjs')
    assert.equal(pkg.exports?.['./server']?.default?.import, './dist/server.mjs')
    assert.equal(pkg.exports?.['.']?.require, undefined)
  })
})

await describe('TranslateProvider and useTranslate', async () => {
  await it('Should throw KanjouReactError when useTranslate() is called outside TranslateProvider', () => {
    function Outside() {
      const t = useTranslate()
      return createElement('span', null, t('hello'))
    }

    assert.throws(() => renderToStaticMarkup(createElement(Outside)), KanjouReactError)
  })

  await it('Should throw KanjouReactError when root TranslateProvider omits locale or store', () => {
    const store = createMessageStore()
    store.set('en', { hello: 'Hello' })

    assert.throws(
      () => renderToStaticMarkup(providerElement({ store }, createElement('span', null, 'child'))),
      KanjouReactError,
    )
    assert.throws(
      () =>
        renderToStaticMarkup(
          providerElement({ locale: 'en' }, createElement('span', null, 'child')),
        ),
      KanjouReactError,
    )
  })

  await it('Should omit options and messages from TranslateProviderProps at compile time', () => {
    const store = createMessageStore()
    type AssertNoOptions = 'options' extends keyof TranslateProviderProps ? false : true
    type AssertNoMessages = 'messages' extends keyof TranslateProviderProps ? false : true
    const assertNoOptions: AssertNoOptions = true
    const assertNoMessages: AssertNoMessages = true

    const _badMessages: TranslateProviderProps = {
      locale: 'en',
      store,
      // @ts-expect-error BUG-react-19: messages prop is removed from TranslateProviderProps
      messages: {},
      children: null,
    }
    // @ts-expect-error BUG-react-11: options prop is removed from TranslateProviderProps
    const _badOptions: TranslateProviderProps = { locale: 'en', store, options: {}, children: null }
    void _badMessages
    void _badOptions

    assert.equal(assertNoOptions, true)
    assert.equal(assertNoMessages, true)
  })

  await it('Should inherit store, locale, cache, and options when nested provider omits them and isolate nested locale without merging catalogs', () => {
    const store = createMessageStore()
    store.set('uk', {
      onlyUk: 'Тільки UK',
      shared: 'UK shared',
      keptFn: fnMessage('keep'),
      overriddenFn: fnMessage('shout'),
      richMsg: {
        parts: () => [
          { type: 'markup', kind: 'open', name: 'b' },
          { type: 'text', value: 'B' },
          { type: 'markup', kind: 'close', name: 'b' },
          { type: 'text', value: ' ' },
          { type: 'markup', kind: 'open', name: 'em' },
          { type: 'text', value: 'E' },
          { type: 'markup', kind: 'close', name: 'em' },
        ],
      },
    })
    store.set('en', {
      shared: 'EN shared',
      overriddenFn: fnMessage('shout'),
    })

    let seenParentLocale = ''
    let seenChildLocale = ''

    const parentFunctions: MessageFunctions = {
      shout: ({ locale }) => {
        seenParentLocale = locale
        return {
          type: 'shout',
          value: `parent:${locale}`,
          toParts: () => [{ type: 'shout', value: `parent:${locale}` }],
        }
      },
      keep: () => 'kept',
    }

    const childFunctions: MessageFunctions = {
      shout: ({ locale }) => {
        seenChildLocale = locale
        return {
          type: 'shout',
          value: `child:${locale}`,
          toParts: () => [{ type: 'shout', value: `child:${locale}` }],
        }
      },
    }

    function InheritedConsumer() {
      const t = useTranslate()
      assert.equal(t.locale, 'uk')
      assert.equal(t('onlyUk'), 'Тільки UK')
      assert.equal(t('keptFn'), 'kept')
      return createElement('section', null, t.rich('richMsg'))
    }

    function LocaleOverrideConsumer() {
      const t: ReactTranslate = useTranslate()
      assert.equal(t.locale, 'en')
      assert.equal(t('onlyUk'), 'onlyUk')
      assert.equal(t('shared'), 'EN shared')
      assert.equal(t('overriddenFn'), 'child:en')
      return createElement('div', null, createElement('span', null, t.rich('overriddenFn')))
    }

    function UnloadedLocaleConsumer() {
      const t = useTranslate()
      assert.equal(t.locale, 'de')
      assert.equal(t('onlyUk'), 'onlyUk')
      return createElement('p', null, t('missing'))
    }

    const html = renderToStaticMarkup(
      providerElement(
        {
          locale: 'uk',
          store,
          functions: parentFunctions,
          components: { b: 'b', em: 'em' },
        },
        createElement(
          'main',
          null,
          providerElement({ components: { b: 'strong' } }, createElement(InheritedConsumer)),
          providerElement(
            {
              locale: 'en',
              functions: childFunctions,
              components: { em: 'i' },
            },
            createElement(LocaleOverrideConsumer),
          ),
          providerElement({ locale: 'de' }, createElement(UnloadedLocaleConsumer)),
        ),
      ),
    )

    assert.equal(seenParentLocale, '')
    assert.equal(seenChildLocale, 'en')
    assert.equal(
      html,
      '<main><section><strong>B</strong> <em>E</em></section><div><span>child:en</span></div><p>missing</p></main>',
    )
  })

  await it('Should inherit default TranslateCache in nested providers and allow explicit cache override', () => {
    const store = createMessageStore()
    store.set('en', { hello: 'Hello' })
    const sampleDate = new Date('2026-06-15T12:00:00.000Z')
    const dateOpts = {
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    } as const

    function DateConsumer(props: { testId: string }) {
      const t = useTranslate()
      return createElement('span', { 'data-id': props.testId }, t.date(sampleDate, dateOpts))
    }

    const rootSharedCache = createTranslateCache()
    let sharedUtc = ''
    let inheritedAfterTz = ''
    let overrideAfterTz = ''

    withTimeZone('UTC', () => {
      sharedUtc = renderToStaticMarkup(
        providerElement(
          { locale: 'en', store, cache: rootSharedCache },
          createElement(DateConsumer, { testId: 'shared' }),
        ),
      )

      withTimeZone('America/New_York', () => {
        const explicitChildCache = createTranslateCache()
        inheritedAfterTz = renderToStaticMarkup(
          providerElement(
            { locale: 'en', store, cache: rootSharedCache },
            providerElement({}, createElement(DateConsumer, { testId: 'shared' })),
          ),
        )
        overrideAfterTz = renderToStaticMarkup(
          providerElement(
            { locale: 'en', store, cache: rootSharedCache },
            providerElement(
              { cache: explicitChildCache },
              createElement(DateConsumer, { testId: 'shared' }),
            ),
          ),
        )
      })
    })

    assert.equal(inheritedAfterTz, sharedUtc)
    assert.notEqual(overrideAfterTz, sharedUtc)
  })

  await it('Should keep default root TranslateCache isolated across two mounted roots and shared by nested providers across re-renders', () => {
    const store = createMessageStore()
    store.set('en', { label: 'Initial' })
    const sampleDate = new Date('2026-06-15T12:00:00.000Z')
    const dateOpts = {
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    } as const

    function DateConsumer(props: { testId: string }) {
      const t = useTranslate()
      return createElement(
        'span',
        { id: props.testId },
        `${t('label')}|${t.date(sampleDate, dateOpts)}`,
      )
    }

    withDom((container) => {
      const rootAEl = container.ownerDocument.createElement('div')
      const rootBEl = container.ownerDocument.createElement('div')
      container.append(rootAEl, rootBEl)
      const rootA: Root = createRoot(rootAEl)
      const rootB: Root = createRoot(rootBEl)

      let timeAInitial = ''
      let timeAAfterTz = ''
      let timeANestedAfterTz = ''
      let timeBInNy = ''

      try {
        withTimeZone('UTC', () => {
          act(() => {
            rootA.render(
              providerElement(
                { locale: 'en', store },
                providerElement({}, createElement(DateConsumer, { testId: 'a' })),
              ),
            )
          })
          timeAInitial = rootAEl.textContent.split('|')[1] ?? ''

          withTimeZone('America/New_York', () => {
            act(() => {
              store.set('en', { label: 'Updated' })
              rootB.render(
                providerElement(
                  { locale: 'en', store },
                  createElement(DateConsumer, { testId: 'b' }),
                ),
              )
            })
            timeAAfterTz = rootAEl.textContent.split('|')[1] ?? ''
            timeBInNy = rootBEl.textContent.split('|')[1] ?? ''

            act(() => {
              rootA.render(
                providerElement(
                  { locale: 'en', store },
                  providerElement(
                    { components: { strong: 'strong' } },
                    createElement(DateConsumer, { testId: 'a-nested' }),
                  ),
                ),
              )
            })
            timeANestedAfterTz = rootAEl.textContent.split('|')[1] ?? ''
          })
        })

        assert.equal(rootAEl.textContent.startsWith('Updated|'), true)
        assert.equal(timeAAfterTz, timeAInitial)
        assert.equal(timeANestedAfterTz, timeAInitial)
        assert.notEqual(timeBInNy, timeAInitial)
      } finally {
        act(() => {
          rootA.unmount()
          rootB.unmount()
        })
      }
    })
  })

  await it('Should live-rerender mounted DOM on store.set(), isolate per-locale subscriptions, ignore no-op sets, and persist across unmount/remount', () => {
    const store = createMessageStore()
    store.set('en', {
      title: 'Initial EN',
      richTitle: {
        parts: () => [
          { type: 'markup', kind: 'open', name: 'strong' },
          { type: 'text', value: 'Rich EN' },
          { type: 'markup', kind: 'close', name: 'strong' },
        ],
      },
    })
    store.set('de', { title: 'Initial DE' })

    let enRenders = 0
    let deRenders = 0

    function EnConsumer() {
      enRenders++
      const t = useTranslate()
      return createElement('div', { id: 'en' }, t('title'), ' ', t.rich('richTitle'))
    }

    function DeConsumer() {
      deRenders++
      const t = useTranslate()
      return createElement('div', { id: 'de' }, t('title'))
    }

    withDom((container) => {
      let root = createRoot(container)
      try {
        act(() => {
          root.render(
            providerElement(
              { locale: 'en', store, components: { strong: 'strong' } },
              createElement(
                'section',
                null,
                createElement(EnConsumer),
                providerElement({ locale: 'de' }, createElement(DeConsumer)),
              ),
            ),
          )
        })

        assert.equal(enRenders, 1)
        assert.equal(deRenders, 1)
        assert.equal(
          container.innerHTML,
          '<section><div id="en">Initial EN <strong>Rich EN</strong></div><div id="de">Initial DE</div></section>',
        )

        act(() => {
          store.set('de', { title: 'Live DE' })
        })
        assert.equal(enRenders, 1)
        assert.equal(deRenders, 2)
        assert.equal(container.querySelector('#de')?.textContent, 'Live DE')

        act(() => {
          store.set('en', { title: 'Initial EN' })
        })
        assert.equal(enRenders, 1)

        act(() => {
          store.set('en', {
            title: 'Live EN',
            richTitle: {
              parts: () => [
                { type: 'markup', kind: 'open', name: 'strong' },
                { type: 'text', value: 'Updated Rich' },
                { type: 'markup', kind: 'close', name: 'strong' },
              ],
            },
          })
        })
        assert.equal(enRenders, 2)
        assert.equal(
          container.querySelector('#en')?.innerHTML,
          'Live EN <strong>Updated Rich</strong>',
        )

        act(() => {
          root.unmount()
        })

        store.set('en', { title: 'After Unmount' })
        assert.equal(enRenders, 2)

        root = createRoot(container)
        act(() => {
          root.render(
            providerElement(
              { locale: 'en', store, components: { strong: 'strong' } },
              createElement(EnConsumer),
            ),
          )
        })
        assert.equal(
          container.querySelector('#en')?.innerHTML,
          'After Unmount <strong>Updated Rich</strong>',
        )
      } finally {
        act(() => {
          root.unmount()
        })
      }
    })
  })

  await it('Should not clone or enumerate unrelated catalog keys across deeply nested TranslateProviders', () => {
    const baseStore = createMessageStore()
    const catalog: Record<string, Message> = { used: 'Used Value' }
    for (let i = 0; i < 50; i++) {
      catalog[`unused${i}`] = `Unused ${i}`
    }
    baseStore.set('en', catalog)

    let ownKeysCalls = 0
    const accessedKeys: string[] = []
    const proxyStore: MessageStore = {
      get: (locale) =>
        new Proxy(baseStore.get(locale), {
          ownKeys(target) {
            ownKeysCalls++
            return Reflect.ownKeys(target)
          },
          get(target, prop, receiver) {
            if (typeof prop === 'string') accessedKeys.push(prop)
            return Reflect.get(target, prop, receiver)
          },
        }),
      set: (locale, messages, options) => baseStore.set(locale, messages, options),
      hasNamespace: (locale, namespace) => baseStore.hasNamespace(locale, namespace),
      subscribe: (locale, listener) => baseStore.subscribe(locale, listener),
      getSnapshot: (locale) => baseStore.getSnapshot(locale),
    }

    function LeafConsumer() {
      const t = useTranslate()
      return createElement('span', null, t('used'))
    }

    let tree: ReactNode = createElement(LeafConsumer)
    for (let depth = 0; depth < 10; depth++) {
      tree = providerElement({ components: { b: 'b' } }, tree)
    }

    const html = renderToStaticMarkup(providerElement({ locale: 'en', store: proxyStore }, tree))

    assert.equal(html, '<span>Used Value</span>')
    assert.equal(ownKeysCalls, 0)
    assert.deepEqual(accessedKeys, ['used'])
  })

  await it('Should hydrate SSR HTML cleanly with prepared store and update live afterwards', () => {
    const makeStore = (): MessageStore => {
      const s = createMessageStore()
      s.set('en', {
        greeting: {
          parts: () => [
            { type: 'text', value: 'Welcome ' },
            { type: 'markup', kind: 'open', name: 'strong' },
            { type: 'text', value: 'Ada' },
            { type: 'markup', kind: 'close', name: 'strong' },
          ],
        },
      })
      return s
    }

    const serverStore = makeStore()
    const clientStore = makeStore()

    function App() {
      const t = useTranslate()
      return createElement('main', null, createElement('h1', null, t.rich('greeting')))
    }

    const ssrHtml = renderToString(
      providerElement(
        { locale: 'en', store: serverStore, components: { strong: 'strong' } },
        createElement(App),
      ),
    )

    withDom((container) => {
      container.innerHTML = ssrHtml
      const recoverableErrors: unknown[] = []
      let root: Root | undefined

      try {
        act(() => {
          root = hydrateRoot(
            container,
            providerElement(
              { locale: 'en', store: clientStore, components: { strong: 'strong' } },
              createElement(App),
            ),
            {
              onRecoverableError: (err) => {
                recoverableErrors.push(err)
              },
            },
          )
        })

        assert.equal(recoverableErrors.length, 0)
        assert.equal(container.innerHTML, ssrHtml)

        act(() => {
          clientStore.set('en', { greeting: 'Live Updated' })
        })
        assert.equal(container.querySelector('h1')?.textContent, 'Live Updated')
      } finally {
        act(() => {
          root?.unmount()
        })
      }
    })
  })

  await it('Should call t.parts() once per t.rich() call and make t.locale non-writable on useTranslate()', () => {
    let partsCalls = 0
    let renderCalls = 0
    const store = createMessageStore()
    store.set('en', {
      singleParts: {
        parts: () => {
          partsCalls++
          return [{ type: 'text', value: 'Once' }]
        },
      },
      singleRender: {
        render: (_v, _r, asParts) => {
          renderCalls++
          return asParts ? [{ type: 'text', value: 'RenderedOnce' }] : 'RenderedOnce'
        },
      },
    })

    let capturedTranslate: ReactTranslate | undefined
    const onCapture = (t: ReactTranslate): void => {
      capturedTranslate = t
    }

    function Consumer(props: { onCapture: (t: ReactTranslate) => void }) {
      const t = useTranslate()
      props.onCapture(t)
      assert.equal(t.locale, 'en')
      return createElement('p', null, t.rich('singleParts'), '|', t.rich('singleRender'))
    }

    const html = renderToStaticMarkup(
      providerElement({ locale: 'en', store }, createElement(Consumer, { onCapture })),
    )

    assert.equal(html, '<p>Once|RenderedOnce</p>')
    assert.equal(partsCalls, 1)
    assert.equal(renderCalls, 1)
    assert.ok(capturedTranslate)
    const descriptor = Object.getOwnPropertyDescriptor(capturedTranslate, 'locale')
    assert.equal(descriptor?.writable, false)
    assert.equal(descriptor?.configurable, false)
    assert.throws(() => {
      ;(capturedTranslate as { locale: string }).locale = 'uk'
    }, TypeError)
    assert.equal(capturedTranslate.locale, 'en')
  })

  await it('Should forward onError, messageId, bidiIsolation, and dir through TranslateProvider with nested inheritance and override', () => {
    const parentErrors: KanjouFormatError[] = []
    const childErrors: KanjouFormatError[] = []
    const seenContexts: MessageContext[] = []

    const store = createMessageStore()
    store.set('en', {
      rtlPart: {
        parts: () => [
          { type: 'text', value: 'Hi ' },
          { type: 'custom', dir: 'rtl', value: 'مرحبا' },
        ],
      },
      errMsg: {
        render: (_v, runtime, asParts) => {
          seenContexts.push(runtime)
          runtime.onError?.(
            new ReactKanjouFormatError('bad arg', {
              code: 'format-error',
              locale: runtime.locale,
              messageId: runtime.messageId ?? '',
            }),
          )
          return asParts ? [{ type: 'text', value: 'recovered' }] : 'recovered'
        },
      },
    })

    function ParentConsumer() {
      const t = useTranslate()
      assert.equal(t('errMsg'), 'recovered')
      assert.throws(() => t.date(new Date(Number.NaN)), RangeError)
      assert.equal(t('missing.id'), 'missing.id')
      return createElement('section', null, t.rich('rtlPart'), '|', t.rich('errMsg'))
    }

    function InheritingChildConsumer() {
      const t = useTranslate()
      return createElement('aside', null, t.rich('rtlPart'), '|', t.rich('errMsg'))
    }

    function OverridingChildConsumer() {
      const t = useTranslate()
      assert.equal(t.rich('missing.id'), 'missing.id')
      return createElement('footer', null, t.rich('rtlPart'), '|', t.rich('errMsg'))
    }

    const html = renderToStaticMarkup(
      providerElement(
        {
          locale: 'en',
          store,
          onError: (err) => {
            parentErrors.push(err)
          },
        },
        createElement(
          'div',
          null,
          createElement(ParentConsumer),
          providerElement({}, createElement(InheritingChildConsumer)),
          providerElement(
            {
              bidiIsolation: 'none',
              onError: (err) => {
                childErrors.push(err)
              },
            },
            createElement(OverridingChildConsumer),
          ),
        ),
      ),
    )

    assert.equal(
      html,
      '<div><section>Hi \u2067مرحبا\u2069|recovered</section><aside>Hi \u2067مرحبا\u2069|recovered</aside><footer>Hi مرحبا|recovered</footer></div>',
    )
    assert.equal(parentErrors.length, 3)
    assert.equal(childErrors.length, 1)
    assert.equal(parentErrors[0]?.messageId, 'errMsg')
    assert.equal(childErrors[0]?.messageId, 'errMsg')
    assert.equal(seenContexts.length, 4)

    const emptyVal: MessageValue = { type: 'text', value: '' }
    assert.equal(emptyVal.type, 'text')
  })

  await it('Should override parent NFC and NFD components across nested TranslateProviders and handle prototype-safe component keys', () => {
    const store = createMessageStore()
    store.set('en', {
      nfcAndNfd: {
        parts: () => [
          { type: 'markup', kind: 'open', name: 'caf\u00e9' },
          { type: 'text', value: 'A' },
          { type: 'markup', kind: 'close', name: 'caf\u00e9' },
          { type: 'markup', kind: 'open', name: 'cafe\u0301' },
          { type: 'text', value: 'B' },
          { type: 'markup', kind: 'close', name: 'cafe\u0301' },
          { type: 'markup', kind: 'open', name: 'em' },
          { type: 'text', value: 'C' },
          { type: 'markup', kind: 'close', name: 'em' },
        ],
      },
      protoTags: {
        parts: () => [
          { type: 'markup', kind: 'open', name: '__proto__' },
          { type: 'text', value: 'P' },
          { type: 'markup', kind: 'close', name: '__proto__' },
          { type: 'markup', kind: 'open', name: 'toString' },
          { type: 'text', value: 'T' },
          { type: 'markup', kind: 'close', name: 'toString' },
          { type: 'markup', kind: 'open', name: 'constructor' },
          { type: 'text', value: 'K' },
          { type: 'markup', kind: 'close', name: 'constructor' },
        ],
      },
    })

    function ParentCafe(props: { children?: ReactNode }) {
      return createElement('div', { 'data-owner': 'parent' }, props.children)
    }

    function ChildCafe(props: { children?: ReactNode }) {
      return createElement('span', { 'data-owner': 'child' }, props.children)
    }

    function ParentProto(props: { children?: ReactNode }) {
      return createElement('b', { 'data-owner': 'parent-proto' }, props.children)
    }

    function ChildProto(props: { children?: ReactNode }) {
      return createElement('i', { 'data-owner': 'child-proto' }, props.children)
    }

    function Consumer(props: { id: 'nfcAndNfd' | 'protoTags' }) {
      const t = useTranslate()
      return createElement('article', null, t.rich(props.id))
    }

    const parentProtoComponents: Components = { em: 'em' }
    Object.defineProperty(parentProtoComponents, '__proto__', {
      value: ParentProto,
      enumerable: true,
      configurable: true,
    })
    Object.defineProperty(parentProtoComponents, 'toString', {
      value: ParentProto,
      enumerable: true,
      configurable: true,
    })

    const childProtoComponents: Components = { constructor: ChildProto }
    Object.defineProperty(childProtoComponents, '__proto__', {
      value: ChildProto,
      enumerable: true,
      configurable: true,
    })
    Object.defineProperty(childProtoComponents, 'toString', {
      value: ChildProto,
      enumerable: true,
      configurable: true,
    })

    const nfcOverriddenByNfdHtml = renderToStaticMarkup(
      providerElement(
        { locale: 'en', store, components: { 'caf\u00e9': ParentCafe, 'em': 'em' } },
        providerElement(
          { components: { 'cafe\u0301': ChildCafe } },
          createElement(Consumer, { id: 'nfcAndNfd' }),
        ),
      ),
    )
    assert.equal(
      nfcOverriddenByNfdHtml,
      '<article><span data-owner="child">A</span><span data-owner="child">B</span><em>C</em></article>',
    )

    const nfdOverriddenByNfcHtml = renderToStaticMarkup(
      providerElement(
        { locale: 'en', store, components: { 'cafe\u0301': ParentCafe, 'em': 'em' } },
        providerElement(
          { components: { 'caf\u00e9': ChildCafe } },
          createElement(Consumer, { id: 'nfcAndNfd' }),
        ),
      ),
    )
    assert.equal(
      nfdOverriddenByNfcHtml,
      '<article><span data-owner="child">A</span><span data-owner="child">B</span><em>C</em></article>',
    )

    const singleAndEmptyParentHtml = renderToStaticMarkup(
      createElement(
        'section',
        null,
        providerElement(
          { locale: 'en', store, components: { 'cafe\u0301': ChildCafe } },
          createElement(Consumer, { id: 'nfcAndNfd' }),
        ),
        providerElement(
          { locale: 'en', store, components: {} },
          providerElement(
            { components: { 'cafe\u0301': ChildCafe } },
            createElement(Consumer, { id: 'nfcAndNfd' }),
          ),
        ),
        providerElement(
          { locale: 'en', store, components: { 'cafe\u0301': ParentCafe } },
          providerElement({ components: {} }, createElement(Consumer, { id: 'nfcAndNfd' })),
        ),
      ),
    )
    assert.equal(
      singleAndEmptyParentHtml,
      '<section><article><span data-owner="child">A</span><span data-owner="child">B</span>C</article><article><span data-owner="child">A</span><span data-owner="child">B</span>C</article><article><div data-owner="parent">A</div><div data-owner="parent">B</div>C</article></section>',
    )

    const protoHtml = renderToStaticMarkup(
      providerElement(
        { locale: 'en', store, components: parentProtoComponents },
        createElement(
          'div',
          null,
          providerElement(
            { components: { em: 'strong' } },
            createElement(Consumer, { id: 'protoTags' }),
          ),
          providerElement(
            { components: childProtoComponents },
            createElement(Consumer, { id: 'protoTags' }),
          ),
        ),
      ),
    )
    assert.equal(
      protoHtml,
      '<div><article><b data-owner="parent-proto">P</b><b data-owner="parent-proto">T</b>K</article><article><i data-owner="child-proto">P</i><i data-owner="child-proto">T</i><i data-owner="child-proto">K</i></article></div>',
    )
    assert.equal(typeof ({} as Record<string, unknown>).toString, 'function')
  })
})
