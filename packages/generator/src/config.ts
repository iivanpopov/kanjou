import type { Options as PrettierOptions } from 'prettier'

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'

import type { ConfigErrorSource } from './errors'

import { KanjouConfigError } from './errors'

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

const ConfigSchema: z.ZodType<Config, z.ZodTypeDef, Record<string, unknown>> = z
  .object({
    target: z.enum(['core', 'react'], {
      required_error: 'target is required ("core" or "react")',
      invalid_type_error: 'target must be "core" or "react"',
    }),
    baseLocale: nonEmptyPathString.optional().default('en'),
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
  return merged
}

function inferErrorSource(
  issues: readonly z.ZodIssue[],
  inlineConfig: ConfigInput,
  hasConfigFile: boolean,
): ConfigErrorSource {
  const cleanedInline = omitUndefined(inlineConfig)
  for (const issue of issues) {
    const rootKey = issue.path[0]
    if (typeof rootKey === 'string' && rootKey in cleanedInline) {
      if (rootKey === 'compile' && issue.path.length > 1 && isPlainRecord(cleanedInline.compile)) {
        const subKey = issue.path[1]
        if (typeof subKey === 'string' && subKey in omitUndefined(cleanedInline.compile)) {
          return 'inline-options'
        }
        continue
      }
      if (rootKey === 'dts' && issue.path.length > 1 && isPlainRecord(cleanedInline.dts)) {
        const subKey = issue.path[1]
        if (typeof subKey === 'string' && subKey in omitUndefined(cleanedInline.dts)) {
          return 'inline-options'
        }
        continue
      }
      return 'inline-options'
    }
  }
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
    base = parsedJson
  }

  try {
    const merged = mergeConfigInputs(base, inlineConfig)
    const parsed = ConfigSchema.parse(merged)
    const normalizedBaseLocale = parsed.baseLocale.normalize('NFC')
    if (!baseDir) {
      return { ...parsed, baseLocale: normalizedBaseLocale }
    }
    return {
      ...parsed,
      baseLocale: normalizedBaseLocale,
      localesDir: path.resolve(baseDir, parsed.localesDir),
      compile: { outDir: path.resolve(baseDir, parsed.compile.outDir) },
      dts: parsed.dts === false ? false : { outDir: path.resolve(baseDir, parsed.dts.outDir) },
    }
  } catch (err) {
    if (err instanceof KanjouConfigError) throw err
    if (err instanceof z.ZodError) {
      const source = inferErrorSource(err.issues, inlineConfig, exists)
      const label = source === 'inline-options' ? 'inline options' : CONFIG_FILENAME
      const details = err.issues
        .map((issue) => `${issue.path.length ? issue.path.join('.') : '<root>'}: ${issue.message}`)
        .join('; ')
      throw new KanjouConfigError(`Invalid ${label}: ${details}`, configFilePath, {
        cause: err,
        source,
      })
    }
    throw new KanjouConfigError(
      `Invalid ${CONFIG_FILENAME}: ${err instanceof Error ? err.message : String(err)}`,
      configFilePath,
      { cause: err, source: exists ? 'config-file' : 'inline-options' },
    )
  }
}
