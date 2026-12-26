#!/usr/bin/env node
// verify driver for Gouldian Finch. contract.mjs reads states.md, picks the rows and writes
// report.md; this file starts a Vite dev server of its own and drives each row the way a user
// does, in a fresh browser profile per row and width.
//
//   node .claude/skills/verify/verify.mjs [--quick] [--slug <name>] [--only <text>] [--doctor]

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { CouldNotRun, runRows } from './contract.mjs'

const skillDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(skillDir, '../../..')
const PORT = 5299 // not the dev server's 5173, so a server the user left running is never driven
const PREVIEW_PORT = 5298
const BASE_PATH = '/gouldian_finch/' // the GitHub Pages path set in vite.config.ts
const BASE = `http://127.0.0.1:${PORT}${BASE_PATH}`
const WIDTHS = [[390, 844], [1280, 900]]

// ---- what the app should show, read from the data it bundles --------------------------------

const json = (name) => JSON.parse(fs.readFileSync(path.join(root, 'src/data', name), 'utf8'))
const FEDERAL = json('questions_de.json')
const BERLIN = json('questions_berlin_de.json')
const ENGLISH = json('questions_en.json')
const ALL = [...FEDERAL, ...BERLIN]
const TERMS = json('terms_de_en.json')
const DIAGRAMS = json('diagrams.json')
// The display name comes from the app's own config, so a rename needs no edit here.
const { APP } = await import(pathToFileURL(path.join(root, 'src/config/app.ts')).href)

// ---- servers --------------------------------------------------------------------------------

let browser
let tmp
let env // what the app under test gets: nothing of the caller's but PATH

const up = (url) => fetch(url, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false)
const bin = (name) => path.join(root, 'node_modules/.bin', name)

/** Start vite (dev or preview) on a port of our own and wait until it serves the app shell. */
async function serve(args, port) {
  const url = `http://127.0.0.1:${port}${BASE_PATH}`
  if (await up(url)) throw new Error(`port ${port} already answers`)
  const server = spawn(bin('vite'), [...args, '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
    { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  const kill = () => server.kill()
  process.on('exit', kill)
  let output = ''
  const keep = (chunk) => { output = (output + chunk).slice(-4000) }
  server.stdout.on('data', keep)
  server.stderr.on('data', keep)
  server.on('error', (e) => keep(e.message))
  for (let i = 0; i < 60 && server.exitCode === null && !(await up(url)); i++) await new Promise((r) => setTimeout(r, 500))
  if (server.exitCode !== null || !(await up(url))) throw new Error(`vite did not start:\n${output.trim()}`)
  if (!(await (await fetch(url)).text()).includes('id="app"')) throw new Error(`${url} does not serve the app shell`)
  return () => { server.kill(); process.off('exit', kill) }
}

async function setup() {
  if (!fs.existsSync(bin('vite'))) throw new CouldNotRun('app dependencies are missing: run npm ci')
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-finch-'))
  process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }))
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130))
  env = { PATH: [path.dirname(process.execPath), process.env.PATH].join(path.delimiter), HOME: tmp }
  if (await up(`http://127.0.0.1:${PREVIEW_PORT}/`)) throw new CouldNotRun(`port ${PREVIEW_PORT} already answers`)
  spawnSync(process.execPath, ['scripts/ensure-rollup-native.mjs'], { cwd: root, env, stdio: 'ignore' })
  const stop = await serve([], PORT).catch((e) => { throw new CouldNotRun(e.message) })
  browser = await chromium.launch()
  // One page load before the first row, so a cold Vite cache is not charged to that row.
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Study all' }).waitFor({ timeout: 30000 })
    .catch(() => { throw new CouldNotRun('the home screen did not render') })
  await context.close()
  return async () => { await browser.close(); stop() }
}

// ---- assertions and user actions ------------------------------------------------------------

const expect = (ok, message) => { if (!ok) throw new Error(message) }
const visible = (page, selector) => page.locator(selector).first().waitFor({ state: 'visible' })
  .catch(() => { throw new Error(`expected ${selector} to be visible`) })

