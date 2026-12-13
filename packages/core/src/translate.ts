import type { Formatter, Namespace, Node } from '@kanjou/generator'

import { KanjouError } from './error'

export type FormatterFunction = (
  locale: string,
  value: any,
  options?: Record<string, any>,
) => string

export const translate = (
  namespaces: Map<number, Namespace>,
  key: number,
  locale: string,
  functions: FormatterFunction[],
  vars?: Record<string, any>,
) => {
  const namespace = namespaces.get(key >>> 16)
  if (!namespace) throw new KanjouError(`Namespace ${key >>> 16} does not exist`)

  const message = namespace[1][key & 0xffff]
  if (typeof message === 'string') return message

  return evaluate(message, namespace[0], locale, functions, vars)
}

const evaluate = (
  nodes: Node[],
  formats: Formatter[],
  locale: string,
  functions: FormatterFunction[],
  vars?: Record<string, any>,
) => {
  let translated = ''

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]

    if (typeof node === 'string') translated += node
    if (node[0] === 0) translated += vars?.[node[1]]
    if (node[0] === 1) {
      const [id, options] = formats[node[2]]
      translated += functions[id](locale, vars?.[node[1]], options)
    }
    // if (node[0] === 2) {
    // const [inputs, variants] = formats[node[2]]
    // translated += functions[id](locale, vars?.[node[1]], options)
    // }
  }

  return translated
}
