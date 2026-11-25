import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ownerRoot = new URL('../', import.meta.url)
const { owner, cases } = JSON.parse(readFileSync(new URL('cases.json', ownerRoot), 'utf8'))
const statuses = new Set(['agreed', 'spec-check', 'review'])

function main(args) {
  let only
  let status
  let iterations
  let list = false

  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    switch (flag) {
      case '--help':
        console.log(`Usage: node ready/${owner}/repro/run.mjs [--list] [--only BUG-x-y] [--status agreed|spec-check|review] [--iterations N]`)
        return 0
      case '--list':
        list = true
        break
      case '--only':
        only = args[++i]
        if (!only) throw new Error('--only requires a bug ID')
        break
      case '--status':
        status = args[++i]
        if (!statuses.has(status)) throw new Error('--status requires agreed, spec-check or review')
        break
      case '--iterations': {
        const raw = args[++i]
        iterations = Number(raw)
        if (!/^[1-9]\d*$/.test(raw ?? '') || !Number.isSafeInteger(iterations)) {
          throw new Error('--iterations requires a positive integer')
        }
        break
      }
      default:
        throw new Error(`unknown argument: ${flag}`)
    }
  }

  const selected = cases.filter((item) => (!only || item.id === only) && (!status || item.status === status))
  if (selected.length === 0) throw new Error(`no matching cases assigned to ${owner}`)
  if (list) {
    for (const item of selected) {
      console.log(`${item.id}\t${item.status}\t${item.report}${item.environment ? '\tENV' : ''}`)
    }
    return 0
  }

  let exitCode = 0
  for (const item of selected) {
    const script = fileURLToPath(new URL(item.repro, ownerRoot))
    const childArgs = [script, '--only', item.id]
    if (iterations !== undefined) childArgs.push('--iterations', String(iterations))
    const child = spawnSync(process.execPath, childArgs, {
      cwd: fileURLToPath(new URL('../../', ownerRoot)),
      stdio: 'inherit',
    })
    if (child.error || child.signal) console.error(`${item.id}: ${child.error?.message ?? child.signal}`)
    if (child.status !== 0) exitCode = 1
  }
  return exitCode
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 2
}