/** Wait until the element's text matches. */
async function text(page, selector, wanted) {
  const locator = page.locator(selector).first()
  let seen = ''
  for (let i = 0; i < 60; i++) {
    seen = (await locator.innerText({ timeout: 8000 })) // innerText keeps the space a <br> stands for
      .replace(/\s+/g, ' ').trim()
    if (typeof wanted === 'string' ? seen.includes(wanted) : wanted.test(seen)) return seen
    await page.waitForTimeout(100)
  }
  throw new Error(`expected ${selector} to read ${wanted}, got "${seen.slice(0, 90)}"`)
}

const open = async (page, hash = '') => { await page.goto(BASE + hash) }
const home = async (page) => { await open(page); await visible(page, '#reviewBtn') }
const press = (page, selector) => page.locator(selector).first().click()
const tab = (page, route) => press(page, `[data-nav="${route}"]`)
const count = (page, selector) => page.locator(selector).count()
const disabled = (page, selector) => page.locator(selector).isDisabled()

/** The question on the review, Berlin or exam screen, found in the data by the number shown. */
async function current(page) {
  const label = await text(page, '.question-head-sub, .exam-body .font-mono span', /Nr\. \d+/)
  const id = Number(label.match(/Nr\. (\d+)/)[1])
  const q = ALL.find((x) => x.id === id)
  expect(q, `Nr. ${id} is not in the data`)
  return q
}

async function choose(page, right) {
  const q = await current(page)
  const index = right ? q.correctIndex : (q.correctIndex + 1) % q.choices.length
  await page.locator('#choices .answer').nth(index).click()
  return q
}

const position = async (page) => (await text(page, '.question-head', /\d+\/\d+/)).match(/(\d+)\/(\d+)/)[0]

async function startReview(page) { await home(page); await press(page, '#reviewBtn'); await visible(page, '#choices .answer') }
async function startBerlin(page) { await home(page); await page.getByRole('button', { name: /Bundesland Berlin/ }).click(); await visible(page, '#choices .answer') }
async function startExam(page) { await home(page); await press(page, '#examBtn'); await visible(page, '#choices .answer') }
async function startTerms(page) { await home(page); await tab(page, '#/memory'); await visible(page, '#revealBtn') }

/** Grade `n` review or Berlin cards Good after answering each correctly. */
async function goodRun(page, n) {
  for (let i = 1; i <= n; i++) {
    await text(page, '.question-head', `${i}/${n}`)
    await choose(page, true)
    await press(page, '#goodBtn')
  }
}

/** Walk all 33 exam questions, answering correctly or leaving each blank. */
async function sitExam(page, right) {
  for (let i = 1; i <= 33; i++) {
    await text(page, '.exam-body', `${i}/33`)
    if (right) await choose(page, true)
    await press(page, '#nextBtn')
  }
  await visible(page, '.result-head')
}

/** Grade every term in the session Good. Returns how many there were. */
async function clearTerms(page) {
  let graded = 0
  while (await page.locator('#revealBtn').isVisible()) {
    expect(graded < 30, 'the term session never ends')
    await press(page, '#revealBtn')
    await press(page, '#goodBtn')
    graded++
  }
  await text(page, '#cardArea h2', 'Session complete.')
  return graded
}

const imageLoaded = async (page, selector) => {
  const img = page.locator(selector).first()
  await img.scrollIntoViewIfNeeded()
  for (let i = 0; i < 60; i++) {
    if (await img.evaluate((el) => el.complete && el.naturalWidth > 0)) return
    await page.waitForTimeout(100)
  }
  throw new Error('the diagram image did not load')
}

/** Search the catalogue for a question that has a diagram and open its answer. */
async function openDiagram(page) {
  const diagram = DIAGRAMS.find((d) => d.file)
  const q = ALL.find((x) => x.id === diagram.questionIds[0])
  await page.fill('#search', q.question)
  await press(page, '#tbody [data-reveal]')
  await visible(page, '#tbody .diagram-hint img')
  await imageLoaded(page, '#tbody .diagram-hint img')
}

// ---- rows -----------------------------------------------------------------------------------

const unseen = `${ALL.length} new questions`

