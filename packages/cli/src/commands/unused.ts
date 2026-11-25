import type {
  CallExpression,
  Identifier,
  Node,
  SourceFile,
  TemplateExpression,
} from 'typescript/unstable/ast'
import type {
  Checker,
  Project,
  Signature,
  Symbol as TsSymbol,
  Type,
} from 'typescript/unstable/sync'

import { compareStrings, getConfig, loadMergedLocale, readAllLocales } from '@kanjou/generator'
import consola from 'consola'
import { parse } from 'jsonc-parser'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import {
  isAsExpression,
  isCallExpression,
  isCallSignatureDeclaration,
  isFunctionDeclaration,
  isFunctionTypeNode,
  isIdentifier,
  isImportDeclaration,
  isImportSpecifier,
  isInterfaceDeclaration,
  isMethodSignatureDeclaration,
  isNamedImports,
  isNamespaceImport,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertySignatureDeclaration,
  isSatisfiesExpression,
  isSpreadElement,
  isStringLiteral,
  isTemplateExpression,
  isVariableDeclaration,
} from 'typescript/unstable/ast'
import { API, DiagnosticCategory, SymbolFlags } from 'typescript/unstable/sync'

import { createMissingBaseLocaleError, KanjouCliError } from '../errors.ts'

const KANJOU_MODULES = new Set(['@kanjou/react', '@kanjou/react/server', '@kanjou/core'])
const TRANSLATOR_FACTORIES = new Set(['useTranslate', 'createTranslate'])
const DEFINE_TRANSLATE = 'defineTranslate'
const FORMATTER_FUNCTIONS = new Set(['formatMessage', 'formatMessageParts'])

interface FileKanjouAliases {
  factories: Set<string>
  defineTranslates: Set<string>
  formatters: Set<string>
  namespaces: Set<string>
}

function collectFileKanjouAliases(file: SourceFile): FileKanjouAliases {
  const factories = new Set<string>()
  const defineTranslates = new Set<string>()
  const formatters = new Set<string>()
  const namespaces = new Set<string>()

  for (const stmt of file.statements) {
    if (!isImportDeclaration(stmt) || !stmt.importClause) continue
    if (!isStringLiteral(stmt.moduleSpecifier)) continue
    if (!KANJOU_MODULES.has(stmt.moduleSpecifier.text)) continue

    const bindings = stmt.importClause.namedBindings
    if (!bindings) continue

    if (isNamedImports(bindings)) {
      for (const spec of bindings.elements) {
        if (!isImportSpecifier(spec) || spec.isTypeOnly) continue
        const imported = spec.propertyName ?? spec.name
        if (!isIdentifier(imported) && !isStringLiteral(imported)) continue

        if (TRANSLATOR_FACTORIES.has(imported.text)) {
          factories.add(spec.name.text)
        } else if (imported.text === DEFINE_TRANSLATE) {
          defineTranslates.add(spec.name.text)
        } else if (FORMATTER_FUNCTIONS.has(imported.text)) {
          formatters.add(spec.name.text)
        }
      }
    } else if (isNamespaceImport(bindings)) {
      namespaces.add(bindings.name.text)
    }
  }

  return { factories, defineTranslates, formatters, namespaces }
}

function isNamedOrNamespaceCall(
  expr: Node,
  named: ReadonlySet<string>,
  namespaces: ReadonlySet<string>,
  exportNames: ReadonlySet<string>,
): boolean {
  const unwrapped = unwrapExpression(expr)
  if (isIdentifier(unwrapped)) {
    return named.has(unwrapped.text)
  }
  if (isPropertyAccessExpression(unwrapped) && isIdentifier(unwrapped.expression)) {
    return namespaces.has(unwrapped.expression.text) && exportNames.has(unwrapped.name.text)
  }
  return false
}

const KANJOU_TRANSLATE_INTERFACES = new Set(['Translate', 'TranslateParts', 'FormatRich'])

function isKanjouPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/')
  return (
    normalized.includes('/@kanjou/core/') ||
    normalized.includes('/@kanjou/react/') ||
    normalized.includes('/packages/core/') ||
    normalized.includes('/packages/react/')
  )
}

function isKanjouDeclaration(symbol: TsSymbol): boolean {
  return symbol.declarations.some((decl) => isKanjouPath(decl.path))
}

