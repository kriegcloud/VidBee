import { retained } from './harness.mjs'
import { kernelLoader } from './kernel-harness.mjs'

export async function observe(mutation) {
  const source = kernelLoader(mutation)(
    'packages/subscriptions-core-legacy/test/fixtures/store-scenario.ts'
  )
  const rows = []
  for (const name of [
    'scenario',
    'failureScenario',
    'limitScenario',
    'timingScenario',
    'transactionFailureScenario',
    'apiSqlFailureScenario'
  ]) {
    try {
      rows.push({ name, value: retained(await source[name]()) })
    } catch (error) {
      // Fixture assertions themselves are observations of changed SQL behavior;
      // loader/admission errors remain outside this boundary and fail setup.
      rows.push({ name, failed: retained(error) })
    }
  }
  return rows
}
