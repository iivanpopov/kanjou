import { spawnSync } from "node:child_process"
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, beforeAll } from "vite-plus/test"

const directory = mkdtempSync(join(tmpdir(), "kanjou-"))
const executable = process.platform === "win32" ? "kanjou.exe" : "kanjou"
const binary = join(directory, executable)

beforeAll(() => {
  copyFileSync(new URL(`../dist/${executable}`, import.meta.url), binary)
})
afterAll(() => rmSync(directory, { recursive: true, force: true }))

export const run = (...args: string[]) =>
  spawnSync(binary, args, { encoding: "utf8", cwd: directory, env: { PATH: directory } })
