// medium/react — BUG-react-2,21. Run: node bugs/repro/medium-react.mjs
import { assert, assertEqual, cleanupOnExit, run } from './lib.mjs'
import {
  React,
  TranslateProvider,
  compiled,
  createElement,
  render,
  renderWithTranslate,
  useTranslate,
} from './react-common.mjs'

cleanupOnExit()

function checkMarkupOptionsAsProps() {
  const messages = compiled({ styled: '{#span style=|color:red|}Hi{/span}' })
  function Child() {
    const t = useTranslate()
    return createElement('div', null, t.rich('styled', {}, { components: { span: 'span' } }))
  }
  const { error } = render(createElement(TranslateProvider, { locale: 'en', messages }, createElement(Child)))
  assert(error, 'the style-string markup unexpectedly rendered')
  assert(
    /style.*prop expects a mapping|style/i.test(error.message),
    `unexpected error: ${error.message}`,
  )
}

function countedCatalog(size) {
  const source = {}
  for (let i = 0; i < size; i++) source[`key${i}`] = `message ${i}`
  const counts = { ownKeys: 0, get: 0 }
  const proxy = new Proxy(source, {
    ownKeys(target) {
      counts.ownKeys++
      return Reflect.ownKeys(target)
    },
    get(target, key, receiver) {
      counts.get++
      return Reflect.get(target, key, receiver)
    },
  })
  return { proxy, counts }
}

function renderNested(depth, messages) {
  // Build the tree inside-out so each provider is nested in the previous one.
  let tree = createElement('div', null, 'x')
  for (let i = 0; i < depth; i++) tree = createElement(TranslateProvider, { locale: 'en', messages }, tree)
  return render(tree)
}

function checkNestedCatalogCopies() {
  const size = 400
  const flat = countedCatalog(size)
  renderNested(2, flat.proxy)
  const baseline = flat.counts.get
  assert(baseline >= size, `a single provider read only ${baseline} keys`)

  const nested = countedCatalog(size)
  renderNested(6, nested.proxy)
  assert(
    nested.counts.get >= baseline + size * 3,
    `nested providers read ${nested.counts.get} keys (single level: ${baseline}); the catalog was not copied per level`,
  )
  assertEqual(nested.counts.ownKeys >= 5, true, 'the catalog was not enumerated once per level')
}

await run([
  { id: 'BUG-react-2', title: 'MF2 markup options are spread into React props', check: checkMarkupOptionsAsProps },
  { id: 'BUG-react-21', title: 'nested providers clone the whole inherited catalog', check: checkNestedCatalogCopies },
])
