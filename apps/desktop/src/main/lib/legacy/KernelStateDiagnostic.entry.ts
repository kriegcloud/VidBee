import { z } from 'zod'

// Diagnostic-only compatibility boundary. Never used to accept or decode state.
const component = z.object({
  relativePath: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  size: z.number().int().nonnegative().optional(),
  version: z.string().min(1)
})
const bundle = z.object({ id: z.string().min(1), ytDlp: component })
const state = z.object({
  active: bundle,
  failureCount: z.number().int().nonnegative(),
  nextCheckAt: z.number().nonnegative(),
  previous: bundle.nullable(),
  schemaVersion: z.literal(2)
})
export const stateDiagnostic = (input: unknown): unknown => {
  const result = state.safeParse(input)
  return result.success ? new Error('Invalid kernel state') : result.error
}
