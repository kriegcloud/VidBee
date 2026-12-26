// Run explicitly for development and before Linux packaging. Inference never downloads files.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { faceRuntime as pins } from '../../package.json' with { type: 'json' }

const root = dirname(fileURLToPath(import.meta.url))
const models = join(root, 'models')
const files = [
  ['face_detection_yunet', '2023mar', '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4'],
  ['face_recognition_sface', '2021dec', '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79']
]
// Python parts that the worker never loads: the shared library, Tcl/Tk, headers, manuals and pip's installer.
const unused = /^(include|share|lib\/(libpython|libtcl|tcl|tk|itcl|thread|python3\.12\/(tkinter|idlelib|turtledemo|ensurepip|pydoc_data|lib-dynload\/_tkinter)))/
// The worker runs with -B from a read-only folder, so ship the bytecode of what it imports. Unchecked
// files ignore source times, which packaging changes. Relative names keep build paths out of them.
const bytecode = `
import locale, os, py_compile, shutil, sys  # argparse loads locale and shutil late
sys.path.insert(0, sys.argv[1])
import worker
worker.load_cv2()
for module in list(sys.modules.values()):
    file = getattr(module, '__file__', None) or ''
    if file.startswith(sys.prefix + os.sep) and file.endswith('.py'):
        py_compile.compile(file, dfile=os.path.relpath(file, sys.prefix), doraise=True,
                           invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH)
`
const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const stage = mkdtempSync(join(root, '.stage-'))
try {
  mkdirSync(models, { recursive: true })
  for (const [name, version, hash] of files) {
    const file = name + '_' + version + '.onnx'
    const target = join(models, file)
    if (existsSync(target) && digest(target) === hash) continue
    const tmp = join(stage, file)
    if (process.env.VIDBEE_FACE_MODELS) cpSync(join(process.env.VIDBEE_FACE_MODELS, file), tmp)
    else {
      const url = 'https://media.githubusercontent.com/media/opencv/opencv_zoo/' + pins.opencvZoo + '/models/' + name + '/' + file
      const response = await fetch(url, { signal: AbortSignal.timeout(120000) })
      if (!response.ok) throw new Error('Model download failed for ' + file)
      writeFileSync(tmp, new Uint8Array(await response.arrayBuffer()))
    }
    if (digest(tmp) !== hash) throw new Error('Unexpected model digest for ' + file)
    renameSync(tmp, target)
  }
  if (process.platform === 'linux') {
    const target = join(root, 'runtime')
    const build = join(stage, 'runtime')
    const fingerprint = JSON.stringify([pins, process.arch, 'bytecode-2', 'stripped'])
    const marker = join(target, 'versions.json')
    if (!existsSync(marker) || readFileSync(marker, 'utf8') !== fingerprint) {
      const uv = (...args) => execFileSync('uv', args, { encoding: 'utf8' }).trim()
      uv('python', 'install', '--no-bin', pins.python)
      const python = uv('python', 'find', '--managed-python', '--no-project', pins.python)
      const source = dirname(dirname(python))
      cpSync(source, build, { recursive: true, verbatimSymlinks: true, filter: (path) =>
        !path.includes('__pycache__') && !path.endsWith('/site-packages') && !unused.test(relative(source, path)) })
      const executable = join(build, 'bin/python3.12')
      uv('pip', 'install', '--target', join(build, 'lib/python3.12/site-packages'), '--only-binary=:all:',
        '--python', executable, '--no-deps', 'numpy==' + pins.numpy, 'opencv-python-headless==' + pins['opencv-python-headless'])
      // Haar cascades of the older OpenCV detectors.
      rmSync(join(build, 'lib/python3.12/site-packages/cv2/data'), { recursive: true })
      execFileSync(executable, ['-I', '-B', '-c', 'import cv2, numpy; assert cv2.FaceDetectorYN and cv2.FaceRecognizerSF'])
      execFileSync(executable, ['-I', '-B', '-c', bytecode, root])
      writeFileSync(join(build, 'versions.json'), fingerprint)
      if (existsSync(target)) renameSync(target, join(stage, 'previous'))
      renameSync(build, target)
    }
  }
  console.log('Face recognition assets ready')
} finally {
  rmSync(stage, { recursive: true, force: true })
}