function classifyKanjouDeclarationNode(declNode: Node): number | null {
  if (isCallSignatureDeclaration(declNode)) {
    const parent = declNode.parent
    if (
      parent &&
      isInterfaceDeclaration(parent) &&
      KANJOU_TRANSLATE_INTERFACES.has(parent.name.text)
    ) {
      return 0
    }
    return null
  }

  if (isMethodSignatureDeclaration(declNode)) {
    if (
      isIdentifier(declNode.name) &&
      declNode.name.text === 'unsafe' &&
      declNode.parent &&
      isInterfaceDeclaration(declNode.parent) &&
      KANJOU_TRANSLATE_INTERFACES.has(declNode.parent.name.text)
    ) {
      return 0
    }
    return null
  }

  if (isFunctionTypeNode(declNode)) {
    const propNode = declNode.parent
    if (
      propNode &&
      isPropertySignatureDeclaration(propNode) &&
      isIdentifier(propNode.name) &&
      propNode.name.text === 'unsafe' &&
      propNode.parent &&
      isInterfaceDeclaration(propNode.parent) &&
      KANJOU_TRANSLATE_INTERFACES.has(propNode.parent.name.text)
    ) {
      return 0
    }
    return null
  }

  if (
    isFunctionDeclaration(declNode) &&
    declNode.name &&
    isIdentifier(declNode.name) &&
    FORMATTER_FUNCTIONS.has(declNode.name.text)
  ) {
    return 2
  }

  return null
}

function getIdParameterIndex(sig: Signature, defaultIndex: number): number {
  const params = sig.getParameters()
  for (let i = 0; i < params.length; i++) {
    if (params[i]?.name === 'id') {
      return i
    }
  }
  return defaultIndex
}

function extractKeyArgFromCall(call: CallExpression, keyIndex: number): Node | undefined {
  for (let i = 0; i <= keyIndex && i < call.arguments.length; i++) {
    const arg = call.arguments[i]
    if (arg && isSpreadElement(arg)) {
      return arg
    }
  }
  return call.arguments[keyIndex]
}

type SignatureResolution =
  | { kind: 'kanjou'; keyArg: Node | undefined }
  | { kind: 'non-kanjou' }
  | { kind: 'unresolved' }

function resolveKanjouCallBySignature(
  call: CallExpression,
  project: Project,
  checker: Checker,
  declCache: Map<string, number | null>,
): SignatureResolution {
  const sig = checker.getResolvedSignature(call)
  const decl = sig?.declaration
  if (!decl) {
    return { kind: 'unresolved' }
  }

  if (!isKanjouPath(decl.path)) {
    return { kind: 'non-kanjou' }
  }

  const cacheKey = `${decl.path}:${decl.index}`
  let defaultIndex = declCache.get(cacheKey)
  if (defaultIndex === undefined) {
    const declNode = decl.resolve(project)
    defaultIndex = declNode ? classifyKanjouDeclarationNode(declNode) : null
    declCache.set(cacheKey, defaultIndex)
  }

  if (defaultIndex === null) {
    return { kind: 'non-kanjou' }
  }

  const keyIndex = getIdParameterIndex(sig, defaultIndex)
  return {
    kind: 'kanjou',
    keyArg: extractKeyArgFromCall(call, keyIndex),
  }
}

function unwrapAliasedSymbol(symbol: TsSymbol, checker: Checker): TsSymbol {
  let current = symbol
  while (current.flags & SymbolFlags.Alias) {
    const target = checker.getAliasedSymbol(current)
    if (checker.isUnknownSymbol(target) || target.id === current.id) break
    current = target
  }
  return current
}

