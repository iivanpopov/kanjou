import { LRUCache } from './lru'

export const NodeKind = {
  Variable: 0,
  Formatter: 1,
  Selector: 2,
  Markup: 3,
} as const
export type NodeKind = (typeof NodeKind)[keyof typeof NodeKind]

export type VariableNode = [kind: typeof NodeKind.Variable, variable: string]

export type FormatterNode = [
  kind: typeof NodeKind.Formatter,
  variable: string,
  hoistedFormatterID: number,
]

export type SelectorInput = string | [variable: string, hoistedFormatterID: number]
export type SelectorVariant = [keys: string[], patterns: Node[]]
export type SelectorNode = [
  kind: typeof NodeKind.Selector,
  inputs: SelectorInput[],
  variants: SelectorVariant[],
]

export type MarkupNode =
  | [kind: typeof NodeKind.Markup, tag: string]
  | [kind: typeof NodeKind.Markup, tag: string, props: Record<string, any> | null]
  | [kind: typeof NodeKind.Markup, tag: string, props: Record<string, any> | null, children: Node[]]

export type Node = string | VariableNode | FormatterNode | SelectorNode | MarkupNode
export type Message = string | Node[]
export type Formatter = [formatterID: number, options: Record<string, any>]

export type Namespace = [Formatter[], Message[]]

export class Generator {
  cache = new LRUCache<string, Message>()

  generateNamespace = (_messages: Record<string, string>): Namespace => {
    const formatters: Formatter[] = []
    const compiledMessages: Message[] = []

    return [formatters, compiledMessages]
  }
}
