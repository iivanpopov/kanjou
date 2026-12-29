import { expect, it } from "vite-plus/test"

import { version } from "../package.json"
import { run } from "./standalone.ts"

// 1. Default
it("Should show help for the root command", () => {
  const root = run()

  expect(root.status).toBe(0)
  expect(root.stdout).toContain("USAGE")
  expect(root.stdout).toContain("kanjou")
  expect(root.stdout).toContain("docs")
  expect(root.stdout).toBe(run("--help").stdout)
  expect(root.stdout).toBe(run("-h").stdout)
})

// 2. Inputs and variants
it("Should show the package version for --version and -v", () => {
  const long = run("--version")
  const short = run("-v")

  expect(long.status).toBe(0)
  expect(long.stdout.trim()).toBe(version)
  expect(long.stderr).toBe("")
  expect(short.status).toBe(0)
  expect(short.stdout.trim()).toBe(version)
})

// 3. Behavior
it("Should include the upstream notices in the bundle", () => {
  const license = run("--license")

  expect(license.status).toBe(0)
  expect(license.stdout).toContain("GoogleChrome/modern-web-guidance-src")
  expect(license.stdout).toContain("Apache License")
  expect(license.stdout).toContain("Pooya Parsa")
})

// 4. Errors and cleanup
it("Should reject an unknown root command with usage", () => {
  const result = run("other")

  expect(result.status).toBe(1)
  expect(result.stdout).toContain("docs")
})
