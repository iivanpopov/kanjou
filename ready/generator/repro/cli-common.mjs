// Shared helpers for the CLI chunk scripts.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { repo, tmpdir } from './lib.mjs'

export const CLI = repo('packages', 'cli', 'dist', 'cli.mjs')

export function spawn(args, { cwd, env, timeout = 8000 } = {}) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      stdio: 'pipe',
      timeout,
    })
    return { code: 0, stdout, stderr: '' }
  } catch (err) {
    return {
      code: typeof err.status === 'number' ? err.status : null,
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
      timedOut: err.code === 'ETIMEDOUT' || err.killed === true,
    }
  }
}

export function project(files, config) {
  const root = tmpdir('cli')
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, contents)
  }
  fs.writeFileSync(path.join(root, 'kanjou.config.json'), JSON.stringify(config ?? {}))
  return root
}

export const TSCONFIG = JSON.stringify({
  compilerOptions: {
    strict: true,
    module: 'esnext',
    target: 'es2022',
    moduleResolution: 'bundler',
    skipLibCheck: true,
    noEmit: true,
  },
  include: ['src'],
})

export function unusedProject(source, { tsconfig = TSCONFIG, extra = {} } = {}) {
  return project({ 'tsconfig.json': tsconfig, 'src/app.ts': source, ...extra })
}

let findUnusedKeys = null
export async function unusedKeys(source, allKeys, options = {}) {
  if (!findUnusedKeys) findUnusedKeys = (await import('../../../packages/cli/dist/index.mjs')).findUnusedKeys
  const root = unusedProject(source, options)
  try {
    return findUnusedKeys({ tsconfigPath: path.join(root, 'tsconfig.json'), allKeys, ...options.find })
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

/** Run an in-process CLI command, capturing consola output and exitCode. */
export async function capture(fn) {
  const out = []
  const err = []
  const originalOut = process.stdout.write
  const originalErr = process.stderr.write
  const originalExitCode = process.exitCode
  process.stdout.write = (chunk) => {
    out.push(String(chunk))
    return true
  }
  process.stderr.write = (chunk) => {
    err.push(String(chunk))
    return true
  }
  process.exitCode = undefined
  try {
    await fn()
    return { code: process.exitCode ?? 0, stdout: out.join(''), stderr: err.join('') }
  } catch (error) {
    return { code: process.exitCode ?? 1, stdout: out.join(''), stderr: err.join(''), error }
  } finally {
    process.stdout.write = originalOut
    process.stderr.write = originalErr
    process.exitCode = originalExitCode
  }
}

export async function withCwd(dir, fn) {
  const previous = process.cwd()
  process.chdir(dir)
  try {
    return await fn()
  } finally {
    process.chdir(previous)
  }
}
