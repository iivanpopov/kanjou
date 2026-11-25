/// <reference types="node" />

import type { Message, MessagePart } from '@kanjou/core'
import type { ReactNode } from 'react'

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import type { TranslateProviderProps } from '../dist/index.mjs'
import type { Components } from '../dist/index.mjs'

import { createMessageStore, formatRich, TranslateProvider, useTranslate } from '../dist/index.mjs'

function providerElement(
  props: Omit<TranslateProviderProps, 'children'>,
  children: ReactNode,
): ReactNode {
  // oxlint-disable-next-line react/no-children-prop
  return createElement(TranslateProvider, { ...props, children })
}

await describe('formatRich and t.rich()', async () => {
  await it('Should never pass or spread markup options onto intrinsic DOM tags in open or standalone markup', () => {
    const store = createMessageStore()
    store.set('en', {
      markupSafety: {
        parts: () => [
          {
            type: 'markup',
            kind: 'open',
            name: 'span',
            options: {
              style: 'color:red',
              class: 'promo',
              ref: 'bad-ref',
              dangerouslySetInnerHTML: { __html: '<b>xss</b>' },
            },
          },
          { type: 'text', value: 'Hi' },
          { type: 'markup', kind: 'close', name: 'span' },
          {
            type: 'markup',
            kind: 'standalone',
            name: 'div',
            options: {
              style: 'display:none',
              class: 'hidden',
              dangerouslySetInnerHTML: { __html: '<i>xss</i>' },
            },
          },
        ],
      },
    })

    const errors: unknown[] = []
    const origError = console.error
    console.error = (...args: unknown[]) => {
      errors.push(args)
    }

    let html = ''
    try {
      function Consumer() {
        const t = useTranslate()
        return createElement('section', null, t.rich('markupSafety'))
      }

      html = renderToStaticMarkup(
        providerElement(
          { locale: 'en', store, components: { span: 'span', div: 'div' } },
          createElement(Consumer),
        ),
      )
    } finally {
      console.error = origError
    }

    assert.equal(html, '<section><span>Hi</span><div></div></section>')
    assert.equal(errors.length, 0)
  })

  await it('Should pass markup options as a single options prop to custom components including reserved keys and omit options when undefined', () => {
    const openSeen: Record<string, unknown>[] = []
    const standaloneSeen: Record<string, unknown>[] = []
    const noOptsSeen: Record<string, unknown>[] = []

    function CustomOpen(props: Record<string, unknown> & { children?: ReactNode }) {
      openSeen.push(props)
      return createElement('div', { className: 'open-card' }, props.children)
    }

    function CustomStandalone(props: Record<string, unknown>) {
      standaloneSeen.push(props)
      return createElement('hr', { className: 'badge' })
    }

    function CustomNoOpts(props: Record<string, unknown> & { children?: ReactNode }) {
      noOptsSeen.push(props)
      return createElement('em', null, props.children)
    }

    const parts: MessagePart[] = [
      {
        type: 'markup',
        kind: 'open',
        name: 'card',
        options: {
          key: 'hijack-key',
          ref: 'hijack-ref',
          children: 'hijack-children',
          style: 'color:red',
          dangerouslySetInnerHTML: { __html: '<b>xss</b>' },
        },
      },
      { type: 'text', value: 'Real child' },
      { type: 'markup', kind: 'close', name: 'card' },
      {
        type: 'markup',
        kind: 'standalone',
        name: 'badge',
        options: { tone: 'info', key: 'inner' },
      },
      { type: 'markup', kind: 'open', name: 'plain' },
      { type: 'text', value: 'No options' },
      { type: 'markup', kind: 'close', name: 'plain' },
      { type: 'markup', kind: 'standalone', name: 'plainBadge' },
      {
        type: 'markup',
        kind: 'open',
        name: 'unregistered',
        options: { secret: 'ignored' },
      },
      { type: 'text', value: 'Fallback' },
      { type: 'markup', kind: 'close', name: 'unregistered' },
      {
        type: 'markup',
        kind: 'open',
        name: 'explicitFrag',
        options: { secret: 'ignored' },
      },
      { type: 'text', value: 'Frag' },
      { type: 'markup', kind: 'close', name: 'explicitFrag' },
    ]

    const errors: unknown[] = []
    const origError = console.error
    console.error = (...args: unknown[]) => {
      errors.push(args)
    }

    let html = ''
    try {
      html = renderToStaticMarkup(
        createElement(
          'main',
          null,
          formatRich(parts, [
            {
              card: CustomOpen,
              badge: CustomStandalone,
              plain: CustomNoOpts,
              plainBadge: CustomStandalone,
              explicitFrag: Fragment,
            },
          ]),
        ),
      )
    } finally {
      console.error = origError
    }

    assert.equal(errors.length, 0)
    assert.equal(
      html,
      '<main><div class="open-card">Real child</div><hr class="badge"/><em>No options</em><hr class="badge"/>FallbackFrag</main>',
    )
    assert.equal(openSeen.length, 1)
    assert.deepEqual(openSeen[0]?.options, {
      key: 'hijack-key',
      ref: 'hijack-ref',
      children: 'hijack-children',
      style: 'color:red',
      dangerouslySetInnerHTML: { __html: '<b>xss</b>' },
    })
    assert.equal(standaloneSeen.length, 2)
    assert.deepEqual(standaloneSeen[0]?.options, { tone: 'info', key: 'inner' })
    assert.equal(Object.hasOwn(standaloneSeen[1] ?? {}, 'options'), false)
    assert.equal(noOptsSeen.length, 1)
    assert.equal(Object.hasOwn(noOptsSeen[0] ?? {}, 'options'), false)
  })

  await it('Should match markup component names using Unicode NFC across NFD keys and remain case-sensitive', () => {
    function CafeProvider(props: { children?: ReactNode }) {
      return createElement('span', { 'data-source': 'provider-nfd' }, props.children)
    }

    function CafeCall(props: { children?: ReactNode }) {
      return createElement('span', { 'data-source': 'call-nfd' }, props.children)
    }

    function UpperCard(props: { children?: ReactNode }) {
      return createElement('span', { 'data-source': 'upper' }, props.children)
    }

    const store = createMessageStore()
    store.set('en', {
      nfcPartNfdKey: {
        parts: () => [
          { type: 'markup', kind: 'open', name: 'caf\u00e9' },
          { type: 'text', value: 'Espresso' },
          { type: 'markup', kind: 'close', name: 'cafe\u0301' },
        ],
      },
      nfdPartNfcKey: {
        parts: () => [
          { type: 'markup', kind: 'open', name: 'cafe\u0301' },
          { type: 'text', value: 'Latte' },
          { type: 'markup', kind: 'close', name: 'caf\u00e9' },
        ],
      },
      caseMismatch: {
        parts: () => [
          { type: 'markup', kind: 'open', name: 'card' },
          { type: 'text', value: 'Plain' },
          { type: 'markup', kind: 'close', name: 'card' },
        ],
      },
      protoTag: {
        parts: () => [
          { type: 'markup', kind: 'open', name: 'toString' },
          { type: 'text', value: 'Safe' },
          { type: 'markup', kind: 'close', name: 'toString' },
        ],
      },
    })

    function Consumer() {
      const t = useTranslate()
      return createElement(
        'div',
        null,
        createElement('p', null, t.rich('nfcPartNfdKey')),
        createElement(
          'p',
          null,
          t.rich('nfcPartNfdKey', undefined, { components: { 'cafe\u0301': CafeCall } }),
        ),
        createElement(
          'p',
          null,
          t.rich('nfdPartNfcKey', undefined, { components: { 'caf\u00e9': CafeCall } }),
        ),
        createElement('p', null, t.rich('caseMismatch')),
        createElement('p', null, t.rich('protoTag')),
      )
    }

    const components: Components = {
      'cafe\u0301': CafeProvider,
      'Card': UpperCard,
    }

    const html = renderToStaticMarkup(
      providerElement({ locale: 'en', store, components }, createElement(Consumer)),
    )

    assert.equal(
      html,
      '<div><p><span data-source="provider-nfd">Espresso</span></p><p><span data-source="call-nfd">Espresso</span></p><p><span data-source="call-nfd">Latte</span></p><p>Plain</p><p>Safe</p></div>',
    )
  })

  await it('Should apply Unicode bidi isolates in formatRich from part.dir and part.locale without bdi tags and skip empty text', () => {
    const partsWithDirs: MessagePart[] = [
      { type: 'text', value: 'Hello ' },
      { type: 'markup', kind: 'open', name: 'strong' },
      { type: 'string', dir: 'auto', value: 'שלום' },
      { type: 'markup', kind: 'close', name: 'strong' },
      { type: 'text', value: ' ' },
      { type: 'custom', dir: 'rtl', value: 'مرحبا' },
      { type: 'text', value: ' ' },
      { type: 'number', locale: 'ar', value: '١٢' },
      { type: 'text', value: ' ' },
      { type: 'custom', dir: 'auto', value: '' },
      { type: 'custom', locale: 'ar', parts: [] },
    ]

    const enHtml = renderToStaticMarkup(
      createElement('p', null, formatRich(partsWithDirs, [{ strong: 'strong' }], { locale: 'en' })),
    )
    assert.equal(
      enHtml,
      '<p>Hello <strong>\u2068שלום\u2069</strong> \u2067مرحبا\u2069 \u2067١٢\u2069 </p>',
    )
    assert.equal(enHtml.includes('<bdi'), false)
    assert.equal(enHtml.includes('dir='), false)

    const arParts: MessagePart[] = [
      { type: 'text', value: 'مرحبا ' },
      { type: 'custom', dir: 'ltr', value: 'Ada' },
      { type: 'text', value: ' ' },
      { type: 'custom', locale: 'en', value: 'Bob' },
    ]

    const arHtml = renderToStaticMarkup(
      createElement('p', null, formatRich(arParts, [], { locale: 'ar' })),
    )
    assert.equal(arHtml, '<p>مرحبا \u2066Ada\u2069 \u2066Bob\u2069</p>')

    const noneHtml = renderToStaticMarkup(
      createElement(
        'p',
        null,
        formatRich(partsWithDirs, [{ strong: 'strong' }], {
          locale: 'en',
          bidiIsolation: 'none',
        }),
      ),
    )
    assert.equal(noneHtml, '<p>Hello <strong>שלום</strong> مرحبا ١٢ </p>')

    const dirOverrideHtml = renderToStaticMarkup(
      createElement('p', null, formatRich(arParts, [], { locale: 'en', dir: 'rtl' })),
    )
    assert.equal(dirOverrideHtml, '<p>مرحبا \u2066Ada\u2069 \u2066Bob\u2069</p>')
  })

  await it('Should fall back cleanly for unrecognized shapes and missing or empty messages in t.rich()', () => {
    const store = createMessageStore()
    store.set('en', {
      numShape: 123 as unknown as Message,
      nullShape: null as unknown as Message,
      objShape: {} as unknown as Message,
      emptyStr: '',
      emptyFn: () => '',
      emptyParts: { parts: () => [] },
      emptyRender: { render: () => [] },
    })

    function Consumer() {
      const t = useTranslate()
      assert.equal(t.rich('emptyStr'), null)
      assert.equal(t.rich('emptyFn'), null)
      assert.equal(t.rich('emptyParts'), null)
      assert.equal(t.rich('emptyRender'), null)
      assert.equal(t.rich.unsafe(''), null)

      return createElement(
        'div',
        null,
        createElement('span', null, t.rich('numShape')),
        createElement('span', null, t.rich('nullShape')),
        createElement('span', null, t.rich('objShape')),
        createElement('span', null, t.rich.unsafe('missing.unsafe')),
      )
    }

    const html = renderToStaticMarkup(
      providerElement({ locale: 'en', store }, createElement(Consumer)),
    )
    assert.equal(
      html,
      '<div><span>numShape</span><span>nullShape</span><span>objShape</span><span>missing.unsafe</span></div>',
    )
  })
})
