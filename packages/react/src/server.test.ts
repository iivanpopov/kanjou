/// <reference types="node" />

import type { KanjouFormatErrorDetails, Message, MessageContext, MessageValue } from '@kanjou/core'

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup, renderToString } from 'react-dom/server'

import type {
  MessageFormattedPart,
  MessageMarkupPart,
  MessagePart,
  MessageStore,
  MessageStoreSetOptions,
  MessageTextPart,
  Namespace,
  ReactTranslate,
  TranslateCache,
} from '../dist/server.mjs'

import {
  createMessageStore,
  createTranslateCache,
  defineTranslate,
  KanjouFormatError,
} from '../dist/server.mjs'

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

await describe('defineTranslate and @kanjou/react/server', async () => {
  await it('Should export Namespace, MessagePart, and createTranslateCache from @kanjou/react/server', () => {
    const store: MessageStore = createMessageStore()
    const cache: TranslateCache = createTranslateCache()
    const ns: Namespace = 'checkout'
    const opts: MessageStoreSetOptions = { namespace: ns }
    const textPart: MessageTextPart = { type: 'text', value: 'ok' }
    const markupPart: MessageMarkupPart = { type: 'markup', kind: 'standalone', name: 'br' }
    const fmtPart: MessageFormattedPart = { type: 'number', value: '1', dir: 'ltr' }
    const parts: MessagePart[] = [textPart, markupPart, fmtPart]
    const details: KanjouFormatErrorDetails = {
      code: 'format-error',
      locale: 'en',
      messageId: 'test',
    }
    const err = new KanjouFormatError('boom', details)

    assert.equal(typeof store.set, 'function')
    assert.equal(typeof cache, 'object')
    assert.equal(opts.namespace, 'checkout')
    assert.equal(parts.length, 3)
    assert.equal(err.messageId, 'test')
  })

  await it('Should read live store across unloaded valid locales, late store.set(), and additive namespace sets for t, t.parts, and t.rich', () => {
    const store = createMessageStore()
    const getTranslate = defineTranslate({
      store,
      components: { strong: 'strong' },
    })

    const tFr: ReactTranslate = getTranslate('fr')
    assert.equal(tFr('hello'), 'hello')
    assert.deepEqual(tFr.parts('hello'), [{ type: 'text', value: 'hello' }])
    assert.equal(renderToStaticMarkup(createElement('p', null, tFr.rich('hello'))), '<p>hello</p>')

    store.set('fr', {
      hello: 'Bonjour!',
      welcome: {
        parts: () => [
          { type: 'text', value: 'Bienvenue ' },
          { type: 'markup', kind: 'open', name: 'strong' },
          { type: 'text', value: 'Ada' },
          { type: 'markup', kind: 'close', name: 'strong' },
        ],
      },
    })

    assert.equal(tFr('hello'), 'Bonjour!')
    assert.deepEqual(tFr.parts('hello'), [{ type: 'text', value: 'Bonjour!' }])
    assert.equal(
      renderToStaticMarkup(createElement('p', null, tFr.rich('welcome'))),
      '<p>Bienvenue <strong>Ada</strong></p>',
    )

    store.set(
      'fr',
      {
        cartTitle: {
          parts: () => [
            { type: 'markup', kind: 'open', name: 'strong' },
            { type: 'text', value: 'Panier' },
            { type: 'markup', kind: 'close', name: 'strong' },
          ],
        },
      },
      { namespace: 'cart' },
    )

    assert.equal(store.hasNamespace('fr', 'cart'), true)
    assert.equal(tFr('hello'), 'Bonjour!')
    assert.equal(tFr('cartTitle'), 'Panier')
    assert.equal(
      renderToStaticMarkup(createElement('p', null, tFr.rich('cartTitle'))),
      '<p><strong>Panier</strong></p>',
    )
  })

  await it('Should isolate stores and default caches across concurrent SSR requests', () => {
    const storeA = createMessageStore()
    const storeB = createMessageStore()
    storeA.set('en', { label: 'Request A' })
    storeB.set('en', { label: 'Request B' })

    const reqA = defineTranslate({ store: storeA })
    const reqB = defineTranslate({ store: storeB })
    const sampleDate = new Date('2026-06-15T12:00:00.000Z')
    const dateOpts = {
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    } as const

    let reqATimeUtc = ''
    let reqATimeAfterTz = ''
    let reqBTimeNy = ''
    let htmlA = ''
    let htmlB = ''

    withTimeZone('UTC', () => {
      const tA = reqA('en')
      reqATimeUtc = tA.date(sampleDate, dateOpts)
      htmlA = renderToString(createElement('div', null, tA('label')))

      withTimeZone('America/New_York', () => {
        const tB = reqB('en')
        reqBTimeNy = tB.date(sampleDate, dateOpts)
        reqATimeAfterTz = reqA('en').date(sampleDate, dateOpts)
        htmlB = renderToString(createElement('div', null, tB('label')))
      })
    })

    assert.equal(htmlA, '<div>Request A</div>')
    assert.equal(htmlB, '<div>Request B</div>')
    assert.equal(reqATimeAfterTz, reqATimeUtc)
    assert.notEqual(reqBTimeNy, reqATimeUtc)
  })

  await it('Should make t.locale non-writable and non-configurable on defineTranslate()', () => {
    const store = createMessageStore()
    const getTranslate = defineTranslate({ store })
    const t = getTranslate('en')
    const descriptor = Object.getOwnPropertyDescriptor(t, 'locale')

    assert.equal(t.locale, 'en')
    assert.equal(descriptor?.writable, false)
    assert.equal(descriptor?.configurable, false)
    assert.throws(() => {
      Reflect.set(t, 'locale', 'de')
      if (t.locale !== 'de') {
        throw new TypeError('Cannot assign to read only property locale')
      }
    }, TypeError)
    assert.throws(() => {
      ;(t as { locale: string }).locale = 'de'
    }, TypeError)
    assert.equal(t.locale, 'en')
  })

  await it('Should forward bidiIsolation, dir, and onError in defineTranslate and exclude missing IDs and direct Intl helpers', () => {
    const seenContexts: MessageContext[] = []
    const onErrorCalls: KanjouFormatError[] = []

    const store = createMessageStore()
    store.set('en', {
      rtlSub: {
        parts: () => [
          { type: 'text', value: 'Hi ' },
          { type: 'custom', dir: 'rtl', value: 'مرحبا' },
        ],
      },
      ltrSub: {
        parts: () => [
          { type: 'text', value: 'Hi ' },
          { type: 'custom', dir: 'ltr', value: 'Ada' },
        ],
      },
      errMsg: {
        render: (_values, runtime, asParts) => {
          seenContexts.push(runtime)
          const err = new KanjouFormatError('bad value', {
            code: 'format-error',
            locale: runtime.locale,
            messageId: runtime.messageId ?? '',
          })
          runtime.onError?.(err)
          return asParts ? [{ type: 'text', value: 'fallback' }] : 'fallback'
        },
      } satisfies Message,
    })

    const tDefault = defineTranslate({ store })('en')
    assert.equal(
      renderToStaticMarkup(createElement('p', null, tDefault.rich('rtlSub'))),
      '<p>Hi \u2067مرحبا\u2069</p>',
    )
    assert.equal(tDefault('errMsg'), 'fallback')
    assert.equal(seenContexts[0]?.onError, undefined)
    assert.equal(seenContexts[0]?.messageId, undefined)

    const tConfigured = defineTranslate({
      store,
      options: {
        bidiIsolation: 'none',
        dir: 'rtl',
        onError: (err) => {
          onErrorCalls.push(err)
        },
      },
    })('en')

    assert.equal(
      renderToStaticMarkup(createElement('p', null, tConfigured.rich('rtlSub'))),
      '<p>Hi مرحبا</p>',
    )

    const tRtlDir = defineTranslate({
      store,
      options: { dir: 'rtl' },
    })('en')
    assert.equal(
      renderToStaticMarkup(createElement('p', null, tRtlDir.rich('ltrSub'))),
      '<p>Hi \u2066Ada\u2069</p>',
    )

    assert.equal(tConfigured('errMsg'), 'fallback')
    assert.deepEqual(tConfigured.parts('errMsg'), [{ type: 'text', value: 'fallback' }])
    assert.equal(
      renderToStaticMarkup(createElement('p', null, tConfigured.rich('errMsg'))),
      '<p>fallback</p>',
    )
    assert.equal(tConfigured.unsafe('errMsg'), 'fallback')
    assert.deepEqual(tConfigured.parts.unsafe('errMsg'), [{ type: 'text', value: 'fallback' }])
    assert.equal(
      renderToStaticMarkup(createElement('p', null, tConfigured.rich.unsafe('errMsg'))),
      '<p>fallback</p>',
    )
    assert.equal(onErrorCalls.length, 6)
    for (const err of onErrorCalls) {
      assert.equal(err.messageId, 'errMsg')
      assert.equal(err.locale, 'en')
    }

    assert.equal(tConfigured('missing.id'), 'missing.id')
    assert.equal(tConfigured.rich('missing.id'), 'missing.id')
    assert.throws(() => tConfigured.date(new Date(Number.NaN)), RangeError)
    assert.throws(() => tConfigured.display('!!!', { type: 'language' }), RangeError)
    assert.throws(() => tConfigured.number(1, { style: 'currency' }), TypeError)
    assert.equal(onErrorCalls.length, 6)

    const emptyValue: MessageValue = { type: 'text', value: '' }
    assert.equal(emptyValue.value, '')
  })
})
