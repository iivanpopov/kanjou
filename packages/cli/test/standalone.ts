import { spawnSync } from "node:child_process"
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, beforeAll } from "vite-plus/test"

const directory = mkdtempSync(join(tmpdir(), "kanjou-"))
const bundle = join(directory, "kanjou.js")

beforeAll(() => {
  copyFileSync(new URL("../dist/kanjou.js", import.meta.url), bundle)
})
afterAll(() => rmSync(directory, { recursive: true, force: true }))

export const run = (...args: string[]) =>
  spawnSync(process.execPath, [bundle, ...args], {
    encoding: "utf8",
    cwd: directory,
    env: { PATH: directory },
  })
