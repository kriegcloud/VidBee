"""Run all 22 git-base builders in a disposable, fully disk-poisoned workspace."""
from pathlib import Path
import json
import os
import shutil
import subprocess
import tempfile

root = Path.cwd()
# Disk-backed scratch; never touch the owner's sources or live profile.
with tempfile.TemporaryDirectory(prefix='r3-base-markers-', dir=root / '.cache') as tmp:
    mirror = Path(tmp)
    tracked = subprocess.check_output(['git', 'ls-files', '-z']).decode().split('\0')
    marked = 0
    for name in tracked:
        source = root / name
        if not source.is_file() or source.suffix not in ('.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx', '.json', '.jsonc'):
            continue
        target = mirror / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        if (name.startswith('apps/desktop/src/') or (name.startswith('packages/') and '/src/' in name)) and source.suffix in ('.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx') and not name.endswith('.d.ts'):
            with target.open('a') as stream:
                stream.write('\nthrow new Error("R3_BASE_DISK_MARKER");\n')
            marked += 1
    git_dir = subprocess.check_output(['git', 'rev-parse', '--absolute-git-dir'], text=True).rstrip('\n')
    (mirror / '.git').write_text(f'gitdir: {git_dir}\n')
    packages = {}
    for manifest in root.glob('packages/*/package.json'):
        packages[json.loads(manifest.read_text())['name']] = manifest.parent.relative_to(root)

    def link_modules(source, target):
        target.mkdir(parents=True, exist_ok=True)
        for entry in source.iterdir():
            dest = target / entry.name
            if entry.name == '@vidbee':
                dest.mkdir(exist_ok=True)
                for pkg in entry.iterdir():
                    name = '@vidbee/' + pkg.name
                    os.symlink(mirror / packages[name] if name in packages else pkg.resolve(), dest / pkg.name)
            else:
                os.symlink(entry.resolve(), dest)

    for modules in [root / 'node_modules', root / 'apps/desktop/node_modules', *root.glob('packages/*/node_modules')]:
        if modules.is_dir():
            link_modules(modules, mirror / modules.relative_to(root))
    ui = (root / 'apps/desktop/test/renderer-transcript-playback-ui.spec.ts').read_text()
    helpers = ui[ui.index('const reactStubs ='):ui.index('let baseFly:')]
    prefix = '''// @vitest-environment happy-dom
import {it} from '@effect/vitest';
import path from 'node:path';
import * as esbuild from 'esbuild';
import {bundleBase,loadBaseEntry,loadCjs,loadBaseVideoJsReaders,bundleLegacyComponent,bundleLegacyMediaHook,evaluateShareCaptureMainEntry,gitText,resolveGitPath,gitWorkspacePlugin} from './transcript-playback-bundle';
const root=process.cwd();
'''
    entries = ['lib/transcript-playback-position.ts','lib/transcript-playback.ts','store/transcript-playback.ts','lib/transcript-playlist.ts','store/transcript-playlist.ts','lib/transcript-player-frame.ts','lib/transcript-playlist-fly.ts','store/transcript-playback-cues.ts','lib/transcript-playback-source.ts','lib/transcript-detail-merge.ts','store/transcripts.ts','lib/transcript-library.ts']
    body = ''
    for entry in entries:
        body += f"it('base entry {entry}',async()=>{{await loadBaseEntry('apps/desktop/src/renderer/src/{entry}');}});\n"
    for component in ['TranscriptPlaybackHost','TranscriptPlaybackBar','TranscriptVideoJsPlayer','TranscriptPlaybackBarView','TranscriptPlayerNotice']:
        body += f"it('base component {component}',async()=>{{loadCjs(await bundleLegacyComponent('apps/desktop/src/renderer/src/components/transcript/{component}.tsx'));}});\n"
    for name, expr in [('readers', 'await loadBaseVideoJsReaders()'), ('media hook', 'loadCjs(await bundleLegacyMediaHook())'), ('position hook', "loadCjs(await bundleLegacyComponent('apps/desktop/src/renderer/src/hooks/use-transcript-playback-position.ts'))"), ('fly builder', "loadCjs(await bundleHook('apps/desktop/src/renderer/src/lib/transcript-playlist-fly.ts','legacy'))"), ('share entry', "await evaluateShareCaptureMainEntry('legacy',[])")]:
        body += f"it('base {name}',async()=>{{{expr};}});\n"
    spec = 'apps/desktop/test/r3-base-disk-marker.spec.ts'
    (mirror / spec).write_text(prefix + helpers + body)
    assert marked >= 1662, f'Expected at least 1662 poisoned sources, got {marked}'
    print(f'Poisoned {marked} desktop/all-workspace implementation sources', flush=True)
    report = mirror / 'builder-results.json'
    result = subprocess.run(['bunx','--bun','vitest','run',spec,'--reporter=json',f'--outputFile={report}'], cwd=mirror, env={**os.environ, 'CI':'true'})
    if result.returncode:
        raise SystemExit(result.returncode)
    results = json.loads(report.read_text())
    cases = [case for suite in results['testResults'] for case in suite['assertionResults']]
    assert results['numTotalTests'] == 22 and results['numPassedTests'] == 22, results
    assert results['numPendingTests'] == 0 and results['numTodoTests'] == 0, results
    assert len(cases) == 22 and all(case['status'] == 'passed' for case in cases), cases
    print('22/22 base builders loaded with disk markers', flush=True)
