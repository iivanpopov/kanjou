import type { Options as PrettierOptions } from 'prettier'

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'

import type { ConfigErrorSource } from './errors'

import { KanjouConfigError } from './errors'
import { canonicalizeLocale } from './loader'

export type KanjouTarget = 'core' | 'react'

export interface DtsOptions {
  outDir?: string | undefined
}

export interface CompileOptions {
  outDir?: string | undefined
}

export interface Config {
  target: KanjouTarget
  baseLocale: string
  localesDir: string
  compile: { outDir: string }
  dts: false | { outDir: string }
  prettier: boolean | Partial<PrettierOptions>
}

export interface ConfigInput {
  target?: KanjouTarget | undefined
  baseLocale?: string | undefined
  localesDir?: string | undefined
  compile?: CompileOptions | undefined
  dts?: false | DtsOptions | undefined
  prettier?: boolean | Partial<PrettierOptions> | undefined
}

const nonEmptyPathString = z.string().refine((val) => val.trim().length > 0, {
  message: 'Path must be a non-empty string',
})

const nonEmptyBaseLocaleString = z.string().refine((val) => val.trim().length > 0, {
  message: 'baseLocale must be a non-empty string',
})

const DtsOptionsSchema = z
  .object({
    outDir: nonEmptyPathString.optional().default('./generated'),
  })
  .strict()

const CompileOptionsSchema = z
  .object({
    outDir: nonEmptyPathString.optional().default('./generated'),
  })
  .strict()

const PartialDtsOptionsSchema = z
  .object({
    outDir: nonEmptyPathString.optional(),
  })
  .strict()

const PartialCompileOptionsSchema = z
  .object({
    outDir: nonEmptyPathString.optional(),
  })
  .strict()

const PartialConfigSchema = z
  .object({
    target: z
      .enum(['core', 'react'], {
        invalid_type_error: 'target must be "core" or "react"',
      })
      .optional(),
    baseLocale: nonEmptyBaseLocaleString.optional(),
    localesDir: nonEmptyPathString.optional(),
    compile: PartialCompileOptionsSchema.optional(),
    dts: z.union([z.literal(false), PartialDtsOptionsSchema]).optional(),
    prettier: z.union([z.boolean(), z.record(z.any())]).optional(),
  })
  .strict()

const ConfigSchema: z.ZodType<Config, z.ZodTypeDef, Record<string, unknown>> = z
  .object({
    target: z.enum(['core', 'react'], {
      required_error: 'target is required ("core" or "react")',
      invalid_type_error: 'target must be "core" or "react"',
    }),
    baseLocale: nonEmptyBaseLocaleString.optional().default('en'),
    localesDir: nonEmptyPathString.optional().default('./src/assets/locales'),
    compile: CompileOptionsSchema.optional().default({}),
    dts: z
      .union([z.literal(false), DtsOptionsSchema])
      .optional()
      .default({}),
    prettier: z
      .union([z.boolean(), z.record(z.any())])
      .optional()
      .default(false),
  })
  .strict()

export const CONFIG_FILENAME = 'kanjou.config.json'

function omitUndefined(input: object): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) {
      result[key] = value
    }
  }
  return result
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function mergeSection(fileValue: unknown, inlineValue: unknown): unknown {
  if (inlineValue === false) return false
  if (inlineValue === true) return true
  if (inlineValue === undefined) return fileValue
  if (isPlainRecord(fileValue) && isPlainRecord(inlineValue)) {
    return { ...omitUndefined(fileValue), ...omitUndefined(inlineValue) }
  }
  if (isPlainRecord(inlineValue)) {
    return omitUndefined(inlineValue)
  }
  return inlineValue
}

