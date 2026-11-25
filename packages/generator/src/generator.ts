import type { Model } from 'messageformat'
import type { Options as PrettierOptions } from 'prettier'

import { parseMessage, validate, visit } from 'messageformat'
import fs from 'node:fs/promises'
import path from 'node:path'
import prettier from 'prettier'

import type { Config, KanjouTarget } from './config'

import { compileMessage, createConstantPool, createRuntimeImports } from './compiler'
import { KanjouMessageError } from './errors'
import {
  canonicalizeLocale,
  compareStrings,
  load,
  NAMESPACE_RE,
  readAllLocales,
  readLocaleWatchFiles,
} from './loader'

export interface TypeProperty {
  type: string
  name: string
}

export interface DtsStructure {
  locales: string[]
  namespaces: string[]
  messages: Record<string, TypeProperty[]>
  parts: Record<string, string[]>
}

export interface CompileResult {
  locale: string
  namespace?: string | undefined
  inputFile: string
  outputFile: string
}

export interface VirtualModule {
  code: string
  watchFiles: string[]
}

export interface CompileMessagesOptions {
  target?: KanjouTarget | undefined
}

export interface VirtualOptions {
  internal?: boolean | undefined
}

const SIMPLE_IDENT_RE = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/
const BUILTIN_FUNCTIONS = new Set([
  'string',
  'number',
  'integer',
  'offset',
  'currency',
  'percent',
  'unit',
  'date',
  'time',
  'datetime',
])

function formatObjectKey(key: string): string {
  if (key === '__proto__') return '["__proto__"]'
  if (SIMPLE_IDENT_RE.test(key)) return key
  return JSON.stringify(key)
}

export function compileMessages(
  messages: Readonly<Record<string, string>>,
  filePath = '<inline>',
  options?: CompileMessagesOptions,
): string {
  const runtimeModule = options?.target === 'react' ? '@kanjou/react' : '@kanjou/core'
  const entries: string[] = []
  const constants = createConstantPool()
  const runtimeImports = createRuntimeImports(runtimeModule)

  for (const [key, value] of Object.entries(messages)) {
    const ast = parseAndValidateMessage(value, filePath, key)
    entries.push(
      `${formatObjectKey(key)}:${compileMessage(ast, constants.hoist, runtimeImports.use)}`,
    )
  }

  return `${runtimeImports.emit()}${constants.emit()}export default {${entries.join(',')}}`
}

function parseAndValidateMessage(
  source: string,
  filePath: string,
  messageKey: string,
): Model.Message {
  try {
    const ast = parseMessage(source)
    validate(ast)
    return ast
  } catch (err) {
    throw new KanjouMessageError(
      `Invalid message "${messageKey}" in "${filePath}": ${err instanceof Error ? err.message : String(err)}`,
      filePath,
      messageKey,
      { cause: err },
    )
  }
}

interface BaseLocaleData {
  messages: Record<string, string>
  keyToFile: Map<string, string>
  locales: string[]
  namespaces: string[]
  watchFiles: string[]
}

export class Generator {
  constructor(public config: Config) {}

  async compile(): Promise<CompileResult[]> {
    const { localeFiles, localeNamespaces } = await readAllLocales(this.config.localesDir)

    const namespaceEntries = Object.entries(localeNamespaces)
      .sort(([a], [b]) => compareStrings(a, b))
      .flatMap(([locale, files]) => files.map((file) => ({ locale, file })))

    const [localeResults, namespaceResults] = await Promise.all([
      Promise.all(
        localeFiles.map(async (file): Promise<CompileResult> => {
          const messages = await load(file)
          const outputFile = await this.emitCompiled(file.name, messages, file.relative)
          return { locale: file.name, inputFile: file.relative, outputFile }
        }),
      ),
      Promise.all(
        namespaceEntries.map(async ({ locale, file }): Promise<CompileResult> => {
          const messages = await load(file)
          const outputFile = await this.emitCompiled(
            path.join(locale, file.name),
            messages,
            file.relative,
          )
          return {
            locale,
            namespace: file.name,
            inputFile: file.relative,
            outputFile,
          }
        }),
      ),
    ])

    return [...localeResults, ...namespaceResults]
  }

