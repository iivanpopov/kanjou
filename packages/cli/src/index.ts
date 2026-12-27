import { guidance, nativeAdapter } from "@iivanpopov/guidance"

import { version } from "../package.json"
import assets from "./assets.js"

const HELP = `Usage: kanjou [options] [command]

Kanjou command-line tools

Options:
  -V, --version   Show the version number
  --license       Show license notices
  -h, --help      Show help

Commands:
  docs            Search and read guides offline
  help [command]  Show help for a command

Find a guide: kanjou docs search "<task>"`

let docsCommand: ((args: string[]) => string) | undefined

const parseRoot = (argv: string[]) => {
  let showHelp = false
  let showVersion = false
  let showLicense = false
  let index = 0

  while (index < argv.length) {
    const token = argv[index]
    if (token === "--") {
      index++
      break
    }
    if (token === "--help" || token === "-h") showHelp = true
    else if (token === "--version" || token === "-V") showVersion = true
    else if (token === "--license") showLicense = true
    else if (token.length > 1 && token[0] === "-") {
      throw new Error(`Unknown option "${token}". Run 'kanjou --help' for usage.`)
    } else break
    index++
  }

  return { showHelp, showVersion, showLicense, positionals: argv.slice(index) }
}

export const runCli = (argv: string[]) => {
  const flags = parseRoot(argv)
  if (flags.showVersion) return version
  if (flags.showLicense) return assets.licenses
  if (flags.showHelp || flags.positionals.length === 0) return HELP

  const [first, ...rest] = flags.positionals
  if (first === "help") {
    const [target, ...helpArgs] = rest
    if (!target || target === "--help" || target === "-h") return HELP
    if (target === "docs") {
      docsCommand ??= guidance(nativeAdapter("kanjou"), assets.catalog)
      return docsCommand([...helpArgs, "--help"])
    }
    throw new Error(`Unknown command "${target}". Run 'kanjou --help' for usage.`)
  }

  if (first === "docs") {
    docsCommand ??= guidance(nativeAdapter("kanjou"), assets.catalog)
    return docsCommand(rest)
  }

  throw new Error(`Unknown command "${first}". Run 'kanjou --help' for usage.`)
}
