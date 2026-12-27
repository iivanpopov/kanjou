import { resolve } from "node:path"

import { expect, it } from "vite-plus/test"

import { run } from "./standalone"

const options = { warmupTime: 500, time: 2000, iterations: 100 }

const cases = [{ name: "help", args: ["--help"], expected: "Usage: kanjou" }]

for (const { name, args, expected } of cases) {
  it(`kanjou ${args.join(" ")}`, async ({ bench }) => {
    const baseline = resolve(import.meta.dirname, "../bench", `${name}.json`)
    const execute = () => {
      const result = run(...args)
      if (result.error) throw result.error
      if (result.status !== 0) throw new Error(result.stderr || `CLI exited with ${result.status}`)
      return result.stdout
    }

    expect(execute()).toContain(expected)

    if (process.env.VITE_WRITE_BENCH === "1") {
      await bench("baseline", { writeResult: baseline }, execute).run(options)
      return
    }

    await bench.compare(bench.from("baseline", baseline), bench("current", execute), options)
  })
}