  async emitDts(): Promise<string[]> {
    if (this.config.dts === false) return []

    const base = await this.loadBaseLocaleData()
    if (!base) return []

    const dtsStructure = this.buildDtsStructure(
      base.messages,
      base.locales,
      base.namespaces,
      base.keyToFile,
    )
    const code = await this.dtsToString(dtsStructure)
    const outPath = path.join(this.config.dts.outDir, 'locales.kanjou.d.ts')

    const existing = await fs.readFile(outPath, 'utf-8').catch(() => undefined)
    if (existing !== code) {
      await this.writeFile(outPath, code)
    }
    return [outPath]
  }

  async emitVirtualDts(): Promise<string[]> {
    if (this.config.dts === false) return []

    const { layout, localeNamespaces } = await readAllLocales(this.config.localesDir)
    const targetModule = this.config.target === 'core' ? '@kanjou/core' : '@kanjou/react'
    const serializedModule = JSON.stringify(targetModule)
    const outPath = path.join(this.config.dts.outDir, 'virtual.kanjou.d.ts')

    let rawCode: string
    if (layout === 'flat') {
      rawCode = `declare module 'virtual:kanjou/locales' {
  const locales: Record<
    import(${serializedModule}).Locale,
    () => Promise<{ readonly default: Readonly<Record<string, import(${serializedModule}).Message>> }>
  >;
  export default locales;
}
`
    } else {
      const namespaces = Array.from(
        new Set(Object.values(localeNamespaces).flatMap((files) => files.map((file) => file.name))),
      ).sort(compareStrings)

      if (namespaces.length === 0) {
        rawCode = '// No kanjou namespaces discovered\n'
      } else {
        rawCode =
          namespaces
            .map(
              (ns) => `declare module ${JSON.stringify(`virtual:kanjou/namespace/${ns}`)} {
  const locales: Record<
    import(${serializedModule}).Locale,
    () => Promise<{ readonly default: Readonly<Record<string, import(${serializedModule}).Message>> }>
  >;
  export default locales;
}`,
            )
            .join('\n\n') + '\n'
      }
    }

    const code = await this.formatDtsCode(rawCode)
    const existing = await fs.readFile(outPath, 'utf-8').catch(() => undefined)
    if (existing !== code) {
      await this.writeFile(outPath, code)
    }
    return [outPath]
  }

  async virtual(
    target: 'locales' | `namespace/${string}` | (string & {}),
    options?: VirtualOptions,
  ): Promise<VirtualModule | null> {
    if (target === 'locales') return await this.virtualLocales()
    if (target.startsWith('namespace/')) {
      return await this.virtualNamespaceRoute(target.slice('namespace/'.length))
    }
    if (options?.internal && target.startsWith('__internal/locale/')) {
      return await this.virtualInternalLocale(target.slice('__internal/locale/'.length))
    }
    if (options?.internal && target.startsWith('__internal/namespace/')) {
      return await this.virtualInternalNamespace(target.slice('__internal/namespace/'.length))
    }
    return null
  }

  private async virtualLocales(): Promise<VirtualModule | null> {
    const { layout, localeFiles } = await readAllLocales(this.config.localesDir)
    if (layout !== 'flat') return null
    const locales = localeFiles.map((file) => file.name)
    return {
      code: this.virtualLocalesToString(locales),
      watchFiles: localeFiles.map((file) => file.absolute),
    }
  }

  private async virtualNamespaceRoute(namespaceName: string): Promise<VirtualModule | null> {
    if (!NAMESPACE_RE.test(namespaceName)) return null
    const { layout, locales, localeNamespaces } = await readAllLocales(this.config.localesDir)
    if (layout !== 'namespace') return null

    const matchingLocales: string[] = []
    const watchFiles: string[] = []
    for (const locale of locales) {
      const file = (localeNamespaces[locale] ?? []).find((entry) => entry.name === namespaceName)
      if (file) {
        matchingLocales.push(locale)
        watchFiles.push(file.absolute)
      }
    }

    if (matchingLocales.length === 0) return null

    const entries = matchingLocales.map(
      (locale) =>
        `  [${JSON.stringify(locale)}]: () => import(${JSON.stringify(`virtual:kanjou/__internal/namespace/${locale}/${namespaceName}`)})`,
    )
    return {
      code: `export default {\n${entries.join(',\n')}\n}`,
      watchFiles,
    }
  }

