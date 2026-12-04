import { FileSystemAccessApiFsClient } from 'git-essentials/clients/fs/FileSystemAccessApiFsClient'

import { expectToFailAsync } from './helpers/assertionHelper'
import { FakeDirectoryHandle, FakeFileHandle, MoveBehavior, makeFakeOpfsRoot } from './helpers/fakeOpfs'

describe('FileSystemAccessApiFsClient', () => {
  beforeEach(() => {
    FileSystemAccessApiFsClient.moveNotAllowed = false
  })

  async function setup(moveBehavior: MoveBehavior) {
    const root = makeFakeOpfsRoot(moveBehavior)
    const fs = new FileSystemAccessApiFsClient(root as unknown as FileSystemDirectoryHandle)
    await fs.mkdir('/repo')
    await fs.mkdir('/repo/pack')
    await fs.writeFile('/repo/tmp.pack', 'pack data')
    const repoDir = root.entries.get('repo') as FakeDirectoryHandle
    return { fs, repoDir }
  }

  describe('rename', () => {
    it('moves a file with move() when the browser allows it', async () => {
      // arrange
      const { fs, repoDir } = await setup('supported')
      const handle = repoDir.entries.get('tmp.pack') as FakeFileHandle

      // act
      await fs.rename('/repo/tmp.pack', '/repo/pack/pack-1.pack')

      // assert
      expect(handle.moveCalls).toBe(1)
      expect(await fs.exists('/repo/tmp.pack')).toBe(false)
      expect(await fs.readFile('/repo/pack/pack-1.pack', { encoding: 'utf8' })).toBe('pack data')
      expect(FileSystemAccessApiFsClient.moveNotAllowed).toBe(false)
    })

    it('copies the file when move() is rejected with NotAllowedError', async () => {
      // arrange
      const { fs, repoDir } = await setup('notAllowed')
      const handle = repoDir.entries.get('tmp.pack') as FakeFileHandle

      // act
      await fs.rename('/repo/tmp.pack', '/repo/pack/pack-1.pack')

      // assert
      expect(handle.moveCalls).toBe(1)
      expect(await fs.exists('/repo/tmp.pack')).toBe(false)
      expect(await fs.readFile('/repo/pack/pack-1.pack', { encoding: 'utf8' })).toBe('pack data')
      expect(FileSystemAccessApiFsClient.moveNotAllowed).toBe(true)
    })

    it('skips move() on later renames once it was rejected', async () => {
      // arrange
      const { fs, repoDir } = await setup('notAllowed')
      await fs.rename('/repo/tmp.pack', '/repo/pack/pack-1.pack')
      await fs.writeFile('/repo/tmp2.pack', 'more data')
      const secondHandle = repoDir.entries.get('tmp2.pack') as FakeFileHandle

      // act
      await fs.rename('/repo/tmp2.pack', '/repo/pack/pack-2.pack')

      // assert
      expect(secondHandle.moveCalls).toBe(0)
      expect(await fs.readFile('/repo/pack/pack-2.pack', { encoding: 'utf8' })).toBe('more data')
    })

    it('copies the file when move() is missing', async () => {
      // arrange
      const { fs } = await setup('missing')

      // act
      await fs.rename('/repo/tmp.pack', '/repo/pack/pack-1.pack')

      // assert
      expect(await fs.exists('/repo/tmp.pack')).toBe(false)
      expect(await fs.readFile('/repo/pack/pack-1.pack', { encoding: 'utf8' })).toBe('pack data')
    })

    it('rethrows other move() errors', async () => {
      // arrange
      const { fs, repoDir } = await setup('supported')
      const handle = repoDir.entries.get('tmp.pack') as FakeFileHandle
      handle.move = async () => { throw new DOMException('locked', 'NoModificationAllowedError') }

      // act & assert
      await expectToFailAsync(
        () => fs.rename('/repo/tmp.pack', '/repo/pack/pack-1.pack'),
        (err) => err.name === 'NoModificationAllowedError')
      expect(await fs.exists('/repo/tmp.pack')).toBe(true)
      expect(FileSystemAccessApiFsClient.moveNotAllowed).toBe(false)
    })
  })
})
