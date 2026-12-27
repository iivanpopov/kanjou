import { catalog } from "@iivanpopov/guidance"

const guidance = import.meta.resolve("@iivanpopov/guidance")
const citty = import.meta.resolve("citty")
const licenses = await Promise.all([
  Bun.file(new URL("../NOTICE", guidance)).text(),
  Bun.file(new URL("../LICENSE", guidance)).text(),
  Bun.file(new URL("../LICENSE", citty)).text(),
])

const assets = { catalog: catalog(), licenses: licenses.join("\n") }

await Bun.build({
  entrypoints: ["./src/kanjou.ts"],
  files: {
    "./src/assets.js": `export default ${JSON.stringify(assets)}\n`,
  },
  compile: { outfile: "dist/kanjou", aot: true, trim: true, functionSource: false },
})
