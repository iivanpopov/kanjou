import { expect, it } from "vite-plus/test"

import { run } from "./standalone.ts"

// 1. Default
it("Should show help for the docs command", () => {
  const result = run("docs", "--help")

  expect(result.status).toBe(0)
  expect(result.stdout).toContain("search")
  expect(result.stdout).toContain("retrieve")
  expect(result.stdout).toContain("list")
})

// 2. Inputs and variants
it("Should show only the options for the selected docs command", () => {
  const result = run("docs", "list", "--help")

  expect(result.status).toBe(0)
  expect(result.stdout).toContain("list")
  expect(result.stdout).toContain("--category")
  expect(result.stdout).toContain("--categories")
  expect(result.stdout).not.toContain("--license")
  expect(run("docs", "list", "-h").stdout).toBe(result.stdout)
})

// 3. Behavior
it("Should pass flags after double hyphen to docs search", () => {
  const result = run("docs", "search", "--", "--license")

  expect(result.status).toBe(0)
  expect(result.stdout).toBe("[]\n")
})

// 4. Errors and cleanup
it("Should report an unknown guide ID on stderr with exit code 1", () => {
  const result = run("docs", "retrieve", "../unknown")

  expect(result.status).toBe(1)
  expect(result.stderr).toContain('Unknown guide "../unknown". Try search or list --categories.')
  expect(result.stdout).toBe("")
})

const invalidDocsArgs: Array<[string[], string]> = [
  [["search"], "query"],
  [["retrieve"], "id"],
  [["list", "--categories", "-c", "cli"], "--category"],
  [["list", "-c", " , "], "--category"],
]

invalidDocsArgs.forEach(([args, hint]) => {
  it(`Should report invalid docs arguments ${JSON.stringify(args)} on stderr`, () => {
    const result = run("docs", ...args)

    expect(result.status).toBe(1)
    expect(result.stdout).toBe("")
    expect(result.stderr).toContain(hint)
    expect(result.stderr).toContain("kanjou docs --help")
  })
})

const unknownDocsCommands = [["docs"], ["docs", "other"]]

unknownDocsCommands.forEach((args) => {
  it(`Should reject unknown docs command ${JSON.stringify(args)} with usage`, () => {
    const result = run(...args)

    expect(result.status).toBe(1)
    expect(result.stdout).toContain("search")
  })
})
