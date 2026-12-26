// The measuring functions as they were before the runtime performance work.
// The parity tests compare the present code with them.
import * as A from 'effect/Array'
import * as O from 'effect/Option'
import * as P from 'effect/Predicate'
import * as Str from 'effect/String'

export const measureFrame = (text) => {
  let utf8 = 0
  let structure = 1
  let quoted = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const code = O.getOrElse(Str.charCodeAt(i)(text), () => 0)
    if (code < 128) {
      utf8++
    } else if (code < 2048) {
      utf8 += 2
    } else if (
      code >= 55_296 &&
      code <= 56_319 &&
      i + 1 < text.length &&
      O.getOrElse(Str.charCodeAt(i + 1)(text), () => 0) >= 56_320 &&
      O.getOrElse(Str.charCodeAt(i + 1)(text), () => 0) <= 57_343
    ) {
      utf8 += 4
      i++
      continue
    } else {
      utf8 += 3
    }
    if (escaped) {
      escaped = false
    } else if (quoted && code === 92) {
      escaped = true
    } else if (code === 34) {
      quoted = !quoted
    } else if (!quoted && (code === 44 || code === 58 || code === 91 || code === 123)) {
      structure++
    }
  }
  return { utf8, retained: 4 * text.length + utf8 + 128 * structure }
}
const valueBudget = 1024 * 1024 * 1024
const overBudgetPrefix = Math.floor(valueBudget / (32 + 128 + 128)) + 1
const hasOversizedPrefix = (values) => {
  if (values.length < overBudgetPrefix) {
    return false
  }
  for (let index = 0; index < overBudgetPrefix; index++) {
    if (!Object.prototype.propertyIsEnumerable.call(values, index)) {
      return false
    }
  }
  return true
}
export const measureValue = (input) => {
  let nodes = 0
  const visit = (value, ancestors, depth) => {
    if (P.isUint8Array(value)) {
      return 256 + value.byteLength * 2
    }
    if (++nodes > valueBudget / 128 || depth > 4 * 64) {
      return
    }
    if (P.isString(value)) {
      let escapes = 0
      for (let index = 0; index < value.length; index++) {
        const code = O.getOrElse(Str.charCodeAt(index)(value), () => 0)
        if (code < 32) {
          escapes += 5
        } else if (code === 34 || code === 92) {
          escapes++
        } else if (code >= 55_296 && code <= 56_319 && index + 1 < value.length) {
          const next = O.getOrElse(Str.charCodeAt(index + 1)(value), () => 0)
          if (next >= 56_320 && next <= 57_343) {
            index++
          } else {
            escapes += 5
          }
        } else if (code >= 55_296 && code <= 57_343) {
          escapes += 5
        }
      }
      return 128 + 4 * (value.length + escapes + 2) + measureFrame(value).utf8 + escapes + 2
    }
    if (P.isBigInt(value)) {
      const encoded = visit(value.toString(), ancestors, depth + 1)
      return encoded === undefined ? undefined : 256 + encoded
    }
    if (value === null || value === undefined || P.isBoolean(value) || P.isNumber(value)) {
      return 128
    }
    if (!P.isObjectOrArray(value) || ancestors.includes(value)) {
      return
    }
    if (A.isArray(value) && hasOversizedPrefix(value)) {
      return
    }
    let size = 256
    const next = [...ancestors, value]
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key)
      if (descriptor?.enumerable !== true) {
        continue
      }
      if (!(P.isString(key) && 'value' in descriptor)) {
        return
      }
      const child = descriptor.value
      const amount = visit(child, next, depth + 1)
      if (amount === undefined) {
        return
      }
      size += key.length * 32 + amount + 128
      if (size > valueBudget) {
        return
      }
    }
    return size
  }
  return visit(input, [], 0)
}
