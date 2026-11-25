// Shared React helper for the react chunk scripts (server rendering, no DOM).
import { createRequire } from 'node:module'
import * as core from '../../../packages/core/dist/index.mjs'
import { compileMessages } from '../../../packages/generator/dist/index.mjs'
import { compileBundle } from './lib.mjs'

const requireFromReact = createRequire(new URL('../../../packages/react/package.json', import.meta.url))
const reactDomServer = await import(requireFromReact.resolve('react-dom/server'))
const reactModule = await import('../../../packages/react/dist/index.mjs')
const reactServer = await import('../../../packages/react/dist/server.mjs')

export const React = await import(requireFromReact.resolve('react'))
export const createElement = React.createElement
export const { renderToString } = reactDomServer
export const {
  KanjouReactError,
  TranslateContext,
  TranslateProvider,
  formatRich,
  useTranslate,
} = reactModule
export const { defineTranslate } = reactServer

export function compiled(messages) {
  return compileBundle(compileMessages, core, messages)
}

export function render(element) {
  const errors = []
  const originalError = console.error
  const originalWarn = console.warn
  console.error = (...args) => errors.push(args.map(String).join(' '))
  console.warn = (...args) => errors.push(args.map(String).join(' '))
  try {
    const html = renderToString(element)
    return { html, error: null, errors }
  } catch (error) {
    return { html: null, error, errors }
  } finally {
    console.error = originalError
    console.warn = originalWarn
  }
}

/** Render a child component that receives the translate function. */
export function renderWithTranslate(props, child) {
  return render(
    createElement(TranslateProvider, props, createElement(child, null)),
  )
}
