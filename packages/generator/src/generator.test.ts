import { expect, it } from 'vite-plus/test'

import { generateNamespace } from './generator'

it('Should generate namespace with variable node', () => {
  const messages = { key: 'message' }

  const namespace = generateNamespace(messages)

  expect(namespace).toEqual([[], ['message']])
})
