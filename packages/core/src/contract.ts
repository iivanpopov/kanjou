export const NodeKind = {
  Variable: 0,
  Format: 1,
  Selector: 2,
} as const
export type NodeKind = (typeof NodeKind)[keyof typeof NodeKind]

export type VariableNode = [kind: typeof NodeKind.Variable, variable: string]

export type FormatNode = [kind: typeof NodeKind.Format, variable: string, formatIndex: number]

export type SelectorInput = string | [variable: string, formatIndex: number]
export type SelectorVariant = [keys: string[], pattern: Node[]]
export type SelectorNode = [
  kind: typeof NodeKind.Selector,
  selectors: SelectorInput[],
  variants: SelectorVariant[],
]

export type Node = string | VariableNode | FormatNode | SelectorNode
export type Message = string | Node[]
export type Format = [fnIndex: number, options?: Record<string, unknown>]

export type Namespace = [formats: Format[], messages: Message[]]

export type FormatterFunction = (
  locale: string,
  value: unknown,
  options?: Record<string, unknown>,
) => string
