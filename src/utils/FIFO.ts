type Waiting<T> = {
  resolve: (value: IteratorResult<T, undefined>) => void
  reject: (err: unknown) => void
}

/** @internal */
export class FIFO<T> implements AsyncIterableIterator<T>, AsyncIterator<T, undefined> {
  private readonly _queue: T[]
  private _ended: boolean
  private _waiting?: Waiting<T> | null
  private _failure?: { error: unknown }

  constructor() {
    this._queue = []
    this._ended = false
    this._waiting = null
  }

  write(chunk: T) {
    if (this._ended) {
      throw Error('You cannot write to a FIFO that has already been ended!')
    }

    if (this._waiting) {
      const { resolve } = this._waiting
      this._waiting = null
      resolve({ value: chunk })
    } else {
      this._queue.push(chunk)
    }
  }

  end() {
    this._ended = true
    if (this._waiting) {
      const { resolve } = this._waiting
      this._waiting = null
      resolve({ done: true, value: undefined })
    }
  }

  /** Ends with an error: the reader gets what was written before it, then the error. */
  destroy(error: unknown) {
    this._ended = true
    this._failure = { error }
    if (this._waiting) {
      const { reject } = this._waiting
      this._waiting = null
      reject(error)
    }
  }

  async next(): Promise<IteratorResult<T, undefined>> {
    if (this._queue.length > 0) {
      return { done: false, value: this._queue.shift()! }
    }

    if (this._failure) {
      throw this._failure.error
    }

    if (this._ended) {
      return { done: true, value: undefined }
    }

    if (this._waiting) {
      throw Error(
        'You cannot call read until the previous call to read has returned!'
      )
    }

    return new Promise<IteratorResult<T, undefined>>((resolve, reject) => {
      this._waiting = { resolve, reject }
    })
  }

  [Symbol.asyncIterator]() {
    return this
  }
}
