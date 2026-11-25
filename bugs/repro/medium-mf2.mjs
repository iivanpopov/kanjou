// medium/mf2 — BUG-mf2-2,3,4,5,12. Run: node bugs/repro/medium-mf2.mjs
process.env.TZ = 'UTC'
import { diverge } from './mf2-common.mjs'
import { run } from './lib.mjs'

function checkDateTimeOperandOptions() {
  const d = new Date('2020-03-05T13:45:00Z')
  diverge(
    'timeZone operand option',
    '{$d :time}',
    { d: { valueOf: () => d, options: { timeZone: 'America/New_York' } } },
    { kanjou: '1:45 PM', ref: '8:45 AM' },
  )
  diverge(
    'calendar operand option',
    '{$d :date}',
    { d: { valueOf: () => d, options: { calendar: 'buddhist' } } },
    { kanjou: 'Mar 5, 2020', ref: 'Mar 5, 2563 BE' },
  )
  diverge(
    'hour12 operand option',
    '{$d :datetime}',
    { d: { valueOf: () => d, options: { hour12: false } } },
    { kanjou: 'Mar 5, 2020, 1:45 PM', ref: 'Mar 5, 2020, 13:45' },
  )
  diverge(
    'timeZone=input operand option',
    '{$d :time timeZone=input}',
    { d: { valueOf: () => d, options: { timeZone: 'America/New_York' } } },
    { kanjou: '1:45 PM', ref: '8:45 AM' },
  )
}

function checkStringNull() {
  diverge('string null', '{$n :string}', { n: null }, { kanjou: '', ref: 'null' })
  diverge(
    'null string selector',
    '.input {$s :string}\n.match $s\n|null| {{null-key}}\n|| {{empty-key}}\n* {{fallback}}',
    { s: null },
    { kanjou: 'empty-key', ref: 'null-key' },
  )
}

function checkNaN() {
  diverge('number NaN', '{$n :number}', { n: Number.NaN }, { kanjou: '{$n}', ref: 'NaN' })
  diverge('integer NaN', '{$n :integer}', { n: Number.NaN }, { kanjou: '{$n}', ref: 'NaN' })
  diverge('percent NaN', '{$n :percent}', { n: Number.NaN }, { kanjou: '{$n}', ref: 'NaN%' })
  diverge('currency NaN', '{$n :currency currency=USD}', { n: Number.NaN }, { kanjou: '{$n}', ref: '$NaN' })
  diverge('unannotated NaN', '{$n}', { n: Number.NaN }, { kanjou: '{$n}', ref: 'NaN' })
}

function checkDottedLongestPrefix() {
  diverge('dotted key', '{$a.b.c}', { a: { 'b.c': 'LONG' } }, { kanjou: '{$a.b.c}', ref: 'LONG' })
  diverge('dotted prefix', '{$a.b.c}', { 'a.b': { c: 'MID' } }, { kanjou: '{$a.b.c}', ref: 'MID' })
}

function checkReannotationOptions() {
  diverge(
    'integer re-annotated as currency',
    '.input {$n :integer}\n{{{$n :currency currency=USD}}}',
    { n: 1234.5678 },
    { kanjou: '$1,235.00', ref: '$1,235' },
  )
  diverge(
    'integer re-annotated as currency (de)',
    '.input {$n :integer}\n{{{$n :currency currency=EUR}}}',
    { n: 1234.5678 },
    { kanjou: '1.235,00\u00a0€', ref: '1.235\u00a0€' },
    { locale: 'de' },
  )
}

await run([
  { id: 'BUG-mf2-2', title: "date/time functions ignore the operand's timeZone/calendar/hour12", check: checkDateTimeOperandOptions },
  { id: 'BUG-mf2-3', title: ':string renders null as "" and string selectors match the empty key', check: checkStringNull },
  { id: 'BUG-mf2-4', title: 'NaN is treated as a missing numeric operand', check: checkNaN },
  { id: 'BUG-mf2-5', title: 'dotted variable references do not implement longest-prefix resolution', check: checkDottedLongestPrefix },
  { id: 'BUG-mf2-12', title: 're-annotation inherits the declared option bag instead of the effective one', check: checkReannotationOptions },
])
