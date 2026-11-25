// high/mf2 — BUG-mf2-1. Run: node bugs/repro/high-mf2.mjs
import { diverge } from './mf2-common.mjs'
import { run } from './lib.mjs'

function checkNumberLikeOptions() {
  diverge(
    'currency operand options',
    '{$n :currency}',
    { n: { valueOf: () => 42, options: { currency: 'EUR' } } },
    { kanjou: { throws: /Currency code is required/ }, ref: '€42.00' },
  )
  diverge(
    'unit operand options',
    '{$n :unit}',
    { n: { valueOf: () => 5, options: { unit: 'kilometer' } } },
    { kanjou: { throws: /Invalid unit argument/ }, ref: '5 km' },
  )
  diverge(
    'number operand options',
    '{$n :number}',
    { n: { valueOf: () => 1.2345, options: { maximumFractionDigits: 2 } } },
    { kanjou: '1.235', ref: '1.23' },
  )
  diverge(
    'integer operand options',
    '{$n :integer}',
    { n: { valueOf: () => 1234, options: { useGrouping: false } } },
    { kanjou: '1,234', ref: '1234' },
  )
  diverge(
    'percent operand options',
    '{$n :percent}',
    { n: { valueOf: () => 0.4267, options: { maximumFractionDigits: 1 } } },
    { kanjou: '43%', ref: '42.7%' },
  )
  diverge(
    'signDisplay operand options',
    '{$n :number}',
    { n: { valueOf: () => 5, options: { signDisplay: 'always' } } },
    { kanjou: '5', ref: '+5' },
  )
}

await run([
  { id: 'BUG-mf2-1', title: "number-like functions ignore the operand's MF2 options", check: checkNumberLikeOptions },
])
