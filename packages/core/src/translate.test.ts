import { expect, it, vi } from "vite-plus/test"

import type { Format, FormatterFunction, Message, Namespace } from "./contract"
import { NodeKind } from "./contract"
import { translate } from "./translate"

const LOCALE = "uk-UA"
const KEY = 0

const createNamespaces = (message: Message, formats: Format[] = []) =>
  new Map<number, Namespace>([[0, [formats, [message]]]])

it("Should translate message", () => {
  const namespaces = createNamespaces("message")

  expect(translate(namespaces, KEY, LOCALE, [])).toBe("message")
})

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
  expect(plural).toHaveBeenCalledWith(LOCALE, 21, options)
})
