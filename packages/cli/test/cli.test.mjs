import { expect, it } from "vite-plus/test"

import { version } from "../package.json"
import { run } from "./standalone.ts"

it("Should include the upstream notices in the binary", () => {
  const license = run("--license")
  expect(license.status).toBe(0)
  expect(license.stdout).toContain("GoogleChrome/modern-web-guidance-src")
  expect(license.stdout).toContain("Apache License")
})

it("Should reject an unknown ID without exposing a stack trace", () => {
  const result = run("docs", "retrieve", "../unknown")
  expect(result.status).toBe(1)
  expect(result.stderr).toBe('Unknown guide "../unknown". Try search or list --categories.\n')
  expect(result.stdout).toBe("")
})

it("Should show the package version without loading a guide", () => {
  const result = run("--version")
  expect(result.status).toBe(0)
  expect(result.stdout.trim()).toBe(version)
  expect(result.stderr).toBe("")
})

it("Should show help for the root and docs commands without arguments", () => {
  const root = run()
  expect(root.status).toBe(0)
  expect(root.stdout).toContain("kanjou docs search")
  expect(root.stdout).toBe(run("--help").stdout)

  const docs = run("docs")
  expect(docs.status).toBe(0)
  expect(docs.stdout).toContain("retrieve <id...>")
  expect(docs.stdout).toBe(run("help", "docs").stdout)
})

it("Should show only the options for the selected docs command", () => {
  const result = run("docs", "list", "--help")
  expect(result.status).toBe(0)
  expect(result.stdout).toContain("Usage: kanjou docs list")
  expect(result.stdout).toContain("--category")
  expect(result.stdout).toContain("--categories")
  expect(result.stdout).not.toContain("--license")
})

it.each([
  [["search"], "query"],
  [["retrieve"], "id"],
  [["list", "--categories", "-c", "cli"], "--category"],
  [["list", "--catgories"], "--categories"],
  [["list", "-c", " , "], "--category"],
])("Should report invalid docs arguments %j on stderr", (args, hint) => {
  const result = run("docs", ...args)
  expect(result.status).toBe(1)
  expect(result.stdout).toBe("")
  expect(result.stderr).toContain(hint)
  expect(result.stderr).toContain("kanjou docs --help")
})

it("Should route help and short flags to the selected command", () => {
  expect(run("-V").stdout.trim()).toBe(version)
  expect(run("-h").stdout).toBe(run("--help").stdout)
  expect(run("help").stdout).toBe(run("--help").stdout)
  expect(run("help", "--help").stdout).toBe(run("--help").stdout)
  expect(run("help", "docs", "list").stdout).toBe(run("docs", "list", "-h").stdout)
  expect(run("docs", "help", "search").stdout).toContain("Usage: kanjou docs search")
  expect(run("docs", "search", "--", "--license").stdout).toBe("[]\n")
})

it.each([
  ["other"],
  ["--unknown"],
  ["-x"],
  ["--", "--help"],
  ["help", "other"],
  ["docs", "other"],
  ["docs", "search", "--license"],
  ["docs", "list", "-c"],
])("Should reject unknown commands and invalid options %j", (...args) => {
  const result = run(...args)
  expect(result.status).toBe(1)
  expect(result.stdout).toBe("")
  expect(result.stderr).toContain("--help")
})