const ROWS = {
  'home.smoke': async (p) => {
    await home(p)
    await text(p, 'h1', unseen)
    expect((await count(p, '.topic-band')) === 4, 'expected four topic bands')
    await text(p, '#examBtn', 'Practice exam')
    expect((await p.title()).includes(APP.name), 'title does not carry the app name')
  },
  'home.navigate': async (p) => {
    await home(p)
    for (const [route, selector, wanted] of [
      ['#/memory', 'h1', 'Terms'], ['#/browse', 'h1', 'Catalogue'], ['#/stats', 'h1', 'Stats'], ['#/', 'h1', unseen],
    ]) {
      await tab(p, route)
      await text(p, selector, wanted)
      await visible(p, `[data-nav="${route}"][aria-current="page"]`)
    }
    await p.getByRole('link', { name: 'About' }).click()
    await text(p, 'article h1', `About ${APP.name}`)
    expect((await p.title()) === `About - ${APP.name}`, `title is "${await p.title()}"`)
    await p.getByRole('link', { name: 'Back to home' }).click()
    await visible(p, '#reviewBtn')
  },
  'home.band': async (p) => {
    await home(p)
    await p.getByRole('button', { name: /Geschichte und Verantwortung/ }).click()
    await text(p, '.question-head-sub', 'Geschichte')
    expect(p.url().endsWith('#/review?topic=geschichte'), p.url())
    await press(p, '[data-close]')
    await p.getByRole('button', { name: /Bundesland Berlin/ }).click()
    await text(p, '.question-head-sub', 'Berlin')
    expect(p.url().endsWith('#/berlin'), p.url())
  },
  'home.due': async (p) => {
    await startReview(p)
    await choose(p, false)
    await press(p, '#againBtn')
    await press(p, '[data-close]')
    await text(p, 'h1', '1 question due today')
    await text(p, 'header', '1-day streak')
  },

  'review.first-card': async (p) => {
    await startReview(p)
    expect((await position(p)) === '1/20', await position(p))
    expect((await count(p, '#choices .answer')) === 4, 'expected four choices')
    expect((await disabled(p, '#againBtn')) && (await disabled(p, '#goodBtn')), 'grading is enabled before an answer')
  },
  'review.correct': async (p) => {
    await startReview(p)
    const q = await choose(p, true)
    await text(p, '.answer.is-correct', q.choices[q.correctIndex])
    await text(p, '#goodSub', 'in 1 day')
    await press(p, '#goodBtn')
    await text(p, '.question-head', '2/20')
  },
  'review.wrong': async (p) => {
    await startReview(p)
    await choose(p, false)
    await visible(p, '.answer.is-wrong')
    expect(await disabled(p, '#goodBtn'), 'Good is enabled after a wrong answer')
    await press(p, '#againBtn')
    await text(p, '.question-head', '2/21')
  },
  'review.hint': async (p) => {
    await startReview(p)
    const q = await current(p)
    await press(p, '#hintBtn')
    await text(p, '#hintBox', q.hint.trim().replace(/\s+/g, ' '))
  },
  'review.english': async (p) => {
    await startReview(p)
    const q = await choose(p, true)
    const en = ENGLISH.find((x) => x.id === q.id) ?? q
    await press(p, '[data-lang-switch]')
    await text(p, '.question-head [lang="en"]', en.question.replace(/\s+/g, ' ').trim())
    await visible(p, '.answer.is-correct')
    expect(await p.locator('#choices .answer').first().isDisabled(), 'the answered card can be answered again')
    await press(p, '#goodBtn')
    await press(p, '[data-close]')
    await text(p, 'h1', `${ALL.length - 1} new questions`)
    await tab(p, '#/stats')
    await text(p, '#app main', '1 answered')
    await tab(p, '#/')
    await press(p, '#reviewBtn')
    await p.reload()
    await visible(p, '[data-lang-switch][aria-checked="true"]')
    await visible(p, '.question-head [lang="en"]')
  },
  'review.keyboard': async (p) => {
    await startReview(p)
    await choose(p, true)
    await p.keyboard.press('ArrowRight')
    await text(p, '.question-head', '2/20')
    await choose(p, false)
    await p.keyboard.press('ArrowLeft')
    await text(p, '.question-head', '3/21')
  },
  'review.topic': async (p) => {
    await home(p)
    await p.getByRole('button', { name: /Geschichte und Verantwortung/ }).click()
    await text(p, '.question-head-sub', 'Geschichte')
    await p.reload()
    await text(p, '.question-head-sub', 'Geschichte')
    expect((await current(p)).topic === 'Geschichte und Verantwortung', 'a card from another topic')
  },
  'review.complete': async (p) => {
    await startReview(p)
    await goodRun(p, 20)
    await text(p, '#cardArea h2', 'Session complete.')
    await press(p, '#cardArea [data-close]')
    await text(p, 'h1', `${ALL.length - 20} new questions`)
  },

  'berlin.first-card': async (p) => {
    await startBerlin(p)
    expect((await position(p)) === `1/${BERLIN.length}`, await position(p))
    const substituted = BERLIN.filter((q) => q.substituted).length
    if (substituted) await text(p, '#app main', `${substituted} of these questions show images`)
  },
  'berlin.complete': async (p) => {
    await startBerlin(p)
    await goodRun(p, BERLIN.length)
    await text(p, '#cardArea h2', 'Session complete.')
    await press(p, '#cardArea [data-close]')
    await visible(p, '.topic-berlin [aria-label="nothing due"]')
    await press(p, '.topic-berlin')
    await text(p, '#cardArea h2', 'Nothing due today.')
  },

  'memory.reveal': async (p) => {
    await startTerms(p)
    expect(!(await p.locator('#termBack').isVisible()), 'translation visible before Reveal')
    await press(p, '#revealBtn')
    const german = (await p.locator('#cardArea h2').textContent()).trim()
    const term = TERMS.find((t) => t.de === german)
    expect(term, `"${german}" is not in the data`)
    await text(p, '#termBack [lang="en"]', term.en)
    await visible(p, '#againBtn')
    await visible(p, '#goodBtn')
  },
  'memory.again': async (p) => {
    await startTerms(p)
    await text(p, '#cardArea header', '1/20')
    await p.locator('#revealBtn').blur()
    await p.keyboard.press('Space')
    await visible(p, '#termBack')
    await p.keyboard.press('ArrowLeft')
    await text(p, '#cardArea header', '2/21')
  },
  'memory.complete': async (p) => {
    await startTerms(p)
    expect((await clearTerms(p)) === 20, 'first session is not 20 terms')
    await tab(p, '#/')
    await tab(p, '#/memory')
    await visible(p, '#revealBtn') // the tab renders after the click returns
    expect((await clearTerms(p)) === TERMS.length - 20, 'second session does not hold the remaining terms')
    await tab(p, '#/')
    await tab(p, '#/memory')
    await text(p, '#cardArea h2', 'Nothing due.')
  },

  'exam.first-question': async (p) => {
    await startExam(p)
    await text(p, '.exam-body', '1/33 · 0 answered')
    expect(await disabled(p, '#backBtn'), 'Back is enabled on question 1')
  },
  'exam.back-keeps-choice': async (p) => {
    await startExam(p)
    await press(p, '#choices .answer >> nth=1')
    await press(p, '#nextBtn')
    await text(p, '.exam-body', '2/33 · 1 answered')
    await press(p, '#backBtn')
    await visible(p, '#choices .answer:nth-child(2)[aria-pressed="true"]')
  },
  'exam.exit': async (p) => {
    await startExam(p)
    await choose(p, true)
    await press(p, '#exitBtn')
    await visible(p, '#examBtn')
    expect(!/last \d/.test(await p.locator('#examBtn').textContent()), 'an abandoned exam was recorded')
  },
  'exam.passed': async (p) => {
    await startExam(p)
    await sitExam(p, true)
    await text(p, '.result-head', /Passed .*33.*\/ 33/)
    await text(p, '.exam-body', 'Perfect score')
    await press(p, '#doneBtn')
    await text(p, '#examBtn', 'last 33/33')
  },
  'exam.failed': async (p) => {
    await startExam(p)
    await sitExam(p, false)
    await text(p, '.result-head', /Not passed .*0.*\/ 33/)
    const shown = () => count(p, '#wrongList > div:not(.hidden)')
    expect((await shown()) === 3, `${await shown()} mistakes listed before Show all`)
    await press(p, '#showAllWrong')
    expect((await shown()) === 33, `${await shown()} mistakes listed after Show all`)
    await press(p, '#addWrong')
    await text(p, '#addWrong', 'Added to review deck')
    await press(p, '#doneBtn')
    await text(p, 'h1', '33 questions due today')
  },

  'browse.all': async (p) => {
    await home(p)
    await tab(p, '#/browse')
    await text(p, 'h1', `Catalogue (${ALL.length} questions)`)
    expect((await count(p, '#tbody tr')) === ALL.length, 'row count differs from the data')
  },
  'browse.search': async (p) => {
    await home(p)
    await tab(p, '#/browse')
    const q = FEDERAL[0]
    await p.fill('#search', q.question)
    await text(p, '#tbody', q.question.replace(/\s+/g, ' ').trim())
    expect((await count(p, '#tbody tr')) < 5, 'search did not narrow the list')
    await p.fill('#search', '')
    await p.selectOption('#topic', 'Bundesland Berlin')
    await text(p, 'h1', `Catalogue (${BERLIN.length} questions)`)
  },
  'browse.no-results': async (p) => {
    await home(p)
    await tab(p, '#/browse')
    await p.fill('#search', 'zzz-no-such-question')
    await visible(p, '#noResults')
    expect((await count(p, '#tbody tr')) === 0, 'rows left in the table')
  },
  'browse.reveal': async (p) => {
    await home(p)
    await tab(p, '#/browse')
    const q = FEDERAL[0]
    const row = p.locator('#tbody tr').first()
    await press(p, '#tbody [data-reveal]')
    await text(p, '#tbody [data-ans]', `Correct: ${'ABCD'[q.correctIndex]}. ${q.choices[q.correctIndex]}`)
    await press(p, '#tbody [data-reveal]')
    await row.locator('[data-ans]').waitFor({ state: 'hidden' })
    await p.check('#langToggle')
    await text(p, '#tbody tr', ENGLISH.find((x) => x.id === q.id).question.replace(/\s+/g, ' ').trim())
  },
  'browse.diagram': async (p) => {
    await home(p)
    await tab(p, '#/browse')
    await openDiagram(p)
    await press(p, '#tbody [data-diagram-toggle]')
    await visible(p, '#tbody .diagram-hint[data-expanded="true"]')
  },

  'stats.empty': async (p) => {
    await home(p)
    await tab(p, '#/stats')
    await text(p, '#app main', `0 of ${ALL.length}`)
    await text(p, '#app main', 'No exam attempts yet.')
    await press(p, '#heatmapReviewBtn')
    await visible(p, '#choices .answer')
  },
  'stats.exam-history': async (p) => {
    await startExam(p)
    await sitExam(p, false)
    await press(p, '#doneBtn')
    await tab(p, '#/stats')
    await text(p, '[aria-label="Exam performance"]', /0 \/ 33 Not passed/)
    await text(p, '[aria-label="Exam performance"]', '0/33')
    await visible(p, '#heatmapScroll [data-state="studied"]')
  },
  'stats.streak': async (p) => {
    await p.clock.setFixedTime(new Date('2026-03-10T12:00:00'))
    await startReview(p)
    await choose(p, true)
    await p.clock.setFixedTime(new Date('2026-03-11T12:00:00'))
    await press(p, '#goodBtn')
    await choose(p, true)
    await press(p, '[data-close]')
    await tab(p, '#/stats')
    await text(p, '#app main', '2-day streak')
    const days = await p.locator('#heatmapScroll [data-state="studied"]').evaluateAll((cells) => cells.map((c) => c.dataset.date))
    expect(days.join() === '2026-03-10,2026-03-11', `calendar shows studied days [${days}]`)
    return 'stand-in: browser clock'
  },
  'stats.reset': async (p) => {
    await startReview(p)
    await choose(p, true)
    await press(p, '[data-close]')
    await tab(p, '#/stats')
    await text(p, '#app main', '1 answered')
    let asked = 0
    const dismiss = (d) => { asked++; return d.dismiss() }
    p.on('dialog', dismiss)
    await press(p, '#resetBtn')
    await text(p, '#app main', '1 answered')
    expect(asked === 1, `${asked} dialogs on cancel`)
    p.off('dialog', dismiss)
    p.on('dialog', (d) => { asked++; return d.accept() })
    await press(p, '#resetBtn')
    await text(p, '#app main', '0 answered')
    expect(asked === 3, `${asked} dialogs in total`)
  },

  'about.page': async (p) => {
    await home(p)
    await p.getByRole('link', { name: 'About' }).click()
    await text(p, 'article', `30 from the ${FEDERAL.length} federal questions`)
    await visible(p, 'article a[href="https://github.com/kjgarza/gouldian_finch"]')
  },
  'route.unknown': async (p) => {
    await open(p, '#/nope')
    await visible(p, '#reviewBtn')
    await text(p, 'h1', unseen)
  },
}

