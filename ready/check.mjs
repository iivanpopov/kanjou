import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const owners = ['core', 'generator', 'react', 'plugin', 'cli', 'shared']
const severities = ['critical', 'high', 'medium', 'low']
const seen = new Set()
const environmentGates = []
const count = { agreed: 0, 'spec-check': 0, review: 0 }

function validateQueue(base, label, manifest, statuses, isReady) {
  const read = (file) => readFileSync(new URL(file, base), 'utf8')
  assert.ok(manifest.cases.length > 0)

  const reports = new Map()
  for (const severity of severities) {
    const dir = new URL(`${severity}/`, base)
    let files
    try {
      files = readdirSync(dir)
    } catch (error) {
      if (error.code === 'ENOENT') continue
      throw error
    }
    for (const file of files) {
      const report = `${severity}/${file}`
      const headings = [...read(report).matchAll(/^### (BUG-[\w-]+):/gm)].map((match) => match[1])
      assert.ok(headings.length > 0 && headings.length <= 10, `${label}/${report}: invalid chunk size`)
      for (const id of headings) {
        assert.ok(!reports.has(id), `${label}: ${id} has duplicate reports`)
        reports.set(id, report)
      }
    }
  }

  const scripts = new Map()
  for (const item of manifest.cases) {
    const { id, status, severity, report, repro, environment } = item
    assert.ok(!seen.has(id), `${id} has multiple active assignments`)
    assert.equal(reports.get(id), report, `${label}: inconsistent report for ${id}`)
    assert.ok(statuses.includes(status), `${id}: unknown status`)
    assert.ok(severities.includes(severity) && report.startsWith(`${severity}/`))
    assert.ok(read(report).includes(`../${repro}`), `${id}: report has no local repro link`)
    assert.match(repro, /^repro\/(?:critical|high|medium|low)-[\w-]+\.mjs$/)
    if (!scripts.has(repro)) scripts.set(repro, [])
    scripts.get(repro).push(id)
    if (environment) environmentGates.push(id)
    reports.delete(id)
    seen.add(id)
    count[status]++
  }
  assert.equal(reports.size, 0, `${label}: reports without an entry in cases.json`)

  const repros = readdirSync(new URL('repro/', base))
    .filter((file) => /^(?:critical|high|medium|low)-[\w-]+\.mjs$/.test(file))
    .map((file) => `repro/${file}`)
  assert.deepEqual(repros.sort(), [...scripts.keys()].sort(), `${label}: unassigned or missing chunk`)
  for (const [repro, ids] of scripts) {
    const registration = read(repro).split(/^await run\(\[\r?\n/m)
    assert.equal(registration.length, 2, `${label}/${repro}: missing or duplicate registration array`)
    const registeredIds = [...registration[1].matchAll(/\bid:\s*['"](BUG-[\w-]+)['"]/g)].map((match) => match[1])
    assert.deepEqual(registeredIds.sort(), ids.sort(), `${label}/${repro}: wrong registered case IDs`)
  }
  if (isReady) {
    const listed = execFileSync(process.execPath, [fileURLToPath(new URL('repro/run.mjs', base)), '--list'], { encoding: 'utf8' })
    assert.deepEqual(listed.trim().split('\n').map((line) => line.split('\t')[0]), manifest.cases.map(({ id }) => id))
  }
  console.log(`${label}: ${manifest.cases.length} unique assignments`)
}

const readyIndex = new Map([...readFileSync(new URL('index.md', import.meta.url), 'utf8')
  .matchAll(/^- \[(BUG-[\w-]+)\]\(([^)]+)\):/gm)].map((match) => [match[1], match[2]]))
for (const owner of owners) {
  const base = new URL(`${owner}/`, import.meta.url)
  const manifest = JSON.parse(readFileSync(new URL('cases.json', base), 'utf8'))
  assert.equal(manifest.owner, owner)
  assert.ok(readFileSync(new URL('fix.md', base), 'utf8').includes('~/.gemini/skills/testing-best-practices'))
  validateQueue(base, `ready/${owner}`, manifest, ['agreed'], true)
  for (const { id, report } of manifest.cases) {
    assert.equal(readyIndex.get(id), `${owner}/${report}`, `ready index: wrong location for ${id}`)
    readyIndex.delete(id)
  }
}
assert.equal(readyIndex.size, 0, 'ready index lists unassigned IDs')
assert.deepEqual(environmentGates.sort(), ['BUG-cli-28', 'BUG-plugin-2'])

const backlog = new URL('../bugs/', import.meta.url)
if (existsSync(backlog)) {
  const manifest = JSON.parse(readFileSync(new URL('cases.json', backlog), 'utf8'))
  validateQueue(backlog, 'bugs', manifest, ['spec-check', 'review'], false)
}
console.log(`${seen.size} cases, no duplicates: ${JSON.stringify(count)}`)
