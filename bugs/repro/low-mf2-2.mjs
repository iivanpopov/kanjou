// low/mf2 (chunk 2)
import { diverge } from './mf2-common.mjs'
import { run } from './lib.mjs'

function checkDottedShadowing() {
  diverge(
    'local shadows a dotted root',
    '.local $y = {$x}\n{{{$y.z}}}',
    { x: 'LOCAL', y: { z: 'INPUT' } },
    { kanjou: 'INPUT', ref: '{$y.z}' },
  )
  diverge(
    'input declaration shadows a dotted root',
    '.input {$y :number}\n{{{$y.z}}}',
    { y: { z: 'INPUT' } },
    { kanjou: 'INPUT', ref: '{$y.z}' },
  )
  diverge(
    'dotted declaration prefix',
    '.local $a.b = {$x}\n{{{$a.b.c}}}',
    { x: { c: 'VIA-LOCAL' }, a: { b: { c: 'VIA-INPUT' } } },
    { kanjou: 'VIA-INPUT', ref: '{$a.b.c}' },
  )
  diverge(
    'shadowed dotted selector',
    '.local $y = {$x}\n.local $s = {$y.z :string}\n.match $s\n|INPUT| {{INPUT-VARIANT}}\n* {{FB}}',
    { x: 'LOCAL', y: { z: 'INPUT' } },
    { kanjou: 'INPUT-VARIANT', ref: 'FB' },
  )
}

function checkMissingRequiredOptions() {
  diverge(
    'currency without currency option',
    '{$n :currency}',
    { n: 42 },
    { kanjou: { throws: /Currency code is required/ }, ref: '{$n}' },
    { locale: 'de' },
  )
  diverge(
    'unit without unit option',
    '{$n :unit}',
    { n: 5 },
    { kanjou: { throws: /Invalid unit argument/ }, ref: '{$n}' },
  )
  diverge(
    'currency through .input',
    '.input {$n :currency}\n{{{$n}}}',
    { n: 42 },
    { kanjou: { throws: /Currency code is required/ }, ref: '{$n}' },
  )
}

await run([
  { id: 'BUG-mf2-18', title: 'dotted references ignore declaration shadowing', check: checkDottedShadowing },
  { id: 'BUG-mf2-19', title: ':currency/:unit without a required option throw on every render', check: checkMissingRequiredOptions },
])
