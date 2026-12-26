import { existsSync } from "node:fs"
import { resolve } from "node:path"

import type { TestContext } from "vite-plus/test"
import { test } from "vite-plus/test"

import type { FormatterFunction, Message, Namespace } from "../dist/index.mjs"
import { NodeKind, translate } from "../dist/index.mjs"

const runTranslate = translate

const LOCALE = "uk-UA"
const BENCH_DIR = resolve(import.meta.dirname, "../bench")
const BENCH_OPTIONS = {
  warmupTime: 500,
  time: 2500,
  iterations: 1000,
} as const

const pluralRules = new Intl.PluralRules(LOCALE, { type: "cardinal" })
const numberFormat = new Intl.NumberFormat(LOCALE)

const formatters: FormatterFunction[] = [
  (_locale, value) => pluralRules.select(Number(value)),
  (_locale, value) => numberFormat.format(Number(value)),
  (_locale, value) => String(value).toUpperCase(),
  (_locale, value) => String(value).trim(),
]

const staticMessages: Message[] = [
  "Welcome back",
  "Settings saved",
  "Connection lost",
  "File uploaded",
  "Changes discarded",
  "Session expired",
  "Profile updated",
  "Action completed",
]

const variableMessage: Message = [
  [NodeKind.Variable, "greeting"],
  ", ",
  [NodeKind.Variable, "name"],
  "! You have ",
  [NodeKind.Variable, "count"],
  " unread messages.",
]

const formatMessage: Message = [
  [NodeKind.Format, "name", 2],
  " transferred ",
  [NodeKind.Format, "amount", 1],
  " (",
  [NodeKind.Format, "note", 3],
  ")",
]

const selectorMessage: Message = [
  [
    NodeKind.Selector,
    ["gender", ["count", 0]],
    [
      [
        ["female", "0"],
        ["She has no files, ", [NodeKind.Variable, "name"]],
      ],
      [
        ["female", "one"],
        ["She has ", [NodeKind.Variable, "count"], " file, ", [NodeKind.Variable, "name"]],
      ],
      [
        ["female", "*"],
        ["She has ", [NodeKind.Variable, "count"], " files, ", [NodeKind.Variable, "name"]],
      ],
      [
        ["male", "one"],
        ["He has ", [NodeKind.Variable, "count"], " file, ", [NodeKind.Variable, "name"]],
      ],
      [
        ["*", "one"],
        ["They have ", [NodeKind.Variable, "count"], " file, ", [NodeKind.Variable, "name"]],
      ],
      [
        ["*", "*"],
        [
          [
            NodeKind.Selector,
            ["role"],
            [
              [
                ["admin"],
                [
                  "Admin ",
                  [NodeKind.Variable, "name"],
                  ": ",
                  [NodeKind.Variable, "count"],
                  " files",
                ],
              ],
              [
                ["*"],
                [
                  "They have ",
                  [NodeKind.Variable, "count"],
                  " files, ",
                  [NodeKind.Variable, "name"],
                ],
              ],
            ],
          ],
        ],
      ],
    ],
  ],
]

const formats: Namespace[0] = [[0, { type: "cardinal" }], [1, { style: "decimal" }], [2], [3]]

const staticNamespaces = new Map<number, Namespace>([[0, [[], staticMessages]]])
const variableNamespaces = new Map<number, Namespace>([[0, [[], [variableMessage]]]])
const formatNamespaces = new Map<number, Namespace>([[0, [formats, [formatMessage]]]])
const selectorNamespaces = new Map<number, Namespace>([[0, [formats, [selectorMessage]]]])
const mixedNamespaces = new Map<number, Namespace>([
  [
    0,
    [
      formats,
      [
        staticMessages[0],
        variableMessage,
        formatMessage,
        selectorMessage,
        staticMessages[1],
        variableMessage,
        formatMessage,
        selectorMessage,
      ],
    ],
  ],
])

// 8 distinct object shapes so V8 sees realistic megamorphic property access on `vars`
const variableCases: Array<Record<string, unknown>> = [
  { greeting: "Hello", name: "Ivan", count: 1 },
  { name: "Olena", greeting: "Hi", count: 5, extra: true },
  { count: 12, greeting: "Welcome", name: "Taras", a: 1 },
  { greeting: "Hey", count: 0, name: "Kateryna", b: "x", c: 3 },
  { name: "Dmytro", count: 21, greeting: "Hello", d: 4 },
  { count: 3, name: "Sofia", greeting: "Hi", e: 5, f: 6 },
  { greeting: "Welcome", name: "Bohdan", count: 42, g: 7 },
  { name: "Iryna", greeting: "Hey", count: 2, h: 8, i: 9 },
]

