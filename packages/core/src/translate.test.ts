import { expect, it, vi } from "vite-plus/test"

import type { Format, FormatterFunction, Message, Namespace } from "./contract"
import { NodeKind } from "./contract"
import { KanjouError } from "./error"
import { translate } from "./translate"

const LOCALE = "uk-UA"
const KEY = 0

const createNamespaces = (message: Message, formats: Format[] = [], namespaceId = 0) =>
  new Map<number, Namespace>([[namespaceId, [formats, [message]]]])

// 1. Default
it("Should translate message", () => {
  const namespaces = createNamespaces("message")

  expect(translate(namespaces, KEY, LOCALE, [])).toBe("message")
})

it("Should translate message from a non-zero namespace and message index", () => {
  const namespaces = new Map<number, Namespace>([[2, [[], ["first", "second"]]]])
  const key = (2 << 16) | 1

  expect(translate(namespaces, key, LOCALE, [])).toBe("second")
})

// 2. Inputs and variants
it("Should translate message with variables", () => {
  const namespaces = createNamespaces([
    [NodeKind.Variable, "greeting"],
    ", ",
    [NodeKind.Variable, "name"],
    "!",
  ])

  expect(translate(namespaces, KEY, LOCALE, [], { greeting: "Welcome", name: "Ivan" })).toBe(
    "Welcome, Ivan!",
  )
})

it("Should stringify missing variable as undefined", () => {
  const namespaces = createNamespaces(["Hello, ", [NodeKind.Variable, "name"]])

  expect(translate(namespaces, KEY, LOCALE, [])).toBe("Hello, undefined")
})

it("Should translate message with variable formatters", () => {
  const formatter = vi.fn<FormatterFunction>((_, value) => String(value))
  const options = { style: "currency" }
  const namespaces = createNamespaces(
    [[NodeKind.Variable, "name"], " has ", [NodeKind.Format, "count", 0], " apple(s)"],
    [[0, options]],
  )

  const translated = translate(namespaces, KEY, LOCALE, [formatter], { name: "Ivan", count: 5 })

  expect(formatter).toHaveBeenCalledExactlyOnceWith(LOCALE, 5, options)
  expect(translated).toBe("Ivan has 5 apple(s)")
})

it("Should pass undefined options to formatter when omitted", () => {
  const formatter = vi.fn<FormatterFunction>((_, value) => String(value).toUpperCase())
  const namespaces = createNamespaces([[NodeKind.Format, "name", 0]], [[0]])

  const translated = translate(namespaces, KEY, LOCALE, [formatter], { name: "ivan" })

  expect(formatter).toHaveBeenCalledOnce()
  expect(formatter.mock.calls[0][0]).toBe(LOCALE)
  expect(formatter.mock.calls[0][1]).toBe("ivan")
  expect(formatter.mock.calls[0][2]).toBeUndefined()
  expect(translated).toBe("IVAN")
})

// 3. Behavior
it("Should translate message with 2-key selector", () => {
  const plural = vi.fn<FormatterFunction>((locale, value, options) =>
    new Intl.PluralRules(locale, options).select(Number(value)),
  )
  const options = { type: "cardinal" }
  const namespaces = createNamespaces(
    [
      [
        NodeKind.Selector,
        ["gender", ["count", 0]],
        [
          [["female", "0"], ["She has no apples"]],
          [
            ["female", "*"],
            ["She has ", [NodeKind.Variable, "count"], " apples"],
          ],
          [
            ["male", "one"],
            ["He has ", [NodeKind.Variable, "count"], " apple"],
          ],
          [
            ["*", "one"],
            ["They have ", [NodeKind.Variable, "count"], " apple"],
          ],
          [
            ["*", "*"],
            ["They have ", [NodeKind.Variable, "count"], " apples"],
          ],
        ],
      ],
    ],
    [[0, options]],
  )

  expect(translate(namespaces, KEY, LOCALE, [plural], { gender: "female", count: 0 })).toBe(
    "She has no apples",
  )
  expect(translate(namespaces, KEY, LOCALE, [plural], { gender: "female", count: 1 })).toBe(
    "She has 1 apples",
  )
  expect(translate(namespaces, KEY, LOCALE, [plural], { gender: "male", count: 1 })).toBe(
    "He has 1 apple",
  )
  expect(translate(namespaces, KEY, LOCALE, [plural], { gender: "male", count: 5 })).toBe(
    "They have 5 apples",
  )
  expect(translate(namespaces, KEY, LOCALE, [plural], { gender: "other", count: 21 })).toBe(
    "They have 21 apple",
  )
  expect(plural).toHaveBeenLastCalledWith(LOCALE, 21, options)
})

it("Should match wildcard selector when variable is undefined", () => {
  const formatter = vi.fn<FormatterFunction>((_, value) => String(value))
  const namespaces = createNamespaces(
    [
      [
        NodeKind.Selector,
        [["count", 0]],
        [
          [["one"], ["one"]],
          [["*"], ["fallback"]],
        ],
      ],
    ],
    [[0]],
  )

  expect(translate(namespaces, KEY, LOCALE, [formatter])).toBe("fallback")
  expect(formatter).not.toHaveBeenCalled()
})

it("Should translate nested selector variants", () => {
  const namespaces = createNamespaces([
    [
      NodeKind.Selector,
      ["role"],
      [
        [
          ["admin"],
          [
            [
              NodeKind.Selector,
              ["active"],
              [
                [["true"], ["active admin"]],
                [["*"], ["inactive admin"]],
              ],
            ],
          ],
        ],
        [["*"], ["user"]],
      ],
    ],
  ])

  expect(translate(namespaces, KEY, LOCALE, [], { role: "admin", active: true })).toBe(
    "active admin",
  )
  expect(translate(namespaces, KEY, LOCALE, [], { role: "admin", active: false })).toBe(
    "inactive admin",
  )
})

it("Should return empty string when no selector variant matches", () => {
  const namespaces = createNamespaces([[NodeKind.Selector, ["role"], [[["admin"], ["Admin"]]]]])

  expect(translate(namespaces, KEY, LOCALE, [], { role: "guest" })).toBe("")
})

// 4. Errors and cleanup
it("Should throw KanjouError when namespace does not exist", () => {
  const namespaces = createNamespaces("message")
  const missingKey = 3 << 16

  expect(() => translate(namespaces, missingKey, LOCALE, [])).toThrow(KanjouError)
  expect(() => translate(namespaces, missingKey, LOCALE, [])).toThrow("Namespace 3 does not exist")
})
