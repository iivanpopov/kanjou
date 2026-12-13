import type { Formatter, Message, Namespace } from '@kanjou/generator'

import { NodeKind } from '@kanjou/generator'
import { expect, it, vi } from 'vite-plus/test'

import type { FormatterFunction } from './translate'

import { translate } from './translate'

const LOCALE = 'uk-UA'
const KEY = 0

const createNamespaces = (message: Message, formatters: Formatter[] = []) =>
  new Map<number, Namespace>([[0, [formatters, [message]]]])

it('Should translate message', () => {
  const namespaces = createNamespaces('message')

  expect(translate(namespaces, KEY, LOCALE, [])).toBe('message')
})

it('Should translate message with variables', () => {
  const namespaces = createNamespaces([
    [NodeKind.Variable, 'greeting'],
    ', ',
    [NodeKind.Variable, 'name'],
    '!',
  ])

  expect(translate(namespaces, KEY, LOCALE, [], { greeting: 'Welcome', name: 'Ivan' })).toBe(
    'Welcome, Ivan!',
  )
})

it('Should translate message with variable formatters', () => {
  const formatter = vi.fn<FormatterFunction>((_, value) => String(value))
  const options = { style: 'currency' }
  const namespaces = createNamespaces(
    [[NodeKind.Variable, 'name'], ' has ', [NodeKind.Formatter, 'count', 0], ' apple(s)'],
    [[0, options]],
  )

  const translated = translate(namespaces, KEY, LOCALE, [formatter], { name: 'Ivan', count: 5 })

  expect(formatter).toHaveBeenCalledExactlyOnceWith(LOCALE, 5, options)
  expect(translated).toBe('Ivan has 5 apple(s)')
})