  private async virtualInternalLocale(localeRaw: string): Promise<VirtualModule | null> {
    let locale: string
    try {
      locale = canonicalizeLocale(localeRaw)
    } catch {
      return null
    }
    const { layout, localeFiles } = await readAllLocales(this.config.localesDir)
    if (layout !== 'flat') return null
    const localeFile = localeFiles.find((file) => file.name === locale)
    if (!localeFile) return null

    const messages = await load(localeFile)
    return {
      code: this.compileMessagesToCode(messages, localeFile.relative),
      watchFiles: [localeFile.absolute],
    }
  }

  private async virtualInternalNamespace(target: string): Promise<VirtualModule | null> {
    const slash = target.indexOf('/')
    if (slash === -1) return null
    const localeRaw = target.slice(0, slash)
    const namespaceRaw = target.slice(slash + 1)
    if (!NAMESPACE_RE.test(namespaceRaw)) return null

    let locale: string
    try {
      locale = canonicalizeLocale(localeRaw)
    } catch {
      return null
    }

    const { layout, localeNamespaces } = await readAllLocales(this.config.localesDir)
    if (layout !== 'namespace') return null
    const nsFile = (localeNamespaces[locale] ?? []).find((file) => file.name === namespaceRaw)
    if (!nsFile) return null

    const messages = await load(nsFile)
    return {
      code: this.compileMessagesToCode(messages, nsFile.relative),
      watchFiles: [nsFile.absolute],
    }
  }

  private async loadBaseLocaleData(): Promise<BaseLocaleData | null> {
    const [{ locales, localeFiles, localeNamespaces }, nestedWatchFiles] = await Promise.all([
      readAllLocales(this.config.localesDir),
      readLocaleWatchFiles(this.config.localesDir, this.config.baseLocale),
    ])

    const baseNamespaces = localeNamespaces[this.config.baseLocale] ?? []
    const namespaces = baseNamespaces.map((file) => file.name)
    const baseFile = localeFiles.find((file) => file.name === this.config.baseLocale)

    if (!baseFile && baseNamespaces.length === 0) return null

    const filesToLoad = baseFile ? [baseFile, ...baseNamespaces] : baseNamespaces
    const watchSet = new Set<string>(nestedWatchFiles)
    const loadedEntries = await Promise.all(
      filesToLoad.map(async (file) => {
        watchSet.add(file.absolute)
        return { file, messages: await load(file) }
      }),
    )

    const messages: Record<string, string> = Object.create(null)
    const keyToFile = new Map<string, string>()

    for (const { file, messages: fileMessages } of loadedEntries) {
      for (const [key, value] of Object.entries(fileMessages)) {
        messages[key] = value
        keyToFile.set(key, file.relative)
      }
    }

    return {
      messages,
      keyToFile,
      locales,
      namespaces,
      watchFiles: Array.from(watchSet),
    }
  }

  private compileMessagesToCode(messages: Record<string, string>, filePath: string): string {
    return compileMessages(messages, filePath, { target: this.config.target })
  }

