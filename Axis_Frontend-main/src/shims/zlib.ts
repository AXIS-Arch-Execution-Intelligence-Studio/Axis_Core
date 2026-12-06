export default {
  unzip: (_data: unknown, cb: (err: Error | null, result?: Uint8Array) => void) => cb(new Error('Compressed responses are not supported in the browser.')),
}
