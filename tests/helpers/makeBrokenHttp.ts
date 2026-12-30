import { Buffer } from 'buffer'

import { HttpClient } from 'git-essentials'

import { collect } from 'src/utils/collect'

/**
 * Wraps an HTTP client so that the connection is lost in the answers of `service`:
 * their body throws `error` once its first `length` bytes are read.
 */
export function makeBrokenHttp(http: HttpClient, service: string, length: number, error: Error): HttpClient {
  return {
    async request(httpRequest) {
      const response = await http.request(httpRequest)
      if (!httpRequest.url.endsWith(service)) {
        return response
      }

      const body = Buffer.from(await collect(response.body!))
      return { ...response, body: breakAfter(body.slice(0, length), error) }
    }
  }
}

/** Gives `data` in small chunks, then throws `error`. */
export async function* breakAfter(data: Uint8Array, error: Error): AsyncIterableIterator<Uint8Array> {
  const chunkSize = 100
  for (let i = 0; i < data.byteLength; i += chunkSize) {
    yield data.slice(i, i + chunkSize)
  }
  throw error
}
