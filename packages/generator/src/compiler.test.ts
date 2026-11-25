/// <reference types="node" />

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { it } from 'node:test'
import { pathToFileURL } from 'node:url'

import type { MessageFunction } from '../../core/dist/index.mjs'

import { compileMessages } from '../dist/index.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

async function loadCompiledModule(code: string): Promise<Record<string, unknown>> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanjou-compiler-eval-'))
  try {
    await fs.mkdir(path.join(dir, 'node_modules', '@kanjou'), { recursive: true })
    await fs.symlink(
      path.join(REPO_ROOT, 'packages', 'core'),
      path.join(dir, 'node_modules', '@kanjou', 'core'),
      'dir',
    )
    await fs.symlink(
      path.join(REPO_ROOT, 'packages', 'react'),
      path.join(dir, 'node_modules', '@kanjou', 'react'),
      'dir',
    )
    const modPath = path.join(dir, 'compiled.mjs')
    await fs.writeFile(modPath, code, 'utf-8')
    const mod = (await import(pathToFileURL(modPath).href)) as {
      default: Record<string, unknown>
    }
    return mod.default
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

await it('Should compile flat dotted variable access and __proto__ safely without nested object traversal', async () => {
  const code = compileMessages(
    {
      dotted: 'Hello, {$user.name}!',
      proto: 'Proto: {$__proto__} / {$toString}',
    },
    '<inline>',
    { target: 'core' },
  )

  assert.match(code, /v\?\.\["user\.name"\]/)
  assert.match(code, /Object\.hasOwn\(v,"__proto__"\)\?v\["__proto__"\]/)
  assert.doesNotMatch(code, /v\.__proto__/)

  const messages = await loadCompiledModule(code)
  const { createTranslate } = (await import(
    pathToFileURL(path.join(REPO_ROOT, 'packages/core/dist/index.mjs')).href
  )) as typeof import('../../core/dist/index.mjs')

  const t = createTranslate({
    locale: 'en',
    messages: messages as never,
    options: { bidiIsolation: 'none' },
  })
  assert.equal(t('dotted', { 'user.name': 'Ada' }), 'Hello, Ada!')
  assert.equal(t('dotted', { user: { name: 'Nested' } } as never), 'Hello, {$user.name}!')
  assert.equal(t('proto', {}), 'Proto: {$__proto__} / {$toString}')
})

await it('Should compile messages matching CompiledMessage, CompiledPartsMessage, and CompiledRichMessage contracts for core and react targets', async () => {
  const catalog = {
    staticText: 'Plain hello',
    markupOnly: 'Click {#b}here{/b}',
    formatted: 'Count: {$n :number}',
    matched: '.input {$n :number}\n.match $n\none {{One item}}\n* {{{$n} items}}',
  }

  const coreCode = compileMessages(catalog, '<inline>', { target: 'core' })
  assert.match(coreCode, /from '@kanjou\/core'/)
  assert.doesNotMatch(coreCode, /from '@kanjou\/react'/)

  const reactCode = compileMessages(catalog, '<inline>', { target: 'react' })
  assert.match(reactCode, /from '@kanjou\/react'/)
  assert.doesNotMatch(reactCode, /from '@kanjou\/core'/)

  const coreMsgs = await loadCompiledModule(coreCode)
  const reactMsgs = await loadCompiledModule(reactCode)

  const { createTranslate: createCoreTranslate } = (await import(
    pathToFileURL(path.join(REPO_ROOT, 'packages/core/dist/index.mjs')).href
  )) as typeof import('../../core/dist/index.mjs')
  const { createTranslate: createReactTranslate } = (await import(
    pathToFileURL(path.join(REPO_ROOT, 'packages/react/dist/index.mjs')).href
  )) as typeof import('../../react/dist/index.mjs')

  for (const [t] of [
    [
      createCoreTranslate({
        locale: 'en',
        messages: coreMsgs as never,
        options: { bidiIsolation: 'none' },
      }),
    ],
    [
      createReactTranslate({
        locale: 'en',
        messages: reactMsgs as never,
        options: { bidiIsolation: 'none' },
      }),
    ],
  ]) {
    assert.equal(t('staticText'), 'Plain hello')
    assert.equal(t('markupOnly'), 'Click here')
    assert.deepEqual(t.parts('markupOnly'), [
      { type: 'text', value: 'Click ' },
      { type: 'markup', kind: 'open', name: 'b' },
      { type: 'text', value: 'here' },
      { type: 'markup', kind: 'close', name: 'b' },
    ])
    assert.equal(t('formatted', { n: 42 }), 'Count: 42')
    assert.equal(t('matched', { n: 1 }), 'One item')
    assert.equal(t('matched', { n: 5 }), '5 items')
  }
})

await it('Should apply MF2 Default Bidi Strategy in string mode, expose dir and locale in parts mode, and respect bidiIsolation and dir options', async () => {
  const code = compileMessages(
    {
      greet: 'Hi {$name}!',
      num: 'Total: {$n :number}',
      dt: 'On {$d :date}',
      lit: 'Tag: {|VIP|}',
      str: 'Name: {$s :string}',
    },
    '<inline>',
    { target: 'core' },
  )

  const messages = await loadCompiledModule(code)
  const { createTranslate } = (await import(
    pathToFileURL(path.join(REPO_ROOT, 'packages/core/dist/index.mjs')).href
  )) as typeof import('../../core/dist/index.mjs')

  const tEn = createTranslate({ locale: 'en', messages: messages as never })
  assert.equal(tEn('greet', { name: 'Ada' }), 'Hi \u2068Ada\u2069!')
  assert.equal(tEn('num', { n: 12 }), 'Total: 12')
  assert.equal(tEn('lit'), 'Tag: \u2068VIP\u2069')
  assert.equal(tEn('str', { s: 'Bob' }), 'Name: \u2068Bob\u2069')

  const tEnNoIso = createTranslate({
    locale: 'en',
    messages: messages as never,
    options: { bidiIsolation: 'none' },
  })
  assert.equal(tEnNoIso('greet', { name: 'Ada' }), 'Hi Ada!')
  assert.equal(tEnNoIso('lit'), 'Tag: VIP')

  const tEnInRtl = createTranslate({
    locale: 'en',
    messages: messages as never,
    options: { dir: 'rtl' },
  })
  assert.equal(tEnInRtl('num', { n: 12 }), 'Total: \u206612\u2069')

  const tAr = createTranslate({ locale: 'ar', messages: messages as never })
  const arNumber = new Intl.NumberFormat('ar').format(12)
  assert.equal(tAr('num', { n: 12 }), `Total: \u2067${arNumber}\u2069`)
  assert.equal(tAr('greet', { name: 'Ada' }), 'Hi \u2068Ada\u2069!')

  const date = new Date('2025-01-15T00:00:00Z')
  assert.deepEqual(tEn.parts('greet', { name: 'Ada' }), [
    { type: 'text', value: 'Hi ' },
    { type: 'string', dir: 'auto', locale: 'en', value: 'Ada' },
    { type: 'text', value: '!' },
  ])
  assert.deepEqual(tEn.parts('num', { n: 12 }), [
    { type: 'text', value: 'Total: ' },
    { type: 'number', dir: 'ltr', locale: 'en', value: '12' },
  ])
  assert.deepEqual(tAr.parts('num', { n: 12 }), [
    { type: 'text', value: 'Total: ' },
    { type: 'number', dir: 'rtl', locale: 'ar', value: arNumber },
  ])
  const dateParts = tAr.parts('dt', { d: date } as never) as Array<{
    type: string
    dir?: string
    locale?: string
  }>
  assert.equal(dateParts[1]?.type, 'datetime')
  assert.equal(dateParts[1]?.dir, 'rtl')
  assert.equal(dateParts[1]?.locale, 'ar')
})

await it('Should preserve custom function literalOptionKeys and parts across inline and .local-chained expressions', async () => {
  const code = compileMessages(
    {
      inlineLit: '{|VIP| :badge tone=info}',
      localChain: '.local $v = {|GOLD| :badge tone=warn}\n{{Tier: {$v}}}',
    },
    '<inline>',
    { target: 'core' },
  )

  const messages = await loadCompiledModule(code)
  const { createTranslate } = (await import(
    pathToFileURL(path.join(REPO_ROOT, 'packages/core/dist/index.mjs')).href
  )) as typeof import('../../core/dist/index.mjs')

  const seenLiteralKeys: string[][] = []
  const badge: MessageFunction = (ctx, opts, operand) => {
    seenLiteralKeys.push([...ctx.literalOptionKeys])
    const tone = typeof opts.tone === 'string' ? opts.tone : ''
    const label = `${String(operand)}:${tone}`
    return {
      type: 'badge',
      dir: 'ltr',
      value: label,
      toString: () => label,
      toParts: () => [{ type: 'badge', dir: 'ltr', locale: ctx.locale, value: label }],
    }
  }

  const t = createTranslate({
    locale: 'en',
    messages: messages as never,
    options: { functions: { badge }, bidiIsolation: 'none' },
  })

  assert.equal(t('inlineLit'), 'VIP:info')
  assert.deepEqual(t.parts('inlineLit'), [
    { type: 'badge', dir: 'ltr', locale: 'en', value: 'VIP:info' },
  ])
  assert.equal(t('localChain'), 'Tier: GOLD:warn')
  assert.deepEqual(t.parts('localChain'), [
    { type: 'text', value: 'Tier: ' },
    { type: 'badge', dir: 'ltr', locale: 'en', value: 'GOLD:warn' },
  ])
  assert.ok(seenLiteralKeys.every((keys) => keys.includes('tone')))
})
