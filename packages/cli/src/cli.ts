import { cac } from 'cac'
import consola from 'consola'

import { compare, compile, generate, unused } from './commands'
import { reportCliError } from './report'

const cli = cac('kanjou')

cli.command('compile', 'AOT-compile locale messages into JavaScript modules.').action(compile)
cli.command('generate', 'Generate locale .d.ts type declarations.').action(generate)
cli
  .command('compare', 'Cross-compare locale files and output missing keys for each.')
  .action(async () => {
    const result = await compare()
    if (result.hasDifferences) {
      process.exitCode = 1
    }
  })
cli
  .command('unused', 'Output unused keys from the base locale.')
  .option('--tsconfig <path>', 'Path to tsconfig.json file or directory.')
  .option(
    '--ignore-full-catalog-union',
    'Ignore dynamic keys whose type covers the entire catalog union.',
  )
  .action((options: { tsconfig?: string; ignoreFullCatalogUnion?: boolean }) =>
    unused({
      tsconfigPath: options.tsconfig,
      ignoreFullCatalogUnion: options.ignoreFullCatalogUnion,
    }),
  )

cli.addEventListener('command:*', () => {
  if (cli.options['help']) return
  consola.error(`Unknown command: ${cli.args.join(' ')}`)
  process.exitCode = 1
})

cli.help()

let pendingCommand = false
const onBeforeExit = (): void => {
  if (!pendingCommand) return
  pendingCommand = false
  consola.error('CLI command did not finish before process exit.')
  process.exitCode = 1
}

process.on('beforeExit', onBeforeExit)
try {
  const parsed = cli.parse(undefined, { run: false })
  if (!cli.matchedCommand && !parsed.options['help'] && cli.args.length === 0) {
    cli.outputHelp()
  } else if (cli.matchedCommand) {
    pendingCommand = true
    await cli.runMatchedCommand()
  }
} catch (err) {
  reportCliError(err)
} finally {
  pendingCommand = false
  process.off('beforeExit', onBeforeExit)
}
