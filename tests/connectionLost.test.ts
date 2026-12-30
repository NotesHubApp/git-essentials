import { Buffer } from 'buffer'

import { fetch, FsClient, push, readCommit } from 'git-essentials'
import { setGitClientAgent } from 'git-essentials/utils/pkg'
import { GitPktLine } from 'src/models/GitPktLine'
import { GitSideBand } from 'src/models/GitSideBand'
import { collect } from 'src/utils/collect'
import { parseUploadPackResponse } from 'src/wire/parseUploadPackResponse'

import { FsFixtureData, makeFsFixture } from './helpers/makeFsFixture'
import { makeHttpFixture, HttpFixtureData } from './helpers/makeHttpFixture'
import { breakAfter, makeBrokenHttp } from './helpers/makeBrokenHttp'
import { expectToFailAsync } from './helpers/assertionHelper'

import fetchEmptyRepoFsFixtureData from './fixtures/fs/fetch-empty-repo.json'
import fetchHttpFixtureData from './fixtures/http/fetch.json'
import pushFsFixtureData from './fixtures/fs/push.json'
import pushHttpFixtureData from './fixtures/http/push.json'

const connectionLost = new TypeError('Load failed')
const packLine = (band: number, data: string) => GitPktLine.encode(Buffer.concat([Buffer.from([band]), Buffer.from(data)]))

const expectToLoseConnection = (action: () => Promise<unknown>) =>
  expectToFailAsync(async () => { await action() }, err => err === connectionLost)
const expectToRunOutOfMemory = (action: () => Promise<unknown>) =>
  expectToFailAsync(async () => { await action() }, err => err.message === 'out of memory')

/** The answer to the fetch below: "NAK" ends at 8, the packfile starts at 186, the whole is 1114 bytes long. */
const cuts: [string, number][] = [
  ['before anything arrives', 0],
  ['before the packfile is announced', 5],
  ['right before the packfile', 8],
  ['in the middle of the packfile', 700],
]

describe('connection lost in the middle of an answer', () => {
  beforeEach(() => {
    setGitClientAgent('git/git-essentials')
  })

  const http = makeHttpFixture(fetchHttpFixtureData as HttpFixtureData)
  const fetchParams = { singleBranch: true, remote: 'origin', ref: 'test' }

  for (const [when, length] of cuts) {
    it(`fetch into memory fails with the error of the connection: ${when}`, async () => {
      const { fs, dir } = await makeFsFixture(fetchEmptyRepoFsFixtureData as FsFixtureData)
      const brokenHttp = makeBrokenHttp(http, '/git-upload-pack', length, connectionLost)
      await expectToLoseConnection(() => fetch({ ...fetchParams, fs, dir, http: brokenHttp }))

      const { fetchHead } = await fetch({ ...fetchParams, fs, dir, http })
      expect((await readCommit({ fs, dir, oid: fetchHead! })).oid).toBe(fetchHead!)
    })
  }

  for (const [when, length] of cuts) {
    it(`fetch into a file fails with the error of the connection: ${when}`, async () => {
      const { fs, dir } = await makeFsFixture(fetchEmptyRepoFsFixtureData as FsFixtureData)
      let openStreams = 0
      const streamingFs: FsClient = Object.assign(fs, {
        createWritableStream: async (path: string) => {
          const chunks: Uint8Array[] = []
          await fs.writeFile(path, '')
          openStreams++
          return {
            write: async (data: Uint8Array) => { chunks.push(data) },
            close: async () => {
              openStreams--
              await fs.writeFile(path, Buffer.concat(chunks))
            }
          }
        }
      })

      const brokenHttp = makeBrokenHttp(http, '/git-upload-pack', length, connectionLost)
      await expectToLoseConnection(() => fetch({ ...fetchParams, fs: streamingFs, dir, http: brokenHttp }))
      expect(openStreams).toBe(0)
      expect(await fs.exists(`${dir}/.git/objects/pack/pack-temp.pack`)).toBe(false)

      const { fetchHead } = await fetch({ ...fetchParams, fs: streamingFs, dir, http })
      expect((await readCommit({ fs, dir, oid: fetchHead! })).oid).toBe(fetchHead!)
    })
  }

  for (const length of [0, 100]) {
    it(`fetch fails with the error of the connection when the list of branches breaks off after ${length} bytes`, async () => {
      const { fs, dir } = await makeFsFixture(fetchEmptyRepoFsFixtureData as FsFixtureData)
      const brokenHttp = makeBrokenHttp(http, '/info/refs?service=git-upload-pack', length, connectionLost)
      await expectToLoseConnection(() => fetch({ ...fetchParams, fs, dir, http: brokenHttp }))
    })
  }

  it('push fails with the error of the connection', async () => {
    // The same setup as push.test.ts, for the requests to match the fixture
    ;(globalThis as any).__USE_PAKO_DEFLATE__ = true
    try {
      const { fs, dir } = await makeFsFixture(pushFsFixtureData as FsFixtureData)
      const pushHttp = makeHttpFixture(pushHttpFixtureData as HttpFixtureData)
      const brokenHttp = makeBrokenHttp(pushHttp, '/git-receive-pack', 10, connectionLost)
      await expectToLoseConnection(() => push({ fs, dir, http: brokenHttp, remote: 'local', ref: 'refs/heads/main' }))
    } finally {
      delete (globalThis as any).__USE_PAKO_DEFLATE__
    }
  })

  it('the reader gives the lines that arrived, then throws', async () => {
    const read = GitPktLine.streamReader(breakAfter(Buffer.from('0010hello world\n00'), connectionLost))
    expect((await read())!.toString()).toBe('hello world\n')
    await expectToLoseConnection(() => read())
  })

  it('an empty answer is an end, not an error', async () => {
    const noBody = (async function* (): AsyncIterableIterator<Uint8Array> {})()
    expect(await GitPktLine.streamReader(noBody)()).toBe(true)
    expect(await GitPktLine.streamReader([])()).toBe(true)
  })
})

describe('fatal error from the server', () => {
  const fatal = packLine(3, 'out of memory')
  const nak = GitPktLine.encode('NAK\n')

  it('fails the packfile, also when it is already awaited', async () => {
    let send: () => void
    const sent = new Promise<void>(resolve => { send = resolve })
    const { packfile } = GitSideBand.demux((async function* () {
      yield packLine(1, 'PACK')
      await sent
      yield fatal
    })())
    setTimeout(() => send(), 10)
    await expectToRunOutOfMemory(() => collect(packfile))
  })

  it('fails the answer when it comes before the packfile is announced', async () => {
    await expectToRunOutOfMemory(() => parseUploadPackResponse([fatal]))
  })

  it('leaves the answer that came before it', async () => {
    const { nak: hasNak, packfile } = await parseUploadPackResponse([nak, fatal])
    expect(hasNak).toBe(true)
    await expectToRunOutOfMemory(() => collect(packfile))
  })
})
