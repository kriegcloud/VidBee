import assert from 'node:assert/strict'

/**
 * List the app's own migrations in order, each found by the version it ends with.
 * A fixture that names them one by one breaks with every new version.
 */
export function migrations(schema) {
  const found = Object.values(schema).filter(Array.isArray).flatMap(statements => {
    const version = /^PRAGMA user_version=(\d+)$/.exec(statements.at(-1))
    return version ? [{ version: Number(version[1]), statements }] : []
  }).sort((a, b) => a.version - b.version)
  assert.deepEqual(found.map(({ version }) => version),
    Array.from({ length: schema.schemaVersion }, (_, index) => index + 1),
    'Every Parties schema version needs exactly one migration')
  return found
}

/** Bring a fixture database from one version to another inside the caller's transaction. */
export function migrate(db, schema, from, to) {
  for (const { version, statements } of migrations(schema)) {
    if (version <= from || version > to) continue
    for (const ddl of statements) db.exec(ddl)
  }
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, to)
}