function mergeConfigInputs(
  fileConfig: Record<string, unknown>,
  inlineConfig: ConfigInput,
): Record<string, unknown> {
  const cleanedFile = omitUndefined(fileConfig)
  const cleanedInline = omitUndefined(inlineConfig)
  const merged: Record<string, unknown> = {
    ...cleanedFile,
    ...cleanedInline,
  }
  if ('compile' in cleanedFile || 'compile' in cleanedInline) {
    merged.compile = mergeSection(cleanedFile.compile, cleanedInline.compile)
  }
  if ('dts' in cleanedFile || 'dts' in cleanedInline) {
    merged.dts = mergeSection(cleanedFile.dts, cleanedInline.dts)
  }
  if ('prettier' in cleanedFile || 'prettier' in cleanedInline) {
    merged.prettier = mergeSection(cleanedFile.prettier, cleanedInline.prettier)
  }
  return merged
}

function formatZodError(
  err: z.ZodError,
  source: ConfigErrorSource,
  configFilePath: string,
): KanjouConfigError {
  const label = source === 'inline-options' ? 'inline options' : CONFIG_FILENAME
  const details = err.issues
    .map((issue) => `${issue.path.length ? issue.path.join('.') : '<root>'}: ${issue.message}`)
    .join('; ')
  return new KanjouConfigError(
    `Invalid ${label}: ${details}`,
    source === 'config-file' ? configFilePath : undefined,
    {
      cause: err,
      source,
    },
  )
}

function toComparableDirPath(dirPath: string): string {
  const resolved = path.resolve(dirPath)
  const missingSegments: string[] = []
  let current = resolved
  while (true) {
    try {
      const real = realpathSync(current)
      return missingSegments.length > 0 ? path.join(real, ...missingSegments.reverse()) : real
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return resolved
      missingSegments.push(path.basename(current))
      current = parent
    }
  }
}

function isInsideOrEqualDir(parentDir: string, candidateDir: string): boolean {
  const rel = path.relative(parentDir, candidateDir)
  if (rel === '') return true
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return false
  return true
}

function resolveErrorSource(inlineSet: boolean, hasConfigFile: boolean): ConfigErrorSource {
  if (inlineSet) return 'inline-options'
  return hasConfigFile ? 'config-file' : 'inline-options'
}

