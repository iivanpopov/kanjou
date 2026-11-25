/// <reference types="node" />

import type { Message, MessageFunctions, MessageValue } from '@kanjou/core'
import type { ReactNode } from 'react'

import { createTranslateCache } from '@kanjou/core'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, it } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import type { ReactTranslate, TranslateProviderProps } from '../dist/index.mjs'

import * as reactEntry from '../dist/index.mjs'
import {
  createMessageStore,
  KanjouReactError,
  rtFn,
  rtParts,
  TranslateProvider,
  useTranslate,
} from '../dist/index.mjs'
import { createMessageStore as createServerMessageStore, defineTranslate } from '../dist/server.mjs'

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

await describe('TranslateProvider and useTranslate', async () => {
  await it('Should keep dist/index.mjs and dist/server.mjs neutral while dist/react.mjs starts with use client', async () => {
    const distDir = path.resolve(import.meta.dirname, '../dist')
    const [indexCode, serverCode, reactCode] = await Promise.all([
      fs.readFile(path.join(distDir, 'index.mjs'), 'utf-8'),
      fs.readFile(path.join(distDir, 'server.mjs'), 'utf-8'),
      fs.readFile(path.join(distDir, 'react.mjs'), 'utf-8'),
    ])

    assert.equal(indexCode.includes('use client'), false)
    assert.equal(serverCode.includes('use client'), false)
    assert.equal(reactCode.startsWith('"use client";'), true)
    assert.equal('TranslateContext' in reactEntry, false)
    assert.equal(typeof createMessageStore, 'function')
    assert.equal(typeof createServerMessageStore, 'function')
  })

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

  await it('Should inherit store and cache while allowing nested locale override without merging catalogs', () => {
    const baseCache = createTranslateCache()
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

    let seenLocale = ''
    let seenLocaleInRich = ''

    const parentFunctions: MessageFunctions = {
      shout: ({ locale }) => {
        seenLocale = locale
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
        seenLocaleInRich = locale
        return {
          type: 'shout',
          value: `child:${locale}`,
          toParts: () => [{ type: 'shout', value: `child:${locale}` }],
        }
      },
    }

    function Consumer() {
      const t: ReactTranslate = useTranslate()
      assert.equal(t.locale, 'en')
      assert.equal(t('onlyUk'), 'onlyUk')
      assert.equal(t('shared'), 'EN shared')
      assert.equal(t('overriddenFn'), 'child:en')
      assert.equal(typeof t.number(42), 'string')

      return createElement('div', null, createElement('span', null, t.rich('overriddenFn')))
    }

    function ParentConsumer() {
      const t = useTranslate()
      assert.equal(t.locale, 'uk')
      assert.equal(t('onlyUk'), 'Тільки UK')
      assert.equal(t('keptFn'), 'kept')
      return createElement('section', null, t.rich('richMsg'))
    }

    const html = renderToStaticMarkup(
      providerElement(
        {
          locale: 'uk',
          store,
          cache: baseCache,
          functions: parentFunctions,
          components: { b: 'b', em: 'em' },
        },
        createElement(
          'main',
          null,
          createElement(ParentConsumer),
          providerElement(
            {
              locale: 'en',
              functions: childFunctions,
              components: { em: 'i' },
            },
            createElement(Consumer),
          ),
        ),
      ),
    )

    assert.equal(seenLocale, '')
    assert.equal(seenLocaleInRich, 'en')
    assert.equal(
      html,
      '<main><section><b>B</b> <em>E</em></section><div><span>child:en</span></div></main>',
    )
  })

  await it('Should render markup, nested markup, NFC component names, custom options prop, and empty-parts MessageValue in t.rich()', () => {
    const functions: MessageFunctions = {
      badge: (_ctx, _opts, operand) => {
        const text =
          typeof operand === 'string' || typeof operand === 'number' ? String(operand) : ''
        return {
          type: 'badge',
          value: `[${text}]`,
          toParts: () => [{ type: 'badge', value: `[${text}]` }],
        }
      },
      emptyPartsWithValue: () =>
        ({
          type: 'custom',
          value: 'fallback-value',
          toParts: () => [{ type: 'custom', value: 'fallback-value', parts: [] }],
        }) satisfies MessageValue,
      emptyPartsNoValue: () =>
        ({
          type: 'custom',
          toParts: () => [{ type: 'custom', parts: [] }],
        }) satisfies MessageValue,
    }

    const seenCustomProps: Record<string, unknown>[] = []
    function CustomCard(props: { options?: Record<string, unknown>; children?: ReactNode }) {
      seenCustomProps.push(props)
      const tone = typeof props.options?.tone === 'string' ? props.options.tone : ''
      return createElement('article', { 'data-tone': tone }, props.children)
    }

    const store = createMessageStore()
    store.set('en', {
      nested: {
        parts: () => [
          { type: 'text', value: 'Hello ' },
          { type: 'markup', kind: 'open', name: 'strong', options: { unexpectedAttr: 'no' } },
          { type: 'markup', kind: 'open', name: 'em' },
          { type: 'text', value: 'world' },
          { type: 'markup', kind: 'close', name: 'em' },
          { type: 'markup', kind: 'close', name: 'strong' },
          { type: 'text', value: '!' },
        ],
      },
      nfcTag: {
        parts: () => [
          { type: 'markup', kind: 'open', name: 'cafe\u0301', options: { tone: 'warm' } },
          { type: 'text', value: 'NFC' },
          { type: 'markup', kind: 'close', name: 'caf\u00e9' },
        ],
      },
      withFn: {
        parts: (v, r) => [
          { type: 'text', value: 'Item: ' },
          ...rtParts(rtFn(r, 'badge', v?.label)),
        ],
      },
      emptyVal: fnMessage('emptyPartsWithValue'),
      emptyNoVal: fnMessage('emptyPartsNoValue'),
    })

    function RichConsumer() {
      const t = useTranslate()
      assert.equal(t('emptyVal'), 'fallback-value')
      assert.equal(t('emptyNoVal'), '')

      return createElement(
        'section',
        null,
        createElement('p', null, t.rich('nested')),
        createElement('p', null, t.rich('nfcTag')),
        createElement('p', null, t.rich('withFn', { label: 'new' })),
        createElement('p', null, t.rich('emptyVal')),
        createElement('p', null, t.rich('emptyNoVal')),
        createElement('p', null, t.rich('missing.key')),
      )
    }

    const html = renderToStaticMarkup(
      providerElement(
        {
          locale: 'en',
          store,
          functions,
          components: { 'strong': 'strong', 'em': 'em', 'caf\u00e9': CustomCard },
        },
        createElement(RichConsumer),
      ),
    )

    assert.equal(
      html,
      '<section><p>Hello <strong><em>world</em></strong>!</p><p><article data-tone="warm">NFC</article></p><p>Item: [new]</p><p>fallback-value</p><p></p><p>missing.key</p></section>',
    )
    assert.deepEqual(seenCustomProps[0]?.options, { tone: 'warm' })
  })

  await it('Should omit options and messages from TranslateProviderProps at compile time', () => {
    type AssertNoOptions = 'options' extends keyof TranslateProviderProps ? false : true
    type AssertNoMessages = 'messages' extends keyof TranslateProviderProps ? false : true
    const assertNoOptions: AssertNoOptions = true
    const assertNoMessages: AssertNoMessages = true
    assert.equal(assertNoOptions, true)
    assert.equal(assertNoMessages, true)
  })
})

await describe('defineTranslate', async () => {
  await it('Should read live store including locales populated after defineTranslate(locale)', () => {
    const store = createMessageStore()
    store.set('en', {
      greeting: {
        parts: (v) => [
          { type: 'text', value: 'Hi, ' },
          { type: 'markup', kind: 'open', name: 'strong' },
          {
            type: 'text',
            value: typeof v?.name === 'string' || typeof v?.name === 'number' ? String(v.name) : '',
          },
          { type: 'markup', kind: 'close', name: 'strong' },
          { type: 'text', value: '!' },
        ],
      },
    })

    const getTranslate = defineTranslate({
      store,
      components: { strong: 'strong' },
    })

    const tEn = getTranslate('en')
    assert.equal(tEn('greeting', { name: 'Ada' }), 'Hi, Ada!')
    assert.equal(
      renderToStaticMarkup(createElement('p', null, tEn.rich('greeting', { name: 'Ada' }))),
      '<p>Hi, <strong>Ada</strong>!</p>',
    )

    const tFr = getTranslate('fr')
    assert.equal(tFr('hello'), 'hello')
    store.set('fr', { hello: 'Bonjour!' })
    assert.equal(tFr('hello'), 'Bonjour!')
  })
})