  private async writeFile(filePath: string, content: string): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, content, 'utf-8')
  }

  private async emitCompiled(
    relativeName: string,
    messages: Record<string, string>,
    inputFilePath: string,
  ): Promise<string> {
    const code = this.compileMessagesToCode(messages, inputFilePath)
    const outPath = path.join(this.config.compile.outDir, `${relativeName}.mjs`)
    await this.writeFile(outPath, code)
    return outPath
  }

  private buildDtsStructure(
    messages: Record<string, string>,
    locales: string[],
    namespaces: string[],
    keyToFile?: ReadonlyMap<string, string>,
  ): DtsStructure {
    const dtsMessages: Record<string, TypeProperty[]> = Object.create(null)
    const dtsParts: Record<string, string[]> = Object.create(null)

    const resolveType = (functionRef?: { name: string }): string =>
      functionRef ? `{ __fn: ${JSON.stringify(functionRef.name)} }` : 'DefaultMessageValue'

    for (const [key, message] of Object.entries(messages)) {
      const filePath = keyToFile?.get(key) ?? this.config.baseLocale
      const ast = parseAndValidateMessage(message, filePath, key)
      const values = new Map<string, TypeProperty>()
      const locals = new Set<string>()
      const customFns = new Set<string>()

      const recordVariable = (name: string, functionRef?: { name: string }): void => {
        if (locals.has(name)) return
        const existing = values.get(name)
        if (!existing) {
          values.set(name, { type: resolveType(functionRef), name })
        } else if (functionRef && existing.type === 'DefaultMessageValue') {
          values.set(name, { type: resolveType(functionRef), name })
        }
      }

      visit(ast, {
        declaration(decl) {
          if (decl.type === 'local') {
            return () => {
              locals.add(decl.name)
            }
          }
          return undefined
        },
        expression(expr) {
          if (expr.functionRef && !BUILTIN_FUNCTIONS.has(expr.functionRef.name)) {
            customFns.add(expr.functionRef.name)
          }
          if (expr.arg?.type === 'variable') {
            recordVariable(expr.arg.name, expr.functionRef)
          }
        },
        value(val, context, position) {
          if (val.type === 'variable' && (position !== 'arg' || context === 'selector')) {
            recordVariable(val.name)
          }
        },
      })

      dtsMessages[key] = Array.from(values.values())
      if (customFns.size > 0) {
        dtsParts[key] = Array.from(customFns).sort(compareStrings)
      }
    }

    return {
      locales,
      namespaces,
      messages: dtsMessages,
      parts: dtsParts,
    }
  }

  private async formatDtsCode(code: string): Promise<string> {
    if (this.config.prettier === false) return code

    const prettierOptions: PrettierOptions = {
      parser: 'typescript',
      ...(typeof this.config.prettier === 'object' ? this.config.prettier : {}),
    }

    return await prettier.format(code, prettierOptions)
  }

  private async dtsToString(dts: DtsStructure): Promise<string> {
    const targetModule = this.config.target === 'core' ? '@kanjou/core' : '@kanjou/react'
    const serializedModule = JSON.stringify(targetModule)

    const localeType = dts.locales.length
      ? dts.locales.map((locale) => JSON.stringify(locale)).join(' | ')
      : 'never'

    const namespaceLine = dts.namespaces.length
      ? `namespace: ${dts.namespaces.map((ns) => JSON.stringify(ns)).join(' | ')};`
      : ''

    const messageProperties = Object.entries(dts.messages).map(([key, properties]) => {
      const propertiesString = properties
        .map((property) => {
          const propName = SIMPLE_IDENT_RE.test(property.name)
            ? property.name
            : JSON.stringify(property.name)
          return `${propName}: ${property.type}`
        })
        .join('; ')
      return `  ${JSON.stringify(key)}: { ${propertiesString} }`
    })

    const partsEntries = Object.entries(dts.parts).map(([key, fnNames]) => {
      const fnUnion = fnNames.map((fn) => JSON.stringify(fn)).join(' | ')
      return `  ${JSON.stringify(key)}: ${fnUnion}`
    })
    const partsBlock = partsEntries.length ? `parts: {\n${partsEntries.join('\n')}\n};` : ''

    const code = `
import type { DefaultMessageValue } from ${serializedModule};

declare module ${serializedModule} {
  export interface Register {
    locale: ${localeType};
    ${namespaceLine}
    messages: {
${messageProperties.join('\n')}
    };
    ${partsBlock}
  }
}
`

    return await this.formatDtsCode(code)
  }

  private virtualLocalesToString(locales: string[]): string {
    const entries = locales.map(
      (locale) =>
        `  [${JSON.stringify(locale)}]: () => import(${JSON.stringify(`virtual:kanjou/__internal/locale/${locale}`)})`,
    )
    return `export default {\n${entries.join(',\n')}\n}`
  }
}
