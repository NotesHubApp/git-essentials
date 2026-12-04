/**
 * A small in-memory stand-in for the Origin Private File System handles,
 * enough to drive `FileSystemAccessApiFsClient` under Node.
 */

export type MoveBehavior = 'supported' | 'notAllowed' | 'missing'

function domError(name: string, message = name) {
  return new DOMException(message, name)
}

export class FakeFileHandle {
  readonly kind = 'file'
  data = new Uint8Array()
  lastModified = Date.now()
  moveCalls = 0
  move?: (directory: FakeDirectoryHandle, newName: string) => Promise<void>

  constructor(public name: string, public parent: FakeDirectoryHandle, moveBehavior: MoveBehavior) {
    if (moveBehavior !== 'missing') {
      this.move = async (directory: FakeDirectoryHandle, newName: string) => {
        this.moveCalls++
        if (moveBehavior === 'notAllowed') {
          // Matches what Chromium 114 to 124 throw for every move() call in OPFS.
          throw domError('NotAllowedError', 'The request is not allowed by the user agent or the platform in the current context.')
        }
        this.parent.entries.delete(this.name)
        this.name = newName
        this.parent = directory
        directory.entries.set(newName, this)
      }
    }
  }

  async getFile() {
    return new File([this.data], this.name, { lastModified: this.lastModified })
  }

  async createWritable() {
    const chunks: Uint8Array[] = []
    return {
      write: async (data: string | Uint8Array) => {
        chunks.push(typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data))
      },
      close: async () => {
        const size = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
        const result = new Uint8Array(size)
        let offset = 0
        for (const chunk of chunks) {
          result.set(chunk, offset)
          offset += chunk.byteLength
        }
        this.data = result
        this.lastModified = Date.now()
      }
    }
  }
}

export class FakeDirectoryHandle {
  readonly kind = 'directory'
  readonly entries = new Map<string, FakeDirectoryHandle | FakeFileHandle>()

  constructor(public name: string, private readonly moveBehavior: MoveBehavior) {}

  async getDirectoryHandle(name: string, options: { create?: boolean } = {}) {
    const entry = this.entries.get(name)
    if (entry instanceof FakeDirectoryHandle) {
      return entry
    }
    if (entry) {
      throw domError('TypeMismatchError')
    }
    if (!options.create) {
      throw domError('NotFoundError')
    }
    const directory = new FakeDirectoryHandle(name, this.moveBehavior)
    this.entries.set(name, directory)
    return directory
  }

  async getFileHandle(name: string, options: { create?: boolean } = {}) {
    const entry = this.entries.get(name)
    if (entry instanceof FakeFileHandle) {
      return entry
    }
    if (entry) {
      throw domError('TypeMismatchError')
    }
    if (!options.create) {
      throw domError('NotFoundError')
    }
    const file = new FakeFileHandle(name, this, this.moveBehavior)
    this.entries.set(name, file)
    return file
  }

  async removeEntry(name: string, options: { recursive?: boolean } = {}) {
    const entry = this.entries.get(name)
    if (!entry) {
      throw domError('NotFoundError')
    }
    if (entry instanceof FakeDirectoryHandle && entry.entries.size > 0 && !options.recursive) {
      throw domError('InvalidModificationError')
    }
    this.entries.delete(name)
  }

  async *keys() {
    yield* this.entries.keys()
  }

  async *values() {
    yield* this.entries.values()
  }
}

export function makeFakeOpfsRoot(moveBehavior: MoveBehavior) {
  return new FakeDirectoryHandle('', moveBehavior)
}