/** One width, in an empty profile, with a screenshot whether the row passes or not. */
async function atWidth(id, drive, outDir, [width, height]) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'en-US' })
  context.setDefaultTimeout(8000) // a broken screen must not eat the run's budget
  context.setDefaultNavigationTimeout(30000)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()) })
  page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith('http://127.0.0.1')) errors.push(`${r.status()} ${r.url()}`) })
  const shots = [`${id}.${width}.png`]
  try {
    const standIn = (await drive(page)) ?? ''
    expect(!errors.length, `page error: ${errors[0]}`)
    return { standIn, shots }
  } catch (e) {
    throw new Error(`at ${width}px: ${String(e.message).split('\n')[0]}`)
  } finally {
    // Viewport shots: a full-page capture paints the fixed bars across the middle.
    await page.screenshot({ path: path.join(outDir, shots[0]) })
    if (await page.evaluate(() => document.documentElement.scrollHeight > innerHeight + 1)) {
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
      shots.push(`${id}.${width}.end.png`)
      await page.screenshot({ path: path.join(outDir, shots[1]) })
    }
    await context.close()
  }
}

/** Both widths at once; each has its own profile, so they cannot see each other. */
const view = (id, drive) => async (outDir) => {
  const results = await Promise.allSettled(WIDTHS.map((w) => atWidth(id, drive, outDir, w)))
  const failed = results.find((r) => r.status === 'rejected')
  if (failed) throw failed.reason
  const done = results.map((r) => r.value)
  return [done[0].standIn, done.flatMap((d) => d.shots).join(', ')].filter(Boolean).join('; ')
}

