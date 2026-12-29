import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import * as Effect from 'effect/Effect'
import { sourceLoader, root } from './source-harness.mjs'
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return{promise,resolve,reject}}
const turns=async()=>{for(let i=0;i<40;i++)await Promise.resolve()}
// A `start` replaces the arguments and the folder of a start, and looks at the app itself instead of its trace.
export async function bootObservations(onlyMode, start) {
  const out=[]
  for(const mode of onlyMode ? [onlyMode] : ['normal','background','from-cli','windows-login','nonfatal','queue-failure','ffmpeg-failure','renderer-failure','kernel-first','renderer-first','fallback','macos','auth-pending']) {
    const trace=[],windows=[],app=new EventEmitter(),ipcMain=new EventEmitter(),readiness=deferred(),ffmpeg=deferred(),kernel=deferred()
    const library=deferred();let confirm=false,closeToTray=true,kernelCallback;const timers=[],shutdown=[deferred(),deferred(),deferred()]
    const quitHost=sourceLoader({'../utils/logger':{warn:(...args)=>trace.push(['quit:warn',...args])},'./quit-confirmation-host':{allowAppQuit:()=>trace.push(['allowQuit'])},'./ai-prompt-runner':{stopAllPromptRuns:()=>{trace.push(['stop:prompts']);return shutdown[0].promise}},'./agent-chat-runner':{stopAllAgentRuns:()=>{trace.push(['stop:agents']);return shutdown[1].promise}},'./task-queue-host':{stopAcquiredDesktopTranscription:()=>undefined,stopDesktopInstagramProfileMappings:()=>{trace.push(['stop:mappings']);return shutdown[2].promise}}})('apps/desktop/src/main/lib/app-quit.ts')
    const record=name=>(...args)=>trace.push([name,...args])
    Object.assign(app,{focus:record('app:focus'),isPackaged:true,getPath:()=>'/synthetic/profile',setPath:record('setPath'),setName:record('name'),
      commandLine:{appendSwitch:record('switch')},requestSingleInstanceLock:()=>{trace.push(['lock']);return true},
      whenReady:()=>{trace.push(['whenReady']);return readiness.promise},getLoginItemSettings:()=>({wasOpenedAtLogin:mode==='windows-login'}),
      setAsDefaultProtocolClient:()=>false,quit:record('quit'),relaunch:record('relaunch'),getAppPath:()=>'/synthetic/app'})
    class Window extends EventEmitter {
      visible=false;destroyed=false
      webContents=Object.assign(new EventEmitter(),{isDestroyed:()=>false,isCrashed:()=>false,
        setWindowOpenHandler:record('openHandler'),send:record('send'),getURL:()=> 'vidbee://renderer/index.html'})
      constructor(options){super();windows.push(this);trace.push(['window',options])}
      loadURL=async url=>trace.push(['loadURL',url])
      isDestroyed=()=>this.destroyed;isVisible=()=>this.visible;isMinimized=()=>false
      show=()=>{this.visible=true;trace.push(['show']);this.emit('show')};hide=()=>{this.visible=false;trace.push(['hide']);this.emit('hide')}
      focus=record('focus');moveTop=record('moveTop')
      // Like Electron: a 'close' that nothing prevents destroys the window and reports 'closed'.
      close=()=>{let kept=false;this.emit('close',{preventDefault:()=>{kept=true;trace.push(['preventDefault'])}})
        if(!kept){this.destroyed=true;this.emit('closed')}}
    }
    Window.getAllWindows=()=>windows.filter(window=>!window.destroyed)
    const log=Object.fromEntries(['info','warn','error','initialize'].map(k=>[k,record(`log:${k}`)]));log.scope=()=>log
    const noop=()=>{},videos={opened:0,tasks:{queued:0,'retry-scheduled':0,running:0}}
    const overrides={
      $process:{argv:['fixture',...(start?.argv??(mode==='background'?['--background']:mode==='from-cli'?['--from-cli']:[]))],cwd:()=>start?.folder??'/synthetic/start',env:{},platform:mode==='windows-login'?'win32':mode==='macos'?'darwin':'linux',on:record('process:on')},
      $setTimeout:(fn,ms)=>{timers.push({fn,ms});return{unref(){}}},
      electron:{app,BrowserWindow:Window,ipcMain,protocol:{registerSchemesAsPrivileged:record('schemes'),registerFileProtocol:record('fileProtocol')}},
      'electron-log/main':log,'./logging/ElectronLog.driver':{electronLog:log},'@electron-toolkit/utils':{electronApp:{setAppUserModelId:record('modelId')},optimizer:{}},
      '../../build/icon.png?asset':'fixture-icon','./config/logger-config':{configureLogger:record('configure')},
      './settings':{settingsManager:{applyFreshInstallLocale:record('freshLocale'),get:k=>k==='closeToTray'?closeToTray:false}},
      './ipc':{services:{app:{},settings:{},window:{}}},
      './lib/import-local-media':{localMediaKind:()=>null},
      './lib/agent-artifacts':{registerAgentArtifactProtocol:record('artifactProtocol')},
      './lib/privileged-schemes':{installPrivilegedSchemeCollector:()=>record('flushSchemes')},
      './lib/auth-client':{setupDesktopAuth:record('auth'),registerDesktopAuthProtocol:()=>false,isDesktopAuthCallback:()=>false,AUTH_PROTOCOL:'fixture-auth'},
      './lib/ipc-coalescer':{createKeyedCoalescer:()=>({flush:noop,enqueue:noop})},
      './lib/subscriptions-host':{getDesktopSubscriptions:()=>({on:record('subscriptions:on')}),listDesktopSubscriptionsSnapshot:async()=>[],
        startDesktopSubscriptions:async()=>{trace.push(['subscriptions:start']);if(mode==='nonfatal')throw Error('subscriptions')},stopDesktopSubscriptions:async()=>record('subscriptions:stop')()},
      './lib/ffmpeg-manager':{ffmpegManager:{initialize:()=>{trace.push(['ffmpeg:start']);return ffmpeg.promise}}},
      './lib/ytdlp-kernel-host':{initializeYtDlpKernelService:()=>({on:(event,fn)=>{trace.push(['kernel:on',event]);kernelCallback=fn},startBackgroundUpdates:record('kernel:background'),prepare:()=>{trace.push(['kernel:prepare']);return kernel.promise}}),stopYtDlpKernelService:record('kernel:stop')},
      './lib/window-state':{getMainWindowState:()=>({width:901,height:702,maximized:true}),rememberMainWindowState:record('rememberWindow')},
      './lib/renderer-console-log':{createRendererConsoleLogGate:()=>({flush:record('console:flush')})},
      './lib/download-facade':{downloadEngine:{restoreActiveDownloads:record('download:restore'),on:record('download:on'),flushDownloadSession:record('download:flush')}},
      './lib/task-queue-migrate':{runDesktopTaskQueueMigration:()=>{trace.push(['migration']);if(mode==='nonfatal')throw Error('migration')}},
      './lib/task-queue-host':{getDesktopTaskQueue:()=>({}),startDesktopTaskQueue:async()=>{trace.push(['queue:start']);if(mode==='queue-failure')throw Error('queue')}},
      // It only listens to the queue, so the start has nothing to record for it.
      './lib/legacy/FailurePause.driver':{startFailurePause:noop},
      // It only waits for a video window that wants Clear voice.
      './lib/legacy/ClearVoice.driver':{startClearVoice:noop},
      '../shared/VideoWindow.model':sourceLoader()('apps/desktop/src/shared/VideoWindow.model.ts'),
      // Without a file in the arguments, the real rules must find nothing to open.
      './lib/LaunchTargets.model':sourceLoader()('apps/desktop/src/main/lib/LaunchTargets.model.ts'),
      './lib/legacy/VideoWindows.driver':{startVideoWindows:host=>Object.assign(videos,{host,count:()=>videos.opened,windows:()=>[],open:request=>Effect.sync(()=>{videos.opened++;trace.push(['videoWindow:open',request])})})},
      './lib/video-library-host':{startVideoLibraryFiles:async()=>{trace.push(['library:start']);if(mode==='quit-during-library')await library.promise;if(mode==='nonfatal')throw Error('library')}},
      './lib/transcript-host':{importLocalMediaForTranscription:async paths=>{trace.push(['import',paths]);return{imported:[],rejected:[]}},startIdleMinimalModelFill:record('idle'),startAutoTranscription:record('transcription'),subscribeTranscriptBroadcasts:record('transcript:broadcast')},
      './local-api':{startExtensionApiServer:async()=>record('api:start')(),stopExtensionApiServer:async()=>record('api:stop')()},
      './tray':{createTray:record('tray'),destroyTray:record('tray:destroy')},
      './utils/auto-launch':{applyAutoLaunchSetting:record('login')},'./utils/dock':{applyDockVisibility:record('dock')},
      './lib/share-capture-window':{destroyShareCaptureWindow:record('capture:destroy'),isAppWindow:()=>true},
      './lib/quit-confirmation-host':{deferAppQuitIfNeeded:()=>{trace.push(['confirm',confirm]);return confirm}},
      './lib/quit-confirmation':sourceLoader()('apps/desktop/src/main/lib/quit-confirmation.ts'),
      './lib/queue-ref':{peekDesktopTaskQueueRef:()=>({stats:()=>({byStatus:videos.tasks})})},
      './lib/app-quit':quitHost,
      './lib/player-host':{stopPlayerHost:record('player:stop'),trimPlayerPreviews:noop},
      './lib/extension-cookies':{removeLiveCookieFiles:noop,removeOldTempFiles:noop},
      './lib/legacy/DesktopEventLog.entry':{recordDesktopEvent:()=>{},startDesktopEventLog:()=>{}},
      $require:id=>{if(id.startsWith('node:')||id.startsWith('@shared/')||id==='effect/Effect'||id==='./lib/startup-dependencies'||id==='./lib/start-again')return undefined;return{} }
    }
    if(start?.expose)overrides.$transform=(source,file)=>file==='apps/desktop/src/main/index.ts'?`${source}\nexport { ${start.expose.join(', ')} }`:source
    const main=sourceLoader(overrides)('apps/desktop/src/main/index.ts')
    await start?.launch?.(app)
    readiness.resolve();await turns()
    if(start){
      const finishTools=async()=>{ffmpeg.resolve();kernel.resolve();await turns()}
      const loadPage=()=>{windows[0].emit('ready-to-show');ipcMain.emit('app:renderer-ready',{sender:windows[0].webContents})}
      const kernelReady=()=>kernelCallback({ready:true,state:'up-to-date',source:'bundled',progress:null,preparationStep:null,error:null,nodeVersion:'fixture-node',ytDlpVersion:'fixture-ytdlp'})
      await start.observe({app,finishTools,kernelReady,loadPage,main,setCloseToTray:value=>{closeToTray=value},take:()=>trace.splice(0),turns,videos,windows})
      return
    }
    assert.equal(windows.length,1, JSON.stringify(trace))
    const beforeTools=trace.map(x=>x[0]);assert(!beforeTools.includes('migration'));assert(beforeTools.includes('idle'))
    if(mode==='kernel-first'){kernel.resolve();await turns();assert(!trace.some(x=>x[0]==='migration'));trace.push(['kernelDoneFfmpegPending']);ffmpeg.resolve()}
    else {if(mode==='ffmpeg-failure')ffmpeg.reject(Error('ffmpeg'));else ffmpeg.resolve();await turns();assert(!trace.some(x=>x[0]==='migration'));kernel.resolve()}
    await turns()
    if(mode==='quit-during-library'){
      assert(trace.some(([event])=>event==='library:start'))
      const quit=quitHost.prepareAppQuit()
      library.resolve()
      await turns()
      assert(!trace.some(([event])=>['transcription','transcript:broadcast','api:start'].includes(event)))
      assert.equal(trace.filter(([event])=>event==='idle').length,1)
      shutdown.forEach(item=>item.resolve())
      await quit
      continue
    }
    if(mode==='second-launch'){
      const launch=()=>{const start=trace.length;app.emit('second-instance',{},['vidbee','--from-second','vidbee://open','package.json'],root);return trace.slice(start).filter(([event])=>['relaunch','focus','moveTop','show'].includes(event))}
      const running=launch()
      const quit=quitHost.prepareAppQuit()
      const quitting=launch()
      shutdown.forEach(item=>item.resolve())
      await quit
      out.push({mode,running,quitting,prepared:launch()})
      continue
    }
    if(mode==='recreate-window'){
      const listeners=()=>[trace.filter(([event])=>event==='download:on').map(([,event])=>event),ipcMain.listenerCount('error:renderer')]
      const first=listeners()
      main.createWindow()
      assert.equal(windows.length,2)
      out.push({mode,first,second:listeners()})
      continue
    }
    for(const status of [{ready:false,state:'preparing',source:null,progress:20,preparationStep:'copying',error:null,nodeVersion:null,ytDlpVersion:null},{ready:true,state:'up-to-date',source:'bundled',progress:null,preparationStep:null,error:null,nodeVersion:'fixture-node',ytDlpVersion:'fixture-ytdlp'}]){kernelCallback(status);kernelCallback(status)}
    const window=windows[0],visibility=[]
    visibility.push(window.visible);
    if(mode==='auth-pending')app.emit('open-url',{preventDefault:record('url:preventDefault')},'vidbee://continue')
    if(mode==='renderer-first')ipcMain.emit('app:renderer-ready',{sender:window.webContents})
    window.emit('ready-to-show');visibility.push(window.visible)
    if(mode==='fallback'){window.webContents.emit('did-finish-load');for(const timer of timers.filter(t=>t.ms===5000))timer.fn()}else ipcMain.emit('app:renderer-ready',{sender:window.webContents});visibility.push(window.visible)
    // The window state events are asserted here and kept out of the recorded trace.
    const beforeMaximize=trace.length
    window.emit('maximize');window.emit('unmaximize')
    assert.deepEqual(trace.splice(beforeMaximize),[['send','window-maximized'],['send','window-unmaximized']])
    app.emit('window-all-closed')
    const event=()=>({preventDefault:record('preventDefault')})
    if(mode==='renderer-failure')window.webContents.emit('unresponsive')
    window.emit('close',event());visibility.push(window.visible)
    closeToTray=false;confirm=true;window.emit('close',event())
    app.emit('before-quit',event());confirm=false;app.emit('before-quit',event());await turns()
    window.emit('close',event());assert(!quitHost.isAppQuitPrepared());if(window.destroyed){app.emit('activate');assert.equal(windows.length,1)}trace.push(['shutdown:pending',quitHost.isAppQuitting()]);shutdown[2].resolve();shutdown[0].resolve();await turns();assert(!quitHost.isAppQuitPrepared());trace.push(['shutdown:lastPending']);shutdown[1].reject(Error('stop agents'));await turns();assert(quitHost.isAppQuitPrepared());app.emit('before-quit',event());app.emit('window-all-closed');if(!window.destroyed)window.emit('closed');app.emit('will-quit');await turns()
    // Preserve full vectors, replacing only host objects/functions that are not wire values.
    const safe=(value,seen=[])=>{if(typeof value==='function')return '<function>';if(value instanceof Error)return{name:value.name,message:value.message};if(seen.includes(value))return'<reference>';if(Array.isArray(value))return value.map(v=>safe(v,[...seen,value]));if(value&&typeof value==='object'){if(value===window)return'<window>';return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,safe(v,[...seen,value])]))}return value}
    out.push({mode,beforeTools,visibility,trace:safe(trace)})
  }
  return JSON.parse(JSON.stringify(out).split(root.slice(0,-1)).join('<checkout>'))
}
