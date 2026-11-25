// low/mf2 (chunk 2)
import { diverge } from './mf2-common.mjs'
import { run } from './lib.mjs'

function checkBidiIsolation() {
  diverge(
    'RTL value in an LTR message',
    'Hello {$x}!',
    { x: '\u0645\u0631\u062d\u0628\u0627' },
    { kanjou: 'Hello \u0645\u0631\u062d\u0628\u0627!', ref: 'Hello \u2068\u0645\u0631\u062d\u0628\u0627\u2069!' },
    { bidiIsolation: 'default' },
  )
  diverge(
    'ASCII value in an LTR message',
    'Hello {$x}!',
    { x: 'World' },
    { kanjou: 'Hello World!', ref: 'Hello \u2068World\u2069!' },
    { bidiIsolation: 'default' },
  )
  diverge(
    'LTR value in an RTL message',
    '\u0645\u0631\u062d\u0628\u0627 {$x}!',
    { x: 'World' },
    { kanjou: '\u0645\u0631\u062d\u0628\u0627 World!', ref: '\u0645\u0631\u062d\u0628\u0627 \u2068World\u2069!' },
    { locale: 'ar', bidiIsolation: 'default' },
  )
  diverge(
    'fallback value',
    'Hello {$missing}!',
    {},
    { kanjou: 'Hello {$missing}!', ref: 'Hello \u2068{$missing}\u2069!' },
    { bidiIsolation: 'default' },
  )
}

await run([
  { id: 'BUG-mf2-20', title: 'no bidi isolation is ever emitted', check: checkBidiIsolation },
])
