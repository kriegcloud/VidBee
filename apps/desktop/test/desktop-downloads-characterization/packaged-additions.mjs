import assert from 'node:assert/strict'
import { mainInspector } from '../../../../scripts/desktop-foundation/inspector.mjs'
// Runs only inside the already verified, fresh, offline foundation worker.
export async function packagedAdditions(owned, cdp, mutation) {
  const main = await mainInspector(owned)
  try {
    const setup = await main.evaluate(
      `(()=>{const electron=process.mainModule.require('electron');globalThis.__downloadsDialog=electron.dialog.showSaveDialog;electron.dialog.showSaveDialog=async()=>({canceled:false,filePath:${JSON.stringify(`${owned.run}/downloads-fixture.png`)}});return true})()`
    )
    assert(!setup.exceptionDetails, JSON.stringify(setup.exceptionDetails))
    if (mutation === 'binary-write') {
      const altered = await main.evaluate(
        `(()=>{const fs=process.mainModule.require('node:fs/promises');globalThis.__downloadsWrite=fs.writeFile;fs.writeFile=(file,data,...args)=>__downloadsWrite(file,file===${JSON.stringify(`${owned.run}/downloads-fixture.png`)}?Buffer.from(data).reverse():data,...args);return true})()`
      )
      assert(!altered.exceptionDetails, JSON.stringify(altered.exceptionDetails))
    }
    const result = await cdp.evaluate(
      `(async()=>{const invoke=(name,...args)=>window.electron.ipcRenderer.invoke(name,...args);const trace=[];const file=${JSON.stringify(`${owned.run}/downloads-fixture.png`)};const data=new Uint8Array([0,1,127,128,255]).buffer;trace.push(['save',await invoke('fs.saveBinaryFile',{data,defaultFileName:'../synthetic'})]);trace.push(['exists',await invoke('fs.fileExists',file)]);trace.push(['thumbnail-data',await invoke('thumbnail.getThumbnailPath','data:image/png;base64,iVBORw0KGgo=')]);const payload={kind:'caption',sourceTitle:'Fixture',quote:{quote:'Synthetic offline caption',before:'',after:'',startMs:0,endMs:1000}};for(let n=0;n<2;n++){try{const png=await invoke('window.captureShareCard',payload),bytes=new Uint8Array(png);trace.push(['capture',n,{bytes:Array.from(bytes),length:bytes.length,signature:Array.from(bytes.slice(0,8)),width:new DataView(png).getUint32(16),height:new DataView(png).getUint32(20)}])}catch(error){trace.push(['capture-error',n,{name:error.name,message:error.message}])}}return trace})()`
    )
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    const read = await main.evaluate(
      `(()=>{const fs=process.mainModule.require('node:fs');return Array.from(fs.readFileSync(${JSON.stringify(`${owned.run}/downloads-fixture.png`)}))})()`
    )
    assert(!read.exceptionDetails)
    const deletion = await cdp.evaluate(
      `window.electron.ipcRenderer.invoke('fs.deleteFile',${JSON.stringify(`${owned.run}/downloads-fixture.png`)})`
    )
    assert(!deletion.exceptionDetails)
    return {
      interactions: result.result.value,
      fileBytes: read.result.value,
      deletion: deletion.result.value
    }
  } finally {
    await main.evaluate(
      `(()=>{if(globalThis.__downloadsWrite){process.mainModule.require('node:fs/promises').writeFile=__downloadsWrite;delete globalThis.__downloadsWrite}return true})()`
    )
    await main.evaluate(
      `(()=>{process.mainModule.require('electron').dialog.showSaveDialog=globalThis.__downloadsDialog;delete globalThis.__downloadsDialog;return true})()`
    )
    main.close()
  }
}