function intrinsicTypeToPattern(intrinsicName: string): string | null {
  switch (intrinsicName) {
    case 'string':
    case 'any':
    case 'unknown':
      return '.*'
    case 'number':
    case 'bigint':
      return '-?\\d+(?:\\.\\d+)?'
    case 'boolean':
      return '(?:true|false)'
    default:
      return null
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function unwrapExpression(node: Node): Node {
  let current = node
  while (
    isParenthesizedExpression(current) ||
    isAsExpression(current) ||
    isNonNullExpression(current) ||
    isSatisfiesExpression(current)
  ) {
    current = current.expression
  }
  return current
}

function unwrapTemplateFallback(node: Node): Node {
  let current = node
  while (
    isParenthesizedExpression(current) ||
    isNonNullExpression(current) ||
    isSatisfiesExpression(current)
  ) {
    current = current.expression
  }
  return current
}

function typeToPattern(type: Type, checker: Checker, visited = new Set<number>()): string | null {
  if (visited.has(type.id) || type.isErrorType()) return null
  visited.add(type.id)

  try {
    if (type.isStringLiteralType()) return escapeRegex(type.value)
    if (type.isNumberLiteralType() || type.isBigIntLiteralType() || type.isBooleanLiteralType()) {
      return escapeRegex(String(type.value))
    }

    if (type.isUnionType()) {
      const parts: string[] = []
      let hasUnbounded = false
      for (const member of type.getTypes()) {
        const part = typeToPattern(member, checker, visited)
        if (part === null) return null
        if (part === '.*') hasUnbounded = true
        parts.push(part)
      }
      if (parts.length === 0) return null
      if (hasUnbounded) return '.*'
      if (parts.length === 1) return parts[0] ?? null
      return `(?:${parts.join('|')})`
    }

    if (type.isIntersectionType()) {
      const parts: string[] = []
      for (const member of type.getTypes()) {
        const part = typeToPattern(member, checker, visited)
        if (part !== null) parts.push(part)
      }
      if (parts.length === 0) return null
      const constrained = parts.filter((part) => part !== '.*')
      if (constrained.length === 0) return '.*'
      return constrained[0] ?? null
    }

    if (type.isTemplateLiteralType()) {
      return templateToPattern(type.texts, type.getTypes(), checker, visited)
    }

    if (type.isTypeParameter()) {
      const constraint =
        checker.getConstraintOfTypeParameter(type) ?? checker.getBaseConstraintOfType(type)
      return constraint ? typeToPattern(constraint, checker, visited) : '.*'
    }

    if (type.isIntrinsicType()) {
      return intrinsicTypeToPattern(type.intrinsicName)
    }

    return null
  } finally {
    visited.delete(type.id)
  }
}

function templateToPattern(
  texts: readonly string[],
  spanTypes: readonly (Type | undefined)[],
  checker: Checker,
  visited = new Set<number>(),
): string | null {
  const hasStaticText = texts.some((text) => text.length > 0)
  let pattern = escapeRegex(texts[0] ?? '')
  let hasUnboundedSpan = false

  for (let i = 0; i < spanTypes.length; i++) {
    const spanType = spanTypes[i]
    const spanPattern = spanType ? typeToPattern(spanType, checker, visited) : null
    if (spanPattern === null) return null
    if (spanPattern === '.*') hasUnboundedSpan = true
    pattern += spanPattern
    pattern += escapeRegex(texts[i + 1] ?? '')
  }

  if (!hasStaticText && (spanTypes.length === 0 || hasUnboundedSpan)) {
    return null
  }
  return pattern
}

function deleteMatchingKeys(pattern: string, unusedKeys: Set<string>): void {
  const regex = new RegExp(`^${pattern}$`)
  for (const key of unusedKeys) {
    if (regex.test(key)) unusedKeys.delete(key)
  }
}

interface ResolvedKeyConstraints {
  exactKeys: Set<string>
  patterns: Set<string>
}

function matchesAnyPattern(key: string, regexes: readonly RegExp[]): boolean {
  for (const regex of regexes) {
    if (regex.test(key)) return true
  }
  return false
}

function intersectKeyConstraints(
  left: ResolvedKeyConstraints,
  right: ResolvedKeyConstraints,
): ResolvedKeyConstraints {
  const leftRegexes = Array.from(left.patterns, (pattern) => new RegExp(`^${pattern}$`))
  const rightRegexes = Array.from(right.patterns, (pattern) => new RegExp(`^${pattern}$`))

  const exactKeys = new Set<string>()
  for (const key of left.exactKeys) {
    if (right.exactKeys.has(key) || matchesAnyPattern(key, rightRegexes)) {
      exactKeys.add(key)
    }
  }
  for (const key of right.exactKeys) {
    if (left.exactKeys.has(key) || matchesAnyPattern(key, leftRegexes)) {
      exactKeys.add(key)
    }
  }

  const patterns = new Set<string>()
  if (left.patterns.size > 0 && right.patterns.size > 0) {
    for (const leftPattern of left.patterns) {
      for (const rightPattern of right.patterns) {
        patterns.add(`(?=${leftPattern}$)${rightPattern}`)
      }
    }
  }

  return { exactKeys, patterns }
}

function collectExactKeysFromType(
  type: Type,
  checker: Checker,
  outKeys: Set<string>,
  outPatterns: Set<string>,
  visited = new Set<number>(),
): boolean {
  if (visited.has(type.id) || type.isErrorType()) return false
  visited.add(type.id)

  try {
    if (
      type.isStringLiteralType() ||
      type.isNumberLiteralType() ||
      type.isBigIntLiteralType() ||
      type.isBooleanLiteralType()
    ) {
      outKeys.add(String(type.value))
      return true
    }

    if (type.isIntrinsicType() && type.intrinsicName === 'never') {
      return true
    }

    if (type.isUnionType()) {
      const members = type.getTypes()
      if (members.length === 0) return false
      for (const member of members) {
        if (!collectExactKeysFromType(member, checker, outKeys, outPatterns, visited)) {
          return false
        }
      }
      return true
    }

    if (type.isIntersectionType()) {
      let intersected: ResolvedKeyConstraints | null = null
      for (const member of type.getTypes()) {
        const memberKeys = new Set<string>()
        const memberPatterns = new Set<string>()
        if (!collectExactKeysFromType(member, checker, memberKeys, memberPatterns, visited)) {
          continue
        }
        const current: ResolvedKeyConstraints = {
          exactKeys: memberKeys,
          patterns: memberPatterns,
        }
        intersected = intersected ? intersectKeyConstraints(intersected, current) : current
      }

      if (!intersected) return false
      for (const key of intersected.exactKeys) outKeys.add(key)
      for (const pattern of intersected.patterns) outPatterns.add(pattern)
      return true
    }

    if (type.isTypeParameter()) {
      const constraint =
        checker.getConstraintOfTypeParameter(type) ?? checker.getBaseConstraintOfType(type)
      return constraint
        ? collectExactKeysFromType(constraint, checker, outKeys, outPatterns, visited)
        : false
    }

    if (type.isTemplateLiteralType()) {
      const pattern = templateToPattern(type.texts, type.getTypes(), checker, visited)
      if (pattern) {
        outPatterns.add(pattern)
        return true
      }
      return false
    }

    return false
  } finally {
    visited.delete(type.id)
  }
}

function extractFormatterKeyNodes(call: CallExpression, checker: Checker): Node[] {
  if (call.arguments.length < 3) return []

  const sig = checker.getResolvedSignature(call)
  if (sig) {
    const params = sig.getParameters()
    for (let i = 0; i < params.length; i++) {
      if (params[i]?.name === 'id') {
        const arg = call.arguments[i]
        return arg ? [arg] : []
      }
    }
  }

  const arg = call.arguments[2]
  return arg ? [arg] : []
}

function coversAllKeys(exactKeys: ReadonlySet<string>, allKeys: ReadonlySet<string>): boolean {
  for (const key of allKeys) {
    if (!exactKeys.has(key)) return false
  }
  return true
}

export interface FindUnusedOptions {
  tsconfigPath?: string | undefined
  allKeys: Iterable<string>
  ignoreFullCatalogUnion?: boolean | undefined
}

export function findUnusedKeys(options: FindUnusedOptions): string[] {
  const allKeys = new Set(options.allKeys)
  const unusedKeys = new Set(allKeys)
  const ignoreFullCatalogUnion = options.ignoreFullCatalogUnion ?? false
  const resolvedTsconfigPath = path.resolve(options.tsconfigPath ?? 'tsconfig.json')
  const api = new API()

  try {
    const projects = new Set<string>()

    function addProject(fileName: string) {
      let stats
      try {
        stats = statSync(fileName)
      } catch {
        return
      }
      if (stats.isDirectory()) {
        fileName = path.join(fileName, 'tsconfig.json')
        try {
          statSync(fileName)
        } catch {
          return
        }
      }
      if (projects.has(fileName)) return
      projects.add(fileName)
      let config: { references?: { path: string }[] } | undefined
      try {
        config = parse(readFileSync(fileName, 'utf8'))
      } catch {
        return
      }
      for (const reference of config?.references ?? []) {
        addProject(path.resolve(path.dirname(fileName), reference.path))
      }
    }

    addProject(resolvedTsconfigPath)
    if (projects.size === 0) {
      throw new KanjouCliError(`No tsconfig project found at "${resolvedTsconfigPath}"`, {
        tsconfigPath: resolvedTsconfigPath,
      })
    }

    using snapshot = api.updateSnapshot({ openProjects: [...projects] })
    const loadedProjects = snapshot.getProjects()
    if (loadedProjects.length === 0) {
      throw new KanjouCliError(`No TypeScript project loaded from "${resolvedTsconfigPath}"`, {
        tsconfigPath: resolvedTsconfigPath,
      })
    }

    const projectDiagnostics: string[] = []
    const projectFiles: { project: Project; checker: Checker; files: SourceFile[] }[] = []
    let totalSourceFiles = 0

    for (const project of loadedProjects) {
      const { configFileName, program, checker } = project
      const diagnostics = [
        ...program.getConfigFileParsingDiagnostics(),
        ...program.getProgramDiagnostics(),
      ]
      for (const diag of diagnostics) {
        if (diag.category !== DiagnosticCategory.Error) continue
        projectDiagnostics.push(`${diag.fileName ?? configFileName} (TS${diag.code}): ${diag.text}`)
      }

      const files: SourceFile[] = []
      for (const fileName of program.getSourceFileNames()) {
        if (fileName.replace(/\\/g, '/').includes('/node_modules/')) continue
        const file = program.getSourceFile(fileName)
        if (file && !file.isDeclarationFile) {
          files.push(file)
        }
      }
      totalSourceFiles += files.length
      projectFiles.push({ project, checker, files })
    }

    if (projectDiagnostics.length > 0) {
      throw new KanjouCliError(
        `TypeScript project configuration error(s) in "${resolvedTsconfigPath}":\n${projectDiagnostics.join('\n')}`,
        { tsconfigPath: resolvedTsconfigPath },
      )
    }

    if (totalSourceFiles === 0) {
      throw new KanjouCliError(
        `No source files matched in TypeScript project "${resolvedTsconfigPath}"`,
        { tsconfigPath: resolvedTsconfigPath },
      )
    }

    const incompleteDiagnostics: string[] = []
    const seenIncomplete = new Set<string>()

    function recordIncomplete(file: SourceFile, node: Node, typeText?: string) {
      const start = node.getStart(file)
      const { line, character } = file.getLineAndCharacterOfPosition(start)
      const typeSuffix = typeText ? ` (type: ${typeText})` : ''
      const message = `${file.fileName}:${line + 1}:${character + 1} - dynamic translation key has unbounded or unresolvable type${typeSuffix}`
      if (!seenIncomplete.has(message)) {
        seenIncomplete.add(message)
        incompleteDiagnostics.push(message)
      }
    }

    for (const { project, checker, files } of projectFiles) {
      const declCache = new Map<string, number | null>()
      const fileAliases = new Map<SourceFile, FileKanjouAliases>()
      const factoryDeclNodes: Node[] = []
      const factoryNames = new Set<string>()
      const translatorDeclNodes: Node[] = []
      const translatorNames = new Set<string>()
      const fallbackVarCandidates: { declName: Identifier; callee: Node }[] = []
      const fallbackDefineTranslateCandidates: { declName: Identifier; callee: Node }[] = []

      for (const file of files) {
        const aliases = collectFileKanjouAliases(file)
        fileAliases.set(file, aliases)

        function collectDeclarations(node: Node) {
          if (
            isVariableDeclaration(node) &&
            isIdentifier(node.name) &&
            node.initializer &&
            isCallExpression(node.initializer)
          ) {
            const callee = unwrapExpression(node.initializer.expression)
            if (
              isNamedOrNamespaceCall(
                callee,
                aliases.defineTranslates,
                aliases.namespaces,
                new Set([DEFINE_TRANSLATE]),
              )
            ) {
              factoryDeclNodes.push(node.name)
              factoryNames.add(node.name.text)
            } else if (
              isNamedOrNamespaceCall(
                callee,
                aliases.factories,
                aliases.namespaces,
                TRANSLATOR_FACTORIES,
              )
            ) {
              translatorDeclNodes.push(node.name)
              translatorNames.add(node.name.text)
            } else if (isCallExpression(callee)) {
              const baseCallee = unwrapExpression(callee.expression)
              if (
                isNamedOrNamespaceCall(
                  baseCallee,
                  aliases.defineTranslates,
                  aliases.namespaces,
                  new Set([DEFINE_TRANSLATE]),
                )
              ) {
                translatorDeclNodes.push(node.name)
                translatorNames.add(node.name.text)
              } else if (isIdentifier(baseCallee) || isPropertyAccessExpression(baseCallee)) {
                fallbackDefineTranslateCandidates.push({ declName: node.name, callee: baseCallee })
              }
            } else if (isIdentifier(callee) || isPropertyAccessExpression(callee)) {
              fallbackVarCandidates.push({ declName: node.name, callee })
            }
          }
          node.forEachChild(collectDeclarations)
        }

        collectDeclarations(file)
      }

      const factorySymbolIds = new Set<number>()
      if (factoryDeclNodes.length > 0) {
        for (const sym of checker.getSymbolAtLocation(factoryDeclNodes)) {
          if (sym) factorySymbolIds.add(sym.id)
        }
      }

      if (fallbackVarCandidates.length > 0) {
        const calleeSymbols = checker.getSymbolAtLocation(
          fallbackVarCandidates.map((candidate) => candidate.callee),
        )
        for (let i = 0; i < fallbackVarCandidates.length; i++) {
          const candidate = fallbackVarCandidates[i]
          const sym = calleeSymbols[i]
          if (!candidate || !sym) continue

          const target = unwrapAliasedSymbol(sym, checker)
          if (checker.isUnknownSymbol(target)) continue

          if (
            factorySymbolIds.has(target.id) ||
            (isKanjouDeclaration(target) && TRANSLATOR_FACTORIES.has(target.name))
          ) {
            translatorDeclNodes.push(candidate.declName)
            translatorNames.add(candidate.declName.text)
          } else if (isKanjouDeclaration(target) && target.name === DEFINE_TRANSLATE) {
            factoryDeclNodes.push(candidate.declName)
            factoryNames.add(candidate.declName.text)
          }
        }
      }

      if (fallbackDefineTranslateCandidates.length > 0) {
        const defineSymbols = checker.getSymbolAtLocation(
          fallbackDefineTranslateCandidates.map((candidate) => candidate.callee),
        )
        for (let i = 0; i < fallbackDefineTranslateCandidates.length; i++) {
          const candidate = fallbackDefineTranslateCandidates[i]
          const sym = defineSymbols[i]
          if (!candidate || !sym) continue

          const target = unwrapAliasedSymbol(sym, checker)
          if (checker.isUnknownSymbol(target)) continue

          if (isKanjouDeclaration(target) && target.name === DEFINE_TRANSLATE) {
            translatorDeclNodes.push(candidate.declName)
            translatorNames.add(candidate.declName.text)
          }
        }
      }

      const translators = new Set<number>()
      if (translatorDeclNodes.length > 0) {
        for (const symbol of checker.getSymbolAtLocation(translatorDeclNodes)) {
          if (symbol) translators.add(symbol.id)
        }
      }

      // Refresh factory symbols in case fallbackVarCandidates discovered a defineTranslate alias
      if (factoryDeclNodes.length > factorySymbolIds.size) {
        for (const sym of checker.getSymbolAtLocation(factoryDeclNodes)) {
          if (sym) factorySymbolIds.add(sym.id)
        }
      }

      // Track aliased imports of translators (e.g. `import { t as tr } from './i18n'`)
      for (const file of files) {
        for (const stmt of file.statements) {
          if (!isImportDeclaration(stmt) || !stmt.importClause?.namedBindings) continue
          const bindings = stmt.importClause.namedBindings
          if (!isNamedImports(bindings)) continue
          for (const spec of bindings.elements) {
            if (!isImportSpecifier(spec) || spec.isTypeOnly || !spec.propertyName) continue
            if (translatorNames.has(spec.propertyName.text)) {
              translatorNames.add(spec.name.text)
            }
          }
        }
      }

      interface KeyWithFile {
        node: Node
        file: SourceFile
      }

      const directKeys: KeyWithFile[] = []
      const directFormatterCalls: { call: CallExpression; file: SourceFile }[] = []
      const candidateTranslatorExprs: Node[] = []
      const candidateTranslatorKeys: KeyWithFile[] = []
      const candidateInlineCallees: Node[] = []
      const candidateInlineKeys: KeyWithFile[] = []
      const candidateDefineCallees: Node[] = []
      const candidateDefineKeys: KeyWithFile[] = []
      const candidateFormatterCallees: Node[] = []
      const candidateFormatterCalls: { call: CallExpression; file: SourceFile }[] = []

      for (const file of files) {
        const currentAliases = fileAliases.get(file)
        if (!currentAliases) continue

        function collectCalls(node: Node, aliases: FileKanjouAliases, owningFile: SourceFile) {
          if (isCallExpression(node)) {
            const resolution = resolveKanjouCallBySignature(node, project, checker, declCache)
            if (resolution.kind === 'kanjou') {
              if (resolution.keyArg) {
                directKeys.push({ node: resolution.keyArg, file: owningFile })
              }
            } else if (resolution.kind === 'unresolved') {
              let expression: Node = node.expression
              let hadTranslatorMethod = false
              while (
                isPropertyAccessExpression(expression) &&
                (expression.name.text === 'rich' ||
                  expression.name.text === 'unsafe' ||
                  expression.name.text === 'parts')
              ) {
                hadTranslatorMethod = true
                expression = expression.expression
              }

              const unwrappedExpr = unwrapExpression(expression)
              const firstArg = node.arguments[0]

              if (
                firstArg &&
                ((isIdentifier(unwrappedExpr) && translatorNames.has(unwrappedExpr.text)) ||
                  (isPropertyAccessExpression(unwrappedExpr) &&
                    translatorNames.has(unwrappedExpr.name.text)))
              ) {
                candidateTranslatorExprs.push(unwrappedExpr)
                candidateTranslatorKeys.push({ node: firstArg, file: owningFile })
              } else if (isCallExpression(unwrappedExpr) && firstArg) {
                const innerCallee = unwrapExpression(unwrappedExpr.expression)
                if (
                  isNamedOrNamespaceCall(
                    innerCallee,
                    aliases.factories,
                    aliases.namespaces,
                    TRANSLATOR_FACTORIES,
                  )
                ) {
                  directKeys.push({ node: firstArg, file: owningFile })
                } else if (isCallExpression(innerCallee)) {
                  const baseCallee = unwrapExpression(innerCallee.expression)
                  if (
                    isNamedOrNamespaceCall(
                      baseCallee,
                      aliases.defineTranslates,
                      aliases.namespaces,
                      new Set([DEFINE_TRANSLATE]),
                    )
                  ) {
                    directKeys.push({ node: firstArg, file: owningFile })
                  } else if (isIdentifier(baseCallee) || isPropertyAccessExpression(baseCallee)) {
                    candidateDefineCallees.push(baseCallee)
                    candidateDefineKeys.push({ node: firstArg, file: owningFile })
                  }
                } else if (isIdentifier(innerCallee) || isPropertyAccessExpression(innerCallee)) {
                  candidateInlineCallees.push(innerCallee)
                  candidateInlineKeys.push({ node: firstArg, file: owningFile })
                }
              } else if (
                !hadTranslatorMethod &&
                (node.arguments.length === 1 || node.arguments.length >= 3)
              ) {
                if (
                  isNamedOrNamespaceCall(
                    unwrappedExpr,
                    aliases.formatters,
                    aliases.namespaces,
                    FORMATTER_FUNCTIONS,
                  )
                ) {
                  directFormatterCalls.push({ call: node, file: owningFile })
                } else if (
                  isIdentifier(unwrappedExpr) ||
                  isPropertyAccessExpression(unwrappedExpr)
                ) {
                  candidateFormatterCallees.push(unwrappedExpr)
                  candidateFormatterCalls.push({ call: node, file: owningFile })
                }
              }
            }
          }
          node.forEachChild((child) => collectCalls(child, aliases, owningFile))
        }

        collectCalls(file, currentAliases, file)
      }

      const dynamicKeys: KeyWithFile[] = []

      function recordUsedKey(entry: KeyWithFile) {
        if (isStringLiteral(entry.node) || isNoSubstitutionTemplateLiteral(entry.node)) {
          unusedKeys.delete(entry.node.text)
        } else {
          dynamicKeys.push(entry)
        }
      }

      for (const entry of directKeys) {
        recordUsedKey(entry)
      }

      for (const { call, file } of directFormatterCalls) {
        for (const key of extractFormatterKeyNodes(call, checker)) {
          recordUsedKey({ node: key, file })
        }
      }

      if (candidateTranslatorExprs.length > 0 && translators.size > 0) {
        const exprSymbols = checker.getSymbolAtLocation(candidateTranslatorExprs)
        for (let i = 0; i < candidateTranslatorExprs.length; i++) {
          const symbol = exprSymbols[i]
          const key = candidateTranslatorKeys[i]
          if (!symbol || !key) continue

          const resolved = unwrapAliasedSymbol(symbol, checker)
          if (!translators.has(resolved.id)) continue
          recordUsedKey(key)
        }
      }

      if (candidateInlineCallees.length > 0) {
        const inlineSymbols = checker.getSymbolAtLocation(candidateInlineCallees)
        for (let i = 0; i < candidateInlineCallees.length; i++) {
          const symbol = inlineSymbols[i]
          const key = candidateInlineKeys[i]
          if (!symbol || !key) continue

          const resolved = unwrapAliasedSymbol(symbol, checker)
          if (checker.isUnknownSymbol(resolved)) continue

          if (
            factorySymbolIds.has(resolved.id) ||
            (isKanjouDeclaration(resolved) && TRANSLATOR_FACTORIES.has(resolved.name))
          ) {
            recordUsedKey(key)
          }
        }
      }

      if (candidateDefineCallees.length > 0) {
        const defineSymbols = checker.getSymbolAtLocation(candidateDefineCallees)
        for (let i = 0; i < candidateDefineCallees.length; i++) {
          const symbol = defineSymbols[i]
          const key = candidateDefineKeys[i]
          if (!symbol || !key) continue

          const resolved = unwrapAliasedSymbol(symbol, checker)
          if (checker.isUnknownSymbol(resolved)) continue

          if (isKanjouDeclaration(resolved) && resolved.name === DEFINE_TRANSLATE) {
            recordUsedKey(key)
          }
        }
      }

      if (candidateFormatterCallees.length > 0) {
        const formatterSymbols = checker.getSymbolAtLocation(candidateFormatterCallees)
        for (let i = 0; i < candidateFormatterCallees.length; i++) {
          const symbol = formatterSymbols[i]
          const entry = candidateFormatterCalls[i]
          if (!symbol || !entry) continue

          const resolved = unwrapAliasedSymbol(symbol, checker)
          if (checker.isUnknownSymbol(resolved)) continue

          if (isKanjouDeclaration(resolved) && FORMATTER_FUNCTIONS.has(resolved.name)) {
            for (const key of extractFormatterKeyNodes(entry.call, checker)) {
              recordUsedKey({ node: key, file: entry.file })
            }
          }
        }
      }

      if (dynamicKeys.length === 0) continue

      const dynamicTypes = checker.getTypeAtLocation(dynamicKeys.map((entry) => entry.node))
      const templateFallbacks: {
        tpl: TemplateExpression
        file: SourceFile
        originalNode: Node
        typeStr?: string | undefined
      }[] = []

      for (let i = 0; i < dynamicKeys.length; i++) {
        const entry = dynamicKeys[i]
        if (!entry) continue

        const { node: keyNode, file } = entry
        const keyType = dynamicTypes[i]
        const typeStr = keyType ? checker.typeToString(keyType) : undefined

        if (keyType) {
          const exactKeys = new Set<string>()
          const patterns = new Set<string>()
          const resolved = collectExactKeysFromType(keyType, checker, exactKeys, patterns)

          const isFullCatalog =
            ignoreFullCatalogUnion &&
            resolved &&
            patterns.size === 0 &&
            allKeys.size > 0 &&
            coversAllKeys(exactKeys, allKeys)

          if (isFullCatalog) {
            continue
          }

          if (resolved) {
            for (const k of exactKeys) unusedKeys.delete(k)
            for (const p of patterns) deleteMatchingKeys(p, unusedKeys)
            continue
          }
        }

        const isAnyOrUnknown =
          keyType?.isIntrinsicType() === true &&
          (keyType.intrinsicName === 'any' || keyType.intrinsicName === 'unknown')
        const isError = keyType?.isErrorType() === true
        const fallbackNode = unwrapTemplateFallback(keyNode)

        if (!isAnyOrUnknown && !isError && isTemplateExpression(fallbackNode)) {
          templateFallbacks.push({ tpl: fallbackNode, file, originalNode: keyNode, typeStr })
          continue
        }

        recordIncomplete(file, keyNode, typeStr)
      }

      if (templateFallbacks.length > 0) {
        const spanExprs: Node[] = []
        for (const item of templateFallbacks) {
          for (const span of item.tpl.templateSpans) {
            spanExprs.push(span.expression)
          }
        }
        const spanTypes = spanExprs.length > 0 ? checker.getTypeAtLocation(spanExprs) : []
        let offset = 0
        for (const item of templateFallbacks) {
          const texts = [item.tpl.head.text, ...item.tpl.templateSpans.map((s) => s.literal.text)]
          const types = spanTypes.slice(offset, offset + item.tpl.templateSpans.length)
          offset += item.tpl.templateSpans.length
          const pattern = templateToPattern(texts, types, checker)
          if (pattern) {
            deleteMatchingKeys(pattern, unusedKeys)
          } else {
            recordIncomplete(item.file, item.originalNode, item.typeStr)
          }
        }
      }
    }

    if (incompleteDiagnostics.length > 0) {
      throw new KanjouCliError(
        `Incomplete unused key analysis (unbounded or unresolvable dynamic key):\n${incompleteDiagnostics.join('\n')}`,
        { tsconfigPath: resolvedTsconfigPath },
      )
    }
  } finally {
    api.close()
  }

  return [...unusedKeys].sort(compareStrings)
}

export interface UnusedOptions {
  tsconfigPath?: string | undefined
  ignoreFullCatalogUnion?: boolean | undefined
}

export async function unused(options: UnusedOptions = {}): Promise<void> {
  const config = getConfig({}, process.cwd())
  const { localeFiles, localeNamespaces } = await readAllLocales(config.localesDir)
  const baseFile = localeFiles.find((file) => file.name === config.baseLocale)
  const baseNamespaces = localeNamespaces[config.baseLocale] ?? []

  if (!baseFile && baseNamespaces.length === 0) {
    throw await createMissingBaseLocaleError(config.baseLocale, config.localesDir)
  }

  const messages = await loadMergedLocale(baseFile, baseNamespaces)
  const unusedKeys = findUnusedKeys({
    tsconfigPath: options.tsconfigPath,
    allKeys: Object.keys(messages),
    ignoreFullCatalogUnion: options.ignoreFullCatalogUnion,
  })
  if (unusedKeys.length > 0) {
    consola.log(unusedKeys.join('\n'))
  }
}