const formatCases: Array<Record<string, unknown>> = [
  { name: "ivan", amount: 1250.5, note: "  invoice  " },
  { amount: 99, name: "olena", note: "  bonus ", extra: true },
  { note: " refund ", name: "taras", amount: 42_000, a: 1 },
  { name: "kateryna", note: " gift ", amount: 15.75, b: "x", c: 3 },
  { amount: 810, note: " order ", name: "dmytro", d: 4 },
  { note: " fee ", amount: 3.5, name: "sofia", e: 5, f: 6 },
  { name: "bohdan", amount: 100_000, note: " payout ", g: 7 },
  { amount: 500, name: "iryna", note: " tip ", h: 8, i: 9 },
]

const selectorCases: Array<Record<string, unknown>> = [
  { gender: "female", count: 0, name: "Olena", role: "user" },
  { count: 1, gender: "female", name: "Kateryna", role: "user", extra: true },
  { name: "Sofia", gender: "female", count: 5, role: "user", a: 1 },
  { gender: "male", name: "Ivan", count: 1, role: "user", b: "x", c: 3 },
  { role: "admin", gender: "male", count: 5, name: "Taras", d: 4 },
  { count: 21, role: "user", gender: "other", name: "Dmytro", e: 5, f: 6 },
  { name: "Bohdan", role: "admin", count: 42, gender: "other", g: 7 },
  { gender: "other", count: 2, role: "user", name: "Iryna", h: 8, i: 9 },
]

const mixedCases: Array<{ key: number; vars?: Record<string, unknown> }> = [
  { key: 0 },
  { key: 1, vars: variableCases[0] },
  { key: 2, vars: formatCases[0] },
  { key: 3, vars: selectorCases[0] },
  { key: 4 },
  { key: 5, vars: variableCases[3] },
  { key: 6, vars: formatCases[4] },
  { key: 7, vars: selectorCases[4] },
]

let _sink = 0

const consume = (value: string) => {
  // indexOf("\0") prevents DCE and forces V8 to flatten ConsString trees from `+=`
  _sink ^= value.indexOf("\0")
}

const runBench = async (bench: TestContext["bench"], name: string, fn: () => void) => {
  const baselinePath = resolve(BENCH_DIR, `${name}.json`)

  if (process.env.VITE_WRITE_BENCH || !existsSync(baselinePath)) {
    await bench("baseline", { writeResult: baselinePath }, fn).run(BENCH_OPTIONS)
    return
  }

  await bench.compare(bench.from("baseline", baselinePath), bench("current", fn), BENCH_OPTIONS)
}

test("translate: static message", async ({ bench }) => {
  let idx = 0

  await runBench(bench, "translate-static", () => {
    consume(runTranslate(staticNamespaces, idx++ & 7, LOCALE, formatters))
  })
})

test("translate: variables (megamorphic vars)", async ({ bench }) => {
  let idx = 0

  await runBench(bench, "translate-vars", () => {
    consume(runTranslate(variableNamespaces, 0, LOCALE, formatters, variableCases[idx++ & 7]))
  })
})

test("translate: formatters (megamorphic vars)", async ({ bench }) => {
  let idx = 0

  await runBench(bench, "translate-format", () => {
    consume(runTranslate(formatNamespaces, 0, LOCALE, formatters, formatCases[idx++ & 7]))
  })
})

test("translate: selector (nested + megamorphic vars)", async ({ bench }) => {
  let idx = 0

  await runBench(bench, "translate-selector", () => {
    consume(runTranslate(selectorNamespaces, 0, LOCALE, formatters, selectorCases[idx++ & 7]))
  })
})

test("translate: mixed workload", async ({ bench }) => {
  let idx = 0

  await runBench(bench, "translate-mixed", () => {
    const entry = mixedCases[idx++ & 7]
    consume(runTranslate(mixedNamespaces, entry.key, LOCALE, formatters, entry.vars))
  })
})
