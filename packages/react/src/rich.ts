import type { BidiDirection, BidiIsolation, MessagePart } from '@kanjou/core'
import type { ElementType, ReactNode } from 'react'

import { getLocaleDirection, isolateBidi } from '@kanjou/core'
import { createElement, Fragment } from 'react'

export interface FormatRichContextOptions {
  readonly locale?: string | undefined
  readonly dir?: BidiDirection | undefined
  readonly bidiIsolation?: BidiIsolation | undefined
}

function resolvePartDirection(part: MessagePart): BidiDirection | undefined {
  if ('dir' in part && part.dir !== undefined) return part.dir
  if ('locale' in part && typeof part.locale === 'string' && part.locale !== '') {
    return getLocaleDirection(part.locale)
  }
  return undefined
}

function toText(
  part: MessagePart,
  messageDir: BidiDirection,
  bidiIsolation?: BidiIsolation,
): string {
  let text = ''
  if ('parts' in part && Array.isArray(part.parts) && part.parts.length > 0) {
    for (const sub of part.parts) {
      if (sub.value !== null && sub.value !== undefined) {
        // oxlint-disable-next-line typescript/no-base-to-string
        text += String(sub.value)
      }
    }
  } else if ('value' in part && part.value !== null && part.value !== undefined) {
    // oxlint-disable-next-line typescript/no-base-to-string
    text = String(part.value)
  }

  if (part.type !== 'text' && part.type !== 'markup' && bidiIsolation !== 'none' && text !== '') {
    const partDir = resolvePartDirection(part)
    if (partDir !== undefined) {
      return isolateBidi(text, partDir, messageDir)
    }
  }
  return text
}

function toNode(nodes: ReactNode[]): ReactNode {
  if (nodes.length === 0) return null
  if (nodes.length === 1) return nodes[0]
  return createElement(Fragment, null, nodes)
}

export type Components = Record<string, ElementType>

function findComponent(
  name: string,
  components: readonly (Components | undefined)[],
): ElementType | undefined {
  const normalized = name.normalize('NFC')
  for (const c of components) {
    if (!c) continue
    if (Object.hasOwn(c, normalized) && c[normalized]) return c[normalized]
    for (const key of Object.keys(c)) {
      if (key.normalize('NFC') === normalized && c[key]) return c[key]
    }
  }
  return undefined
}

function consume(
  parts: readonly MessagePart[],
  index: number,
  openTag: string | undefined,
  components: readonly (Components | undefined)[],
  messageDir: BidiDirection,
  bidiIsolation?: BidiIsolation,
): [ReactNode[], number] {
  const nodes: ReactNode[] = []

  while (index < parts.length) {
    const part = parts[index]
    if (!part) break

    if (part.type === 'markup' && 'kind' in part) {
      const { kind, name } = part

      if (kind === 'close') {
        if (openTag !== undefined && name.normalize('NFC') === openTag.normalize('NFC')) {
          return [nodes, index + 1]
        }
        index++
        continue
      }

      const render = findComponent(name, components)

      if (kind === 'standalone') {
        if (render) {
          const props =
            typeof render !== 'string' && render !== Fragment && part.options !== undefined
              ? { options: part.options, key: index }
              : { key: index }
          nodes.push(createElement(render, props))
        }
        index++
        continue
      }

      const [children, next] = consume(
        parts,
        index + 1,
        name,
        components,
        messageDir,
        bidiIsolation,
      )

      const _children = toNode(children)
      const props =
        render && typeof render !== 'string' && render !== Fragment && part.options !== undefined
          ? { options: part.options, key: index }
          : { key: index }
      nodes.push(createElement(render ?? Fragment, props, _children))

      index = next
      continue
    }

    nodes.push(toText(part, messageDir, bidiIsolation))
    index++
  }

  return [nodes, index]
}

export function formatRich(
  parts: readonly MessagePart[],
  components: readonly (Components | undefined)[] = [],
  options?: FormatRichContextOptions,
): ReactNode {
  const messageDir = options?.dir ?? (options?.locale ? getLocaleDirection(options.locale) : 'ltr')
  const [nodes] = consume(parts, 0, undefined, components, messageDir, options?.bidiIsolation)
  return toNode(nodes)
}
