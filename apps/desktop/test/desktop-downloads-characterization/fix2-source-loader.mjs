import {
  root as foundationRoot,
  sourceLoader as foundationSourceLoader
} from '../../../../scripts/desktop-foundation/source-harness.mjs'
import { diagnosticOverrides } from './fix2-diagnostics.mjs'
export const sourceLoader = (overrides) => foundationSourceLoader(diagnosticOverrides(overrides))

export const root = foundationRoot