export function getConfig(inlineConfig: ConfigInput = {}, rootDir?: string): Config {
  const baseDir = rootDir ? path.resolve(rootDir) : undefined
  const configFilePath = baseDir
    ? path.resolve(baseDir, CONFIG_FILENAME)
    : path.resolve(CONFIG_FILENAME)
  const exists = existsSync(configFilePath)

  let base: Record<string, unknown> = {}
  if (exists) {
    let raw: string
    try {
      raw = readFileSync(configFilePath, 'utf-8').replace(/^\uFEFF/, '')
    } catch (err) {
      throw new KanjouConfigError(
        `Failed to read ${CONFIG_FILENAME}: ${err instanceof Error ? err.message : String(err)}`,
        configFilePath,
        { cause: err, source: 'config-file' },
      )
    }

    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(raw)
    } catch (err) {
      throw new KanjouConfigError(
        `Invalid ${CONFIG_FILENAME}: ${err instanceof Error ? err.message : String(err)}`,
        configFilePath,
        { cause: err, source: 'config-file' },
      )
    }

    if (!isPlainRecord(parsedJson)) {
      throw new KanjouConfigError(
        `Invalid ${CONFIG_FILENAME}: config must be a JSON object`,
        configFilePath,
        { source: 'config-file' },
      )
    }

    try {
      base = PartialConfigSchema.parse(parsedJson)
    } catch (err) {
      if (err instanceof z.ZodError) {
        throw formatZodError(err, 'config-file', configFilePath)
      }
      throw new KanjouConfigError(
        `Invalid ${CONFIG_FILENAME}: ${err instanceof Error ? err.message : String(err)}`,
        configFilePath,
        { cause: err, source: 'config-file' },
      )
    }
  }

  let validatedInline: ConfigInput
  if (!isPlainRecord(inlineConfig)) {
    throw new KanjouConfigError(
      'Invalid inline options: config must be a plain object',
      undefined,
      {
        source: 'inline-options',
      },
    )
  }
  try {
    validatedInline = PartialConfigSchema.parse(inlineConfig)
  } catch (err) {
    if (err instanceof z.ZodError) {
      throw formatZodError(err, 'inline-options', configFilePath)
    }
    throw new KanjouConfigError(
      `Invalid inline options: ${err instanceof Error ? err.message : String(err)}`,
      undefined,
      { cause: err, source: 'inline-options' },
    )
  }

  let parsed: Config
  try {
    const merged = mergeConfigInputs(base, validatedInline)
    parsed = ConfigSchema.parse(merged)
  } catch (err) {
    if (err instanceof z.ZodError) {
      const source: ConfigErrorSource = exists ? 'config-file' : 'inline-options'
      throw formatZodError(err, source, configFilePath)
    }
    const source: ConfigErrorSource = exists ? 'config-file' : 'inline-options'
    throw new KanjouConfigError(
      `Invalid ${source === 'config-file' ? CONFIG_FILENAME : 'inline options'}: ${err instanceof Error ? err.message : String(err)}`,
      source === 'config-file' ? configFilePath : undefined,
      { cause: err, source },
    )
  }

  const cleanedInline = omitUndefined(validatedInline)
  let normalizedBaseLocale: string
  try {
    normalizedBaseLocale = canonicalizeLocale(parsed.baseLocale)
  } catch (err) {
    const source = resolveErrorSource('baseLocale' in cleanedInline, exists)
    const label = source === 'inline-options' ? 'inline options' : CONFIG_FILENAME
    const message = err instanceof Error ? err.message : String(err)
    throw new KanjouConfigError(
      `Invalid ${label}: baseLocale: ${message}`,
      source === 'config-file' ? configFilePath : undefined,
      {
        cause: err,
        source,
      },
    )
  }

  const checkBase = baseDir ?? process.cwd()
  const resolvedLocalesDir = path.resolve(checkBase, parsed.localesDir)
  const resolvedCompileOutDir = path.resolve(checkBase, parsed.compile.outDir)
  const comparableLocalesDir = toComparableDirPath(resolvedLocalesDir)
  const comparableCompileOutDir = toComparableDirPath(resolvedCompileOutDir)

  const inlineSetLocalesDir = 'localesDir' in cleanedInline
  const inlineSetCompileOut =
    isPlainRecord(cleanedInline.compile) && 'outDir' in omitUndefined(cleanedInline.compile)
  const inlineSetDtsOut =
    isPlainRecord(cleanedInline.dts) && 'outDir' in omitUndefined(cleanedInline.dts)

  if (isInsideOrEqualDir(comparableLocalesDir, comparableCompileOutDir)) {
    const source = resolveErrorSource(inlineSetCompileOut || inlineSetLocalesDir, exists)
    throw new KanjouConfigError(
      `Invalid ${source === 'inline-options' ? 'inline options' : CONFIG_FILENAME}: compile.outDir ("${resolvedCompileOutDir}") cannot be equal to or inside localesDir ("${resolvedLocalesDir}")`,
      source === 'config-file' ? configFilePath : undefined,
      { source },
    )
  }

  if (parsed.dts !== false) {
    const resolvedDtsOutDir = path.resolve(checkBase, parsed.dts.outDir)
    const comparableDtsOutDir = toComparableDirPath(resolvedDtsOutDir)
    if (isInsideOrEqualDir(comparableLocalesDir, comparableDtsOutDir)) {
      const source = resolveErrorSource(inlineSetDtsOut || inlineSetLocalesDir, exists)
      throw new KanjouConfigError(
        `Invalid ${source === 'inline-options' ? 'inline options' : CONFIG_FILENAME}: dts.outDir ("${resolvedDtsOutDir}") cannot be equal to or inside localesDir ("${resolvedLocalesDir}")`,
        source === 'config-file' ? configFilePath : undefined,
        { source },
      )
    }
  }

  if (!baseDir) {
    return { ...parsed, baseLocale: normalizedBaseLocale }
  }

  return {
    ...parsed,
    baseLocale: normalizedBaseLocale,
    localesDir: resolvedLocalesDir,
    compile: { outDir: resolvedCompileOutDir },
    dts: parsed.dts === false ? false : { outDir: path.resolve(baseDir, parsed.dts.outDir) },
  }
}
