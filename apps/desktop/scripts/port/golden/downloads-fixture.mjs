import { cp, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const replyFixture = {
  threadId: '00000000-0000-4000-8000-000000000091',
  messageId: '00000000-0000-4000-8000-000000000092',
  mermaidMessageId: '00000000-0000-4000-8000-000000000090',
  runId: '00000000-0000-4000-8000-000000000093',
  artifactId: '00000000-0000-4000-8000-000000000094'
}

export async function buildDownloadsFixture(seed, profile, build, command) {
  const { threadId, messageId, mermaidMessageId, runId, artifactId } = replyFixture
  const mediaDir = path.join('agent-media', threadId, runId)
  await mkdir(path.join(seed, mediaDir), { recursive: true })
  // Preserve both synthetic inputs from the base recording for the byte-level API checks.
  await cp(
    new URL('./fixtures/downloads-artifact.mp4', import.meta.url),
    path.join(seed, mediaDir, 'fixture.mp4')
  )
  await cp(
    new URL('./fixtures/downloads-artifact-poster.png', import.meta.url),
    path.join(seed, mediaDir, 'poster.png')
  )
  const loopback = path.join(seed, 'loopback-fixtures')
  await command(path.join(build, 'resources/resources/ffmpeg/ffmpeg'), [
    '-v',
    'error',
    '-i',
    path.join(loopback, 'audio.wav'),
    '-map_metadata',
    '-1',
    '-c:a',
    'aac',
    '-f',
    'hls',
    '-hls_time',
    '1',
    '-hls_list_size',
    '0',
    path.join(loopback, 'audio-playlist.m3u8')
  ])

  const db = new DatabaseSync(path.join(seed, 'vidbee.db'))
  const stored = (table, id) =>
    JSON.parse(db.prepare(`SELECT data FROM ${table} WHERE id = ?`).get(id).data)
  try {
    db.exec('BEGIN')
    // Keep reply exports independent of the asynchronous source-cover paint.
    // The separate artifact/poster case still serves a real decoded PNG.
    db.exec(`UPDATE tasks SET input_json = json_remove(input_json, '$.thumbnail')
      WHERE id = 'golden-completed'`)
    const thread = stored('agent_threads', 'golden-thread')
    const message = stored('agent_messages', 'golden-message-assistant')
    const run = stored('agent_runs', 'golden-agent-run')
    const user = stored('agent_messages', 'golden-message-user')
    const userId = '00000000-0000-4000-8000-000000000095'
    Object.assign(thread, { id: threadId, leafId: messageId })
    const artifact = {
      id: artifactId,
      threadId,
      runId,
      kind: 'video',
      name: 'fixture.mp4',
      path: path.join(profile, mediaDir, 'fixture.mp4'),
      posterPath: path.join(profile, mediaDir, 'poster.png'),
      start: 0,
      end: 2,
      width: 160,
      height: 90
    }
    db.prepare(
      'INSERT INTO agent_threads (id, download_id, prompt_id, data) VALUES (?, ?, ?, ?)'
    ).run(threadId, thread.downloadId, thread.promptId, JSON.stringify(thread))
    const addMessage = db.prepare(
      'INSERT INTO agent_messages (id, thread_id, data) VALUES (?, ?, ?)'
    )
    addMessage.run(userId, threadId, JSON.stringify({ ...user, id: userId }))
    addMessage.run(
      messageId,
      threadId,
      JSON.stringify({
        ...message,
        id: messageId,
        parentId: userId,
        runId
      })
    )
    addMessage.run(
      mermaidMessageId,
      threadId,
      JSON.stringify({
        ...message,
        id: mermaidMessageId,
        parentId: userId,
        runId,
        text: 'The recording describes a clear river and a planned sunset visit.\n\n```mermaid\nflowchart TD\n  A[River] --> B[Sunset]\n```\n\n```mermaid\nflowchart LR\n  C[Notes] --> D[Archive]\n```'
      })
    )
    db.prepare('INSERT INTO agent_runs (id, thread_id, data) VALUES (?, ?, ?)').run(
      runId,
      threadId,
      JSON.stringify({ ...run, id: runId, messageId, taskIds: ['golden-completed'] })
    )
    db.prepare('INSERT INTO agent_artifacts (id, thread_id, data) VALUES (?, ?, ?)').run(
      artifactId,
      threadId,
      JSON.stringify(artifact)
    )
    db.prepare('UPDATE transcripts SET source_file_path = ? WHERE id = ?').run(
      path.join(profile, 'loopback-fixtures/video.mp4'),
      'golden-transcript'
    )
    // Force a real persistence failure for exactly one batch entry.
    db.exec(`CREATE TRIGGER golden_batch_admission_error BEFORE INSERT ON tasks
      WHEN json_extract(NEW.input_json, '$.url') LIKE '%/batch-admission-error.mp4'
      BEGIN SELECT RAISE(ABORT, 'Synthetic batch admission refused'); END`)
    // Use older terminal records so real fixture and lifecycle rows retain their
    // positions at the head of the library while the 500-row API limit is crossed.
    db.exec(`WITH RECURSIVE ids(n) AS (
      SELECT 1 UNION ALL SELECT n+1 FROM ids WHERE n < 510
    ) INSERT INTO tasks
      (id, kind, status, entered_status_at, priority, group_key, attempt, max_attempts,
        created_at, updated_at, input_json, progress_json)
      SELECT printf('golden-pagination-%03d', n), 'video', 'completed', 1700000000000+n,
        priority, group_key, 0, 0, 1700000000000+n, 1700000000000+n,
        json_object('url', printf('https://example.invalid/page/%03d',n), 'kind', 'video',
          'title', printf('Pagination fixture %03d',n)), progress_json
      FROM tasks, ids WHERE id = 'golden-completed'`)
    db.exec('COMMIT; PRAGMA wal_checkpoint(TRUNCATE)')
  } finally {
    db.close()
  }
}
