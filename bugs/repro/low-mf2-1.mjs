// low/mf2 (chunk 1) — BUG-mf2-6,7,8,9,10,13,14,15,16,17.
process.env.TZ = 'UTC'
import { diverge } from './mf2-common.mjs'
import { run } from './lib.mjs'

function checkDateAnnotatedAsNumber() {
  const d = new Date('2020-03-05T13:45:00Z')
  diverge(
    'date to number',
    '.input {$d :date}\n{{{$d :number}}}',
    { d },
    { kanjou: '1,583,415,900,000', ref: '{$d}' },
  )
  diverge(
    'date to integer',
    '.input {$d :date}\n{{{$d :integer}}}',
    { d },
    { kanjou: '1,583,415,900,000', ref: '{$d}' },
  )
  diverge(
    'date to percent',
    '.input {$d :date}\n{{{$d :percent}}}',
    { d },
    { kanjou: '158,341,590,000,000%', ref: '{$d}' },
  )
}

function checkLenientNumberParsing() {
  diverge('operand NBSP', '{$n :number}', { n: '\u00a05' }, { kanjou: '5', ref: '{$n}' })
  diverge('operand vertical tab', '{$n :number}', { n: '\u000b5' }, { kanjou: '5', ref: '{$n}' })
  diverge(
    'literal option with spaces',
    '{$n :number maximumFractionDigits=| 2 |}',
    { n: 1.2345 },
    { kanjou: '1.23', ref: '1.235' },
  )
  diverge(
    'float literal digit option',
    '{$n :number maximumFractionDigits=2.0}',
    { n: 1.2345 },
    { kanjou: '1.23', ref: '1.235' },
  )
  diverge(
    'boolean option value',
    '{$n :number maximumFractionDigits=$d}',
    { n: 1.2345, d: true },
    { kanjou: '1.2', ref: '1.235' },
  )
}

function checkDynamicSelectOption() {
  diverge(
    'dynamic select=exact',
    '.input {$n :number select=$s}\n.match $n\none {{one}}\nother {{other}}\n* {{fallback}}',
    { n: 1, s: 'exact' },
    { kanjou: 'one', ref: 'fallback' },
  )
  diverge(
    'dynamic invalid select',
    '.input {$n :number select=$s}\n.match $n\none {{one}}\nother {{other}}\n* {{fallback}}',
    { n: 1, s: 'bogus' },
    { kanjou: 'one', ref: 'fallback' },
  )
}

function checkOffsetSelect() {
  diverge(
    'offset select=ordinal',
    '.input {$n :offset add=0 select=ordinal}\n.match $n\ntwo {{TWO-ORDINAL}}\nother {{OTHER}}\n* {{FALLBACK}}',
    { n: 2 },
    { kanjou: 'TWO-ORDINAL', ref: 'OTHER' },
  )
  diverge(
    'offset select=exact',
    '.input {$n :offset add=0 select=exact}\n.match $n\none {{ONE}}\nother {{OTHER}}\n* {{FALLBACK}}',
    { n: 1 },
    { kanjou: 'FALLBACK', ref: 'ONE' },
  )
}

function checkStringDuckTyping() {
  diverge(
    ':string selector on {value}',
    '.input {$v :string}\n.match $v\n|foo| {{FOO-KEY}}\n|[object Object]| {{OBJECT-KEY}}\n* {{FALLBACK}}',
    { v: { value: 'foo' } },
    { kanjou: 'FOO-KEY', ref: 'OBJECT-KEY' },
  )
  diverge(
    ':string selector on {toParts}',
    '.input {$v :string}\n.match $v\n|bar| {{BAR-KEY}}\n|[object Object]| {{OBJECT-KEY}}\n* {{FALLBACK}}',
    { v: { toParts: () => [{ type: 'x', value: 'bar' }] } },
    { kanjou: 'BAR-KEY', ref: 'OBJECT-KEY' },
  )
  diverge(
    ':string formatting of {value}',
    '{$v :string}',
    { v: { value: 'foo' } },
    { kanjou: 'foo', ref: '[object Object]' },
  )
}

function checkFractionDigits() {
  diverge(
    'fractionDigits=auto with an explicit maximumFractionDigits',
    '{$n :currency currency=USD fractionDigits=auto maximumFractionDigits=1}',
    { n: 1.234 },
    { kanjou: '$1.2', ref: '$1.23' },
  )
  diverge(
    'fractionDigits=3 before maximumFractionDigits=1',
    '{$n :currency currency=USD fractionDigits=3 maximumFractionDigits=1}',
    { n: 1.234 },
    { kanjou: { throws: /maximumFractionDigits value is out of range/ }, ref: '$1.234' },
  )
  diverge(
    'fractionDigits=auto inherited from a declaration',
    '.input {$n :number maximumFractionDigits=1}\n.local $m = {$n :currency currency=USD fractionDigits=auto}\n{{{$m}}}',
    { n: 1.234 },
    { kanjou: '$1.2', ref: '$1.23' },
  )
}