/** Type-check and build as the Pages deploy does, then drive the built files. */
async function buildPages(outDir) {
  const dist = path.join(tmp, 'dist') // never the repo's own dist/
  for (const [name, args] of [['tsc', []], ['vite', ['build', '--outDir', dist, '--emptyOutDir']]]) {
    const run = spawnSync(bin(name), args, { cwd: root, env, encoding: 'utf8' })
    fs.appendFileSync(path.join(outDir, 'build.pages.log'), `$ ${name} ${args.join(' ')}\n${run.stdout}${run.stderr}\n`)
    expect(run.status === 0, `${name} failed: ${`${run.stdout}${run.stderr}`.trim().split('\n')[0]}`)
  }
  const stop = await serve(['preview', '--outDir', dist], PREVIEW_PORT)
  try {
    const preview = `http://127.0.0.1:${PREVIEW_PORT}${BASE_PATH}`
    const shots = await view('build.pages', async (p) => {
      await p.goto(preview)
      await text(p, 'h1', unseen)
      await tab(p, '#/browse')
      await openDiagram(p)
    })(outDir)
    return `build.pages.log, ${shots}`
  } finally {
    stop()
  }
}

const drivers = {
  ...Object.fromEntries(Object.entries(ROWS).map(([id, drive]) => [id, view(id, drive)])),
  'build.pages': buildPages,
}

process.exit(await runRows({ root, skillDir, drivers, args: process.argv.slice(2), setup }))
