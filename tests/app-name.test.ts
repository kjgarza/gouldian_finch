import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP } from '../src/config/app'

const CONFIG = join('src', 'config', 'app.ts')

/** Not user-facing: exam content, and the Node-only data pipeline. */
const SKIP = [join('src', 'data'), join('src', 'pipeline')]

/** Fixed technical identifiers that contain a word of the name. They never follow a rename. */
const ALLOWED = ['gouldian_finch']

const sources = [
  'index.html',
  'vite.config.ts',
  ...(readdirSync('src', { recursive: true }) as string[])
    .map((file) => join('src', file))
    .filter((file) => /\.(ts|css|html|json|webmanifest)$/.test(file))
    .filter((file) => file !== CONFIG && !SKIP.some((dir) => file.startsWith(dir))),
]

test('the display name is only written in the app config', () => {
  const name = APP.name.toLowerCase()
  const offenders = sources.flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .flatMap((line, i) => {
        const rest = ALLOWED.reduce((text, id) => text.split(id).join(''), line)
        return rest.toLowerCase().includes(name) ? [`${file}:${i + 1}: ${line.trim()}`] : []
      }),
  )
  assert.deepEqual(offenders, [], 'use APP.name (or %APP_NAME% in index.html) instead')
})
