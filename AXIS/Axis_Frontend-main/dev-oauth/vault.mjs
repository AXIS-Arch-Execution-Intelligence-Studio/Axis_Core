import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Provider tokens, encrypted at rest with AES-256-GCM. Each entry is bound to its own id (as authenticated
 * data), so a ciphertext copied into another slot will not decrypt. The file holds no plaintext tokens.
 */
export function createVault(file, key) {
  let data = {}
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    /* first run: nothing stored yet */
  }

  const persist = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 })
    fs.renameSync(tmp, file) // atomic: a crash never leaves a half-written vault
  }

  return {
    put(id, value) {
      const iv = crypto.randomBytes(12)
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.from(id))
      const ct = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
      data[id] = { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ct: ct.toString('base64') }
      persist()
    },
    get(id) {
      const entry = data[id]
      if (!entry) return null
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(entry.iv, 'base64'))
        decipher.setAAD(Buffer.from(id))
        decipher.setAuthTag(Buffer.from(entry.tag, 'base64'))
        return JSON.parse(Buffer.concat([decipher.update(Buffer.from(entry.ct, 'base64')), decipher.final()]).toString('utf8'))
      } catch {
        return null // wrong key or tampered entry: treat as not connected
      }
    },
    delete(id) {
      if (id in data) {
        delete data[id]
        persist()
      }
    },
  }
}
