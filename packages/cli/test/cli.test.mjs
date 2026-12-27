import { expect, it } from "vite-plus/test"

import { version } from "../package.json"
import { run } from "./standalone.ts"

it("Should include the upstream notices in the binary", () => {
  const license = run("--license")
  expect(license.status).toBe(0)
  expect(license.stdout).toContain("GoogleChrome/modern-web-guidance-src")
  expect(license.stdout).toContain("Apache License")
  expect(license.stdout).toContain("Pooya Parsa")
})

it("Should report an unknown ID on stderr with exit code 1", () => {
  const result = run("docs", "retrieve", "../unknown")
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('Unknown guide "../unknown". Try search or list --categories.')
  expect(result.stdout).toBe("")
})

it("Should show the package version without loading a guide", () => {
  const result = run("--version")
  expect(result.status).toBe(0)
  expect(result.stdout.trim()).toBe(version)
  expect(result.stderr).toBe("")
})

it("Should show help for the root and docs commands", () => {
  const root = run()
  expect(root.status).toBe(0)
  expect(root.stdout).toContain("USAGE")
  expect(root.stdout).toContain("kanjou")
  expect(root.stdout).toContain("docs")
  expect(root.stdout).toBe(run("--help").stdout)
  expect(root.stdout).toBe(run("-h").stdout)

  const docsHelp = run("docs", "--help")
  expect(docsHelp.status).toBe(0)
  expect(docsHelp.stdout).toContain("search")
  expect(docsHelp.stdout).toContain("retrieve")
  expect(docsHelp.stdout).toContain("list")
})

it("Should show only the options for the selected docs command", () => {
  const result = run("docs", "list", "--help")
  expect(result.status).toBe(0)
  expect(result.stdout).toContain("list")
  expect(result.stdout).toContain("--category")
  expect(result.stdout).toContain("--categories")
  expect(result.stdout).not.toContain("--license")
})

it.each([
  [["search"], "query"],
  [["retrieve"], "id"],
  [["list", "--categories", "-c", "cli"], "--category"],
  [["list", "-c", " , "], "--category"],
])("Should report invalid docs arguments %j on stderr", (args, hint) => {
  const result = run("docs", ...args)
  expect(result.status).toBe(1)
  expect(result.stdout).toBe("")
  expect(result.stderr).toContain(hint)
  expect(result.stderr).toContain("kanjou docs --help")
})

it("Should support short version and help flags and double hyphen", () => {
  expect(run("-v").stdout.trim()).toBe(version)
  expect(run("docs", "list", "-h").stdout).toBe(run("docs", "list", "--help").stdout)
  expect(run("docs", "search", "--", "--license").stdout).toBe("[]\n")
})

it("Should reject unknown commands with usage", () => {
  for (const args of [["other"], ["docs"], ["docs", "other"]]) {
    const result = run(...args)
    expect(result.status).toBe(1)
    expect(result.stdout).toContain(args[0] === "docs" ? "search" : "docs")
  }
})
