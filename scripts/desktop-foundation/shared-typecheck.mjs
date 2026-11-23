import fs from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
// Frozen source remains byte-for-byte immutable. Only import resolution in this
// generated candidate graph follows the former public API into its facade.
const root = process.cwd()
const source = path.resolve('scripts/desktop-foundation')
const frozen = path.join(source, 'fixtures/frozen-ipc')
const generated = path.resolve('.cache/shared-type-parity')
const kFacades = ['ffmpeg-manager', 'ytdlp-manager', 'ytdlp-kernel-host', 'path-helpers']
const copyPath = file => file.startsWith(frozen + path.sep) ? path.join(generated, 'frozen-ipc', path.relative(frozen, file)) : file
const rewire = (text, file) => text.replace(/(from\s+|import\()(['"])(\.[^'"]+)\2/g, (_match, prefix, quote, id) => {
  let target = path.resolve(path.dirname(file), id)
  if (kFacades.includes(path.basename(target)) && target.startsWith(path.join(root, 'apps/desktop/src/main') + path.sep)) target += '.compatibility'
  return `${prefix}${quote}${copyPath(target)}${quote}`
})
async function copy(directory) {
  for (const entry of await fs.readdir(directory, {withFileTypes:true})) {
    const file=path.join(directory,entry.name)
    if(entry.isDirectory()) await copy(file)
    else {
      const destination=copyPath(file)
      await fs.mkdir(path.dirname(destination),{recursive:true})
      await fs.writeFile(destination,rewire(await fs.readFile(file,'utf8'),file))
    }
  }
}
await copy(frozen)
const proof=path.join(source,'shared-type-parity.ts')
await fs.writeFile(path.join(generated,'shared-type-parity.ts'),rewire(await fs.readFile(proof,'utf8'),proof))
const config=JSON.parse(await fs.readFile(path.join(source,'tsconfig.parity.json'),'utf8'))
await fs.writeFile(path.join(generated,'tsconfig.json'),JSON.stringify({extends:path.join(source,'tsconfig.parity.json'),include:[],files:[path.join(generated,'shared-type-parity.ts'),...config.files.slice(1).map(file=>path.resolve(source,file))]},null,2))
const result=spawnSync('bunx',['--bun','tsc','--noEmit','-p',path.join(generated,'tsconfig.json')],{stdio:'inherit'})
if(result.status!==0)process.exit(result.status??1)
