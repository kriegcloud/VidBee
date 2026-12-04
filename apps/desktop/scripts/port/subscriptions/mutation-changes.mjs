// Diagnostic case references only. Comparison still uses the complete ordered
// observation; none of this reporting projection is an acceptance predicate.
export function mutationChanges(expected, actual) {
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right)
  const rows = (value) =>
    Array.isArray(value) && value[0] === 'array'
      ? value[1]
      : Array.isArray(value) && typeof value[0] !== 'string'
        ? value
        : undefined
  const before = rows(expected),
    after = rows(actual),
    cases = []
  if (before && after) {
    for (let index = 0; index < Math.max(before.length, after.length); index++) {
      if (same(before[index], after[index])) {
        continue
      }
      const row = before[index],
        fields = Array.isArray(row) && row[0] === 'object' ? Object.fromEntries(row[1]) : row
      const label = { index }
      for (const key of [
        'case',
        'method',
        'field',
        'name',
        'kind',
        'action',
        'mode',
        'outcome',
        'op',
        'label',
        'stage',
        'variant',
        'parent'
      ]) {
        if (typeof fields?.[key] === 'string') {
          label[key] = fields[key]
        }
      }
      cases.push(label)
    }
  }
  const paths = []
  const visit = (left, right, path) => {
    if (paths.length >= 16 || same(left, right)) {
      return
    }
    if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
      paths.push(path)
      return
    }
    if (!same(Object.keys(left), Object.keys(right))) {
      paths.push(`${path}.$keys`)
    }
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      if (paths.length >= 16) {
        break
      }
      if (Object.hasOwn(left, key) && Object.hasOwn(right, key)) {
        visit(left[key], right[key], `${path}.${key}`)
      } else {
        paths.push(`${path}.${key}`)
      }
    }
  }
  visit(expected, actual, '$')
  return { changedCases: cases, firstChangedPaths: paths }
}
