import { chmodSync, rmSync } from "node:fs"
import { resolve } from "node:path"

import { catalog } from "@iivanpopov/guidance"

const guidance = import.meta.resolve("@iivanpopov/guidance")
const citty = import.meta.resolve("citty")
const licenses = await Promise.all([
  Bun.file(new URL("../NOTICE", guidance)).text(),
  Bun.file(new URL("../LICENSE", guidance)).text(),
  Bun.file(new URL("../LICENSE", citty)).text(),
])

const assets = { catalog: catalog(), licenses: licenses.join("\n") }

rmSync("dist", { recursive: true, force: true })

const result = await Bun.build({
  entrypoints: ["./src/kanjou.ts"],
  files: {
    [resolve("./src/assets.js")]: `export default ${JSON.stringify(assets)}\n`,
  },
  outdir: "dist",
  target: "node",
  format: "esm",
  minify: true,
  banner: "#!/usr/bin/env node",
})

if (!result.success) {
  throw new AggregateError(result.logs, "Failed to build @kanjou/cli")
}

chmodSync("dist/kanjou.js", 0o755)