function checkOptionValueConversion() {
  const d = new Date('2020-03-05T13:45:07Z')
  diverge(
    'date fields valueOf',
    '{$d :date fields=$f}',
    { d, f: { valueOf: () => 'weekday' } },
    { kanjou: 'Mar 5, 2020', ref: 'Thu' },
  )
  diverge(
    'date length toString',
    '{$d :date length=$l}',
    { d, l: { toString: () => 'long' } },
    { kanjou: 'Mar 5, 2020', ref: 'March 5, 2020' },
  )
  diverge(
    'time precision valueOf',
    '{$d :time precision=$p}',
    { d, p: { valueOf: () => 'second' } },
    { kanjou: '1:45 PM', ref: '1:45:07 PM' },
  )
  diverge(
    'time hour12 valueOf',
    '{$d :time hour12=$h}',
    { d, h: { valueOf: () => false } },
    { kanjou: '1:45 PM', ref: '13:45' },
  )
  diverge(
    'date calendar valueOf',
    '{$d :date calendar=$c}',
    { d, c: { valueOf: () => 'buddhist' } },
    { kanjou: { throws: /Invalid calendar/ }, ref: 'Mar 5, 2563 BE' },
  )
}

function checkNfcValueKeys() {
  const NFC = '\u00e9'
  const NFD = 'e\u0301'
  diverge(
    'NFD input key, NFC reference',
    `{$caf${NFC}}`,
    { [`caf${NFD}`]: 'NFD-VALUE' },
    { kanjou: `{$caf${NFC}}`, ref: 'NFD-VALUE' },
  )
  diverge(
    'NFD input key, :string',
    `{$caf${NFC} :string}`,
    { [`caf${NFD}`]: 'NFD-VALUE' },
    { kanjou: '', ref: 'NFD-VALUE' },
  )
  diverge(
    'NFD input key, :number',
    `{$caf${NFC} :number}`,
    { [`caf${NFD}`]: 5 },
    { kanjou: `{$caf${NFC}}`, ref: '5' },
  )
}

function checkLocalFallbackValues() {
  diverge(
    'string of a missing alias',
    '.local $a = {$missing}\n.local $s = {$a :string}\n{{{$s}}}',
    {},
    { kanjou: '', ref: '{$missing}' },
  )
  diverge(
    'string of a failed number alias',
    '.input {$n :number}\n.local $s = {$n :string}\n{{{$s}}}',
    { n: 'abc' },
    { kanjou: '{$s}', ref: '{$n}' },
  )
  diverge(
    'date of a failed number alias',
    '.local $v0 = {$n :number}\n.local $v1 = {$v0 :date}\n{{{$v1}}}',
    { n: '2020-01-02' },
    { kanjou: 'Jan 2, 2020', ref: '{$v1}' },
  )
}

function checkImplicitNumberResolution() {
  diverge(
    'unannotated alias to :string',
    '.local $v0 = {$n}\n{{{$v0 :string}}}',
    { n: 1234.5 },
    { kanjou: '1234.5', ref: '1,234.5' },
  )
  diverge(
    'unannotated alias to :string (large int)',
    '.local $v0 = {$n}\n{{{$v0 :string}}}',
    { n: 1234567 },
    { kanjou: '1234567', ref: '1,234,567' },
  )
  diverge(
    'unannotated alias selector',
    '.local $v0 = {$n}\n.local $s = {$v0 :string}\n.match $s\n|1,234.5| {{FORMATTED}}\n|1234.5| {{PLAIN}}\n* {{FALLBACK}}',
    { n: 1234.5 },
    { kanjou: 'PLAIN', ref: 'FORMATTED' },
  )
}

await run([
  { id: 'BUG-mf2-6', title: 'date-annotated values are formatted as numbers', check: checkDateAnnotatedAsNumber },
  { id: 'BUG-mf2-7', title: 'numeric operand and digit-option parsing accepts values MF2 rejects', check: checkLenientNumberParsing },
  { id: 'BUG-mf2-8', title: 'dynamic select option is dropped instead of disabling selection', check: checkDynamicSelectOption },
  { id: 'BUG-mf2-9', title: ':offset applies select, which MF2 ignores for selection', check: checkOffsetSelect },
  { id: 'BUG-mf2-10', title: ':string duck-types ordinary objects as MessageValues', check: checkStringDuckTyping },
  { id: 'BUG-mf2-13', title: ':currency fractionDigits does not override min/max fraction digits', check: checkFractionDigits },
  { id: 'BUG-mf2-14', title: 'option values are consumed raw instead of via asString/asBoolean', check: checkOptionValueConversion },
  { id: 'BUG-mf2-15', title: 'no NFC fallback for values-object keys', check: checkNfcValueKeys },
  { id: 'BUG-mf2-16', title: '.local declarations do not preserve MF2 fallback values', check: checkLocalFallbackValues },
  { id: 'BUG-mf2-17', title: 'unannotated aliases lose implicit :number resolution', check: checkImplicitNumberResolution },
])
