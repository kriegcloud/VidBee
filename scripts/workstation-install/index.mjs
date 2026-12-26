// Builds and installs VidBeep on this Linux workstation, in two separate steps.
//
//   bun run workstation:install --stage             build fork/main, unpack it beside the installed app, test it
//   bun run workstation:install --switch            back up the databases, then make the staged build the installed one
//   bun run workstation:install --switch --dry-run  every check of --switch, without a change
//
// --stage never changes what the owner starts. --switch refuses while VidBeep runs, and stops when the
// new build would upgrade a database until it is started again with --allow-upgrade.
// --home <folder> makes --switch work on another home folder, for tests.
import { homedir } from "node:os"
import { resolve } from "node:path"
import { parseArgs } from "node:util"
import { layout } from "./files.mjs"
import { stage } from "./stage.mjs"
import { switchBuild } from "./switch.mjs"

const usage =
  "Usage: bun run workstation:install --stage | --switch [--dry-run] [--allow-upgrade] [--home <folder>]"

const main = async () => {
  if (process.platform !== "linux") throw new Error("This command installs the Linux build only")
  const { values } = parseArgs({
    options: {
      stage: { type: "boolean" },
      switch: { type: "boolean" },
      "dry-run": { type: "boolean" },
      "allow-upgrade": { type: "boolean" },
      home: { type: "string" }
    }
  })
  const switchOnly = values["dry-run"] || values["allow-upgrade"] || values.home !== undefined
  if (values.stage === values.switch || (values.stage && switchOnly)) throw new Error(usage)
  if (values.stage) return stage(layout(homedir()))
  return switchBuild(layout(resolve(values.home ?? homedir())), {
    dryRun: values["dry-run"],
    allowUpgrade: values["allow-upgrade"]
  })
}

try {
  await main()
} catch (error) {
  console.error(`workstation:install: ${error.message}`)
  process.exitCode = 1
}
