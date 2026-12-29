import { spawnSync } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

interface Stats {
  medianMs: number
  p95Ms: number
  minMs: number
  maxMs: number
}

interface Baseline {
  runs: number
  runtimes: Record<string, Stats>
}

interface Runtime {
  key: string
  label: string
  bin: string
}

const RUNS = 7
const CASES = [{ name: "help", args: ["--help"], expected: "kanjou" }]

const round = (value: number) => Number(value.toFixed(1))

const summarize = (times: number[]): Stats => {
  const sorted = times.toSorted((a, b) => a - b)
  return {
    medianMs: round(sorted[Math.floor(sorted.length / 2)]),
    p95Ms: round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]),
    minMs: round(sorted[0]),
    maxMs: round(sorted.at(-1) ?? 0),
  }
}

const fmtSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(2)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`

const fmtDelta = (current: number, baseline: number) => {
  if (baseline === 0) return "n/a"
  const diff = ((current - baseline) / baseline) * 100
  const sign = diff > 0 ? "+" : ""
  return `${sign}${diff.toFixed(1)}%`
}

const resolveRuntime = (key: string, name: string, command: string, expr: string): Runtime => {
  const result = spawnSync(
    command,
    ["-e", `console.log(JSON.stringify([process.execPath, ${expr}]))`],
    {
      encoding: "utf8",
    },
  )
  if (result.status !== 0) {
    throw new Error(result.stderr || `Could not locate ${command} binary`)
  }
  const [bin, version] = JSON.parse(result.stdout.trim()) as [string, string]
  return { key, label: `${name} ${version}`, bin }
}

const runtimes: Runtime[] = [
  resolveRuntime("node", "Node", "node", "process.version"),
  resolveRuntime("bun", "Bun", "bun", "Bun.version"),
]

const bundleSrc = resolve(import.meta.dirname, "../dist/kanjou.js")
const bundleSize = statSync(bundleSrc).size
const directory = mkdtempSync(join(tmpdir(), "kanjou-bench-"))
const bundle = join(directory, "kanjou.js")
copyFileSync(bundleSrc, bundle)

const runIsolated = (bin: string, args: string[], expected: string) => {
  const times: number[] = []
  for (let i = 0; i < RUNS; i++) {
    const start = performance.now()
    const result = spawnSync(bin, [bundle, ...args], {
      encoding: "utf8",
      cwd: directory,
      env: { PATH: directory },
    })
    times.push(performance.now() - start)
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(result.stderr || `CLI exited with ${result.status}`)
    if (!result.stdout.includes(expected)) {
      throw new Error(`Expected output to contain "${expected}"`)
    }
  }
  return summarize(times)
}

try {
  const writeBaseline = process.env.WRITE_BENCH === "1"
  console.log(`## Single-shot CLI benchmark (${RUNS} fresh processes per runtime, no warmup)\n`)
  console.log("| Runtime | Command | Bundle | median / p95 | min / max | vs baseline |")
  console.log("| --- | --- | ---: | ---: | ---: | ---: |")

  for (const { name, args, expected } of CASES) {
    const baselinePath = resolve(import.meta.dirname, `${name}.json`)
    const shouldWrite = writeBaseline || !existsSync(baselinePath)
    const baseline = shouldWrite
      ? undefined
      : (JSON.parse(readFileSync(baselinePath, "utf8")) as Baseline)
    const recorded: Record<string, Stats> = {}
    const label = `\`kanjou ${args.join(" ")}\``

    for (const runtime of runtimes) {
      const current = runIsolated(runtime.bin, args, expected)
      recorded[runtime.key] = current
      const timing = `${current.medianMs.toFixed(1)} / ${current.p95Ms.toFixed(1)} ms`
      const range = `${current.minMs.toFixed(1)} / ${current.maxMs.toFixed(1)} ms`
      const prev = baseline?.runtimes?.[runtime.key]
      let status = "baseline saved"
      if (!shouldWrite) {
        status = prev
          ? `median ${fmtDelta(current.medianMs, prev.medianMs)}, p95 ${fmtDelta(current.p95Ms, prev.p95Ms)}`
          : "no baseline"
      }

      console.log(
        `| ${runtime.label} | ${label} | ${fmtSize(bundleSize)} | ${timing} | ${range} | ${status} |`,
      )
    }

    if (shouldWrite) {
      writeFileSync(
        baselinePath,
        `${JSON.stringify({ runs: RUNS, runtimes: recorded }, null, 2)}\n`,
      )
    }
  }
} finally {
  rmSync(directory, { recursive: true, force: true })
}
