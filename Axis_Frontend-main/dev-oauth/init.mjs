import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// `npm run broker:init`
//  - no dev-oauth/.env yet  → creates it from the example with a fresh random encryption key
//  - .env exists, key empty → fills in the key and leaves every other line as it is
//  - .env has a valid key   → does nothing
const here = path.dirname(fileURLToPath(import.meta.url))
const target = path.join(here, '.env')
const newKey = () => crypto.randomBytes(32).toString('base64')
const keyLine = /^TOKEN_KEY=(.*)$/m

if (!fs.existsSync(target)) {
  const example = fs.readFileSync(path.join(here, '.env.example'), 'utf8')
  fs.writeFileSync(target, example.replace(keyLine, `TOKEN_KEY=${newKey()}`), { mode: 0o600 })
  console.log('Created dev-oauth/.env with a new encryption key.')
  console.log('Next: add your Slack / GitHub client ID and secret to it (see dev-oauth/README.md), then run: npm run broker')
} else {
  const text = fs.readFileSync(target, 'utf8')
  const current = Buffer.from((keyLine.exec(text)?.[1] ?? '').trim().replace(/^["']|["']$/g, ''), 'base64')
  if (current.length === 32) {
    console.log('dev-oauth/.env already has an encryption key — nothing to do.')
  } else {
    const key = `TOKEN_KEY=${newKey()}`
    fs.writeFileSync(target, keyLine.test(text) ? text.replace(keyLine, key) : `${text.replace(/\s*$/, '\n')}${key}\n`)
    console.log('Added a new encryption key to dev-oauth/.env (your other settings were not changed).')
    console.log('Any tokens stored under an older key cannot be read; users would simply connect again.')
  }
}
