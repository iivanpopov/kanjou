import { cittyAdapter, guidance } from "@iivanpopov/guidance"
import { defineCommand, showUsage } from "citty"

import { version } from "../package.json"
import assets from "./assets.js"

export const cli = defineCommand({
  meta: {
    name: "kanjou",
    version,
    description: "Kanjou command-line tools",
  },
  args: {
    license: {
      type: "boolean",
      description: "Show license notices",
    },
  },
  subCommands: {
    docs: guidance(cittyAdapter("kanjou"), assets.catalog),
  },
  async run(context) {
    if (context.args._.length > 0) return
    if (context.args.license) {
      console.log(assets.licenses)
      return
    }
    await showUsage(context.cmd)
  },
})
