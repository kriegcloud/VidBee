import * as Effect from 'effect/Effect'
import * as Logger from 'effect/Logger'
import * as References from 'effect/References'
import * as Tracer from 'effect/Tracer'
import { kernelLoader } from './kernel-harness.mjs'
import { nativeError } from './native-error.mjs'

// The desktop-selected feed facade uses this real parser driver. Other named
// native SQL/timer drivers are not selected by its compatibility owner.
export async function parserDiagnostics(mutation) {
  const rows = []
  for (const xml of [
    '<rss version="2.0"><channel><title>Fixture</title><link>https://fixture.invalid</link><description>Fixture</description></channel></rss>',
    '<rss><broken>'
  ]) {
    const spans = [],
      logs = []
    const tracer = Tracer.make({
      span(options) {
        const span = Tracer.nativeTracer.span(options)
        spans.push(['start', options.name, options.kind])
        const end = span.end.bind(span)
        span.end = (time, exit) => {
          spans.push(['end', options.name, exit._tag])
          return end(time, exit)
        }
        return span
      }
    })
    const logger = Logger.make((options) =>
      logs.push({ level: options.logLevel, message: options.message })
    )
    const load = kernelLoader(mutation)
    const { RssParser } = load('packages/subscriptions-core/src/RssParser.service.ts')
    const { RssParserLive } = load('packages/subscriptions-core/src/RssParser.driver.ts')
    const operation = Effect.flatMap(RssParser, (parser) => parser.parse(xml)).pipe(
      Effect.provide(RssParserLive),
      Effect.withTracer(tracer),
      Effect.provide(Logger.layer([logger])),
      Effect.provideService(References.MinimumLogLevel, 'Debug')
    )
    const result = await Effect.runPromise(Effect.result(operation))
    rows.push({
      case: 'selected-parser-diagnostics',
      xml,
      spans,
      logs,
      exit: result._tag,
      error: result._tag === 'Failure' ? nativeError(result.failure) : null,
      original:
        result._tag === 'Failure' && result.failure.original instanceof Error
          ? nativeError(result.failure.original)
          : null
    })
  }
  return rows
}
