import type { Format, FormatterFunction, Namespace, Node } from "./contract"
import { NodeKind } from "./contract"
import { KanjouError } from "./error"

const MESSAGE_INDEX_MASK = (1 << 16) - 1

export const translate = (
  namespaces: Map<number, Namespace>,
  key: number,
  locale: string,
  functions: FormatterFunction[],
  vars?: Record<string, unknown>,
) => {
  const ns = key >>> 16
  const namespace = namespaces.get(ns)
  if (!namespace) throw new KanjouError(`Namespace ${ns} does not exist`)

  const message = namespace[1][key & MESSAGE_INDEX_MASK]
  if (typeof message === "string") return message

  return evaluate(message, namespace[0], locale, functions, vars)
}

const evaluate = (
  nodes: Node[],
  formats: Format[],
  locale: string,
  functions: FormatterFunction[],
  vars?: Record<string, unknown>,
) => {
  let translated = ""

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]

    if (typeof node === "string") {
      translated += node
    } else if (node[0] === NodeKind.Variable) {
      translated += String(vars?.[node[1]])
    } else if (node[0] === NodeKind.Format) {
      const format = formats[node[2]]
      translated += functions[format[0]](locale, vars?.[node[1]], format[1])
    } else if (node[0] === NodeKind.Selector) {
      const selectors = node[1]
      const variants = node[2]
      const values: Array<string | undefined> = []

      for (let j = 0; j < selectors.length; j++) {
        const selector = selectors[j]
        const isString = typeof selector === "string"
        const raw = vars?.[isString ? selector : selector[0]]

        if (raw === undefined) {
          values.push(undefined, undefined)
        } else {
          const format = isString ? undefined : formats[selector[1]]
          // oxlint-disable-next-line typescript/no-base-to-string -- selector keys match stringified runtime values
          values.push(String(raw), format && functions[format[0]](locale, raw, format[1]))
        }
      }

      for (let j = 0; j < variants.length; j++) {
        const keys = variants[j][0]
        let k = 0

        for (; k < keys.length; k++) {
          const key = keys[k]
          if (key !== "*" && key !== values[k * 2] && key !== values[k * 2 + 1]) break
        }

        if (k === keys.length) {
          translated += evaluate(variants[j][1], formats, locale, functions, vars)
          break
        }
      }
    }
  }

  return translated
}
