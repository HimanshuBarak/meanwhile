// Meanwhile: while Claude works, you take a break (YouTube, a LeetCode problem,
// the blog you're reading). When Claude is done, or needs you, you're brought
// back: a 3-second countdown over the break, the video pauses, Terminal returns.
//
// Plumbing pattern after jarrodwatts/intermission (MIT): turn.start arms a
// timer, turn.complete / a permission prompt pulls you out.

import type { Register } from 'claude-code'

type Kind = 'youtube' | 'leetcode' | 'blog'
type Mode = 'auto' | 'last' | Kind

type Config = {
  enabled: boolean
  delaySeconds: number
  countdownSeconds: number
  break: Mode
  onlyWhenWatching: boolean
  longWaitSeconds: number
  shortBreak: Kind
  showPill: boolean
  surfaces: string[]
  folders: string[]
  breaks: Record<Kind, { url: string }>
}

const DEFAULTS: Config = {
  enabled: true,
  delaySeconds: 10,
  countdownSeconds: 3,
  break: 'auto',
  onlyWhenWatching: true,
  longWaitSeconds: 90,
  shortBreak: 'leetcode',
  showPill: true,
  surfaces: ['terminal', 'desktop'],
  folders: [],
  breaks: {
    youtube: { url: 'https://www.youtube.com/watch?v=kCc8FmEb1nY' },
    leetcode: { url: 'https://leetcode.com/studyplan/top-interview-150/' },
    blog: { url: 'https://paulgraham.com/articles.html' },
  },
}

type Slot = { url: string; tabId?: string; t?: number; y?: number; title?: string }
type Day = {
  work: [number, number][]
  breaks: [number, number, string][]
  videos: Record<string, { title: string; pct: number; seconds: number; watched?: number; lastT?: number }>
  solved: Record<string, string>
  posts: Record<string, { title: string; pct: number }>
  switches: number
  returns: number
}
type State = {
  version: 1
  slots: Partial<Record<Kind, Slot>>
  lastKind?: Kind
  days: Record<string, Day>
  history: number[]
  away: null | { sessionId: string; since: number; tabId: string; kind: Kind; turnStartedAt: number }
}
type Probe = {
  ad?: boolean
  url: string
  title: string
  host: string
  kind: Kind | 'video'
  video?: { id: string; t: number; d: number; paused: boolean; ended: boolean; title: string }
  slug?: string | null
  accepted?: boolean
  problem?: string
  scroll?: { y: number; h: number; vh: number; pct: number }
}

// ---- session-local --------------------------------------------------------
let home = ''
let dir = ''
let root = ''
let pageJs = ''
let sessionId = ''
let termBundle = 'com.apple.Terminal'
let tty = ''
let tzOffsetMs = 0

let phase: 'idle' | 'waiting' | 'away' | 'landing' = 'idle'
let isTurnRunning = false
let turnStartedAt = 0
let timer: { cancel(): void } | null = null
let watcher: { cancel(): void } | null = null
let landingToken = 0
let jsBlocked = false
let lastLine = ''

// what Claude did this turn, for the line you read on the way back
let edited = new Set<string>()
let commands = 0
let searches = 0

// ---- small helpers --------------------------------------------------------
const clampNum = (n: unknown, lo: number, hi: number, d: number) =>
  typeof n === 'number' && isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d

function dayKey(ms: number) {
  return new Date(ms + tzOffsetMs).toISOString().slice(0, 10)
}

function emptyDay(): Day {
  return { work: [], breaks: [], videos: {}, solved: {}, posts: {}, switches: 0, returns: 0 }
}

function fmtDur(ms: number) {
  const m = Math.round(ms / 60000)
  if (m < 1) return Math.max(1, Math.round(ms / 1000)) + 's'
  const h = Math.floor(m / 60)
  return h ? `${h}h ${m % 60}m` : `${m}m`
}

function basename(p: string) {
  return p.split('/').filter(Boolean).pop() || p
}

function plural(n: number, one: string, many = one + 's') {
  return `${n} ${n === 1 ? one : many}`
}

// End a sentence once: no "…." or "?."
function stop(s: string) {
  return /[.?!…”]$/.test(s) ? s : s + '.'
}

function short(s: string, n: number) {
  s = s.replace(/\s+/g, ' ').trim()
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

async function readJson<T>($: any, path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch {
    return undefined
  }
}

async function loadConfig($: any): Promise<Config> {
  const raw = await readJson<Partial<Config>>($, `${dir}/config.json`)
  if (!raw) {
    await $.fs.write(`${dir}/config.json`, JSON.stringify(DEFAULTS, null, 2) + '\n')
    return DEFAULTS
  }
  const c: Config = { ...DEFAULTS, ...raw, breaks: { ...DEFAULTS.breaks, ...(raw.breaks || {}) } }
  c.delaySeconds = clampNum(c.delaySeconds, 0, 3600, DEFAULTS.delaySeconds)
  c.countdownSeconds = clampNum(c.countdownSeconds, 0, 10, DEFAULTS.countdownSeconds)
  if (!Array.isArray(c.surfaces)) c.surfaces = DEFAULTS.surfaces
  if (!Array.isArray(c.folders)) c.folders = []
  return c
}

async function saveConfig($: any, patch: Partial<Config>) {
  const c = { ...(await loadConfig($)), ...patch }
  await $.fs.write(`${dir}/config.json`, JSON.stringify(c, null, 2) + '\n')
  return c
}

async function loadState($: any): Promise<State> {
  const s = await readJson<State>($, `${dir}/state.json`)
  return s && s.version === 1 ? s : { version: 1, slots: {}, days: {}, history: [], away: null }
}

// Read, change, write. Sessions rarely overlap here; a lost tally tick is fine.
async function mutate<T>($: any, fn: (s: State) => T): Promise<T> {
  const s = await loadState($)
  const out = fn(s)
  await $.fs.write(`${dir}/state.json`, JSON.stringify(s))
  return out
}

function today(s: State, ms: number) {
  const k = dayKey(ms)
  return (s.days[k] ||= emptyDay())
}

// A short log of why Meanwhile did or didn't act: ~/.meanwhile/debug.log
async function dbg($: any, msg: string) {
  try {
    const now = new Date((await $.clock.now()) + tzOffsetMs).toISOString().slice(11, 19)
    let old = ''
    try {
      old = await $.fs.read(`${dir}/debug.log`)
    } catch {}
    const lines = (old + `${now} [${sessionId.slice(0, 8)}] ${msg}\n`).split('\n').slice(-300)
    await $.fs.write(`${dir}/debug.log`, lines.join('\n'))
  } catch {}
}

// ---- the Mac --------------------------------------------------------------
async function osa($: any, ...args: string[]) {
  const r = await $.process.run(['osascript', `${root}/mac/chrome.applescript`, ...args], { timeoutMs: 15000 })
  if (r.exitCode !== 0) {
    const err = (r.stderr || '').trim()
    if (/JavaScript through AppleScript is turned off/.test(err)) jsBlocked = true
    throw new Error(err || 'osascript failed')
  }
  return (r.stdout || '').replace(/\n$/, '')
}

async function chromeJs($: any, tabId: string, call: string): Promise<string> {
  const out = await osa($, 'js', tabId, `${pageJs}\n;${call}`)
  if (out === 'ERR:notab') throw new Error('tab gone')
  return out
}

async function probeTab($: any, tabId: string): Promise<Probe | null> {
  try {
    return JSON.parse(await chromeJs($, tabId, '__mw.probe()')) as Probe
  } catch {
    return null
  }
}

async function frontApp($: any): Promise<string> {
  try {
    const asn = (await $.process.run(['lsappinfo', 'front'])).stdout.trim()
    const info = (await $.process.run(['lsappinfo', 'info', '-only', 'bundleid', asn])).stdout
    return (info.match(/"CFBundleIdentifier"="([^"]+)"/) || [])[1] || ''
  } catch {
    return ''
  }
}

async function frontChromeTab($: any): Promise<{ id: string; url: string } | null> {
  try {
    const out = await osa($, 'front')
    if (!out) return null
    const [id = '', url = ''] = out.split('\n')
    return id ? { id, url } : null
  } catch {
    return null
  }
}

// Back to the exact Terminal tab Claude runs in, when the terminal lets us
async function backToClaude($: any) {
  const scripts: Record<string, string> = {
    'com.apple.Terminal': `tell application "Terminal"
      repeat with w in windows
        repeat with t in tabs of w
          if tty of t is "${tty}" then
            set selected of t to true
            set index of w to 1
          end if
        end repeat
      end repeat
      activate
    end tell`,
    'com.googlecode.iterm2': `tell application "iTerm"
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            if tty of s is "${tty}" then
              select w
              select t
              select s
            end if
          end repeat
        end repeat
      end repeat
      activate
    end tell`,
  }
  try {
    if (tty && scripts[termBundle]) {
      const r = await $.process.run(['osascript', '-e', scripts[termBundle]], { timeoutMs: 8000 })
      if (r.exitCode === 0) return
    }
  } catch {}
  await $.process.run(['open', '-b', termBundle]).catch(() => {})
}

// ---- choosing and showing the break ----------------------------------------
function chooseKind(c: Config, s: State): Kind {
  if (c.break === 'youtube' || c.break === 'leetcode' || c.break === 'blog') return c.break
  if (c.break === 'last') return s.lastKind || 'youtube'
  // auto: match the break to the wait. Your recent long turns predict this one.
  const recent = s.history.filter(ms => ms >= c.delaySeconds * 1000).slice(-8)
  if (recent.length < 3) return s.lastKind || 'youtube'
  const sorted = [...recent].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0
  return median >= c.longWaitSeconds * 1000 ? 'youtube' : c.shortBreak
}

function withTime(url: string, t?: number) {
  if (!t || !/youtube\.com\/watch/.test(url)) return url
  const u = url.replace(/([?&])t=\d+s?&?/, '$1').replace(/[?&]$/, '')
  return u + (u.includes('?') ? '&' : '?') + 't=' + Math.floor(t) + 's'
}

async function openBreak($: any, c: Config, kind: Kind, slot: Slot | undefined) {
  const url = slot?.url || c.breaks[kind].url
  // An existing tab keeps its own place; a reopened one gets it back from the slot
  let tabId = await osa($, 'show', slot?.tabId || '', '')
  let reopened = false
  if (!tabId) {
    tabId = await osa($, 'show', '', withTime(url, slot?.t))
    reopened = true
  }
  if (reopened) {
    for (let i = 0; i < 40; i++) {
      await $.clock.sleep(250)
      const l = await osa($, 'loading', tabId).catch(() => 'gone')
      if (l !== 'true') break
    }
  }
  const spec = JSON.stringify({ t: slot?.t ?? null, y: slot?.y ?? null })
  // A video's element can take a moment to exist after load
  for (let i = 0; i < (reopened ? 8 : 1); i++) {
    try {
      const p = JSON.parse(await chromeJs($, tabId, `__mw.resume(${spec})`)) as Probe
      if (p.video || kind !== 'youtube') break
    } catch {
      break
    }
    await $.clock.sleep(500)
  }
  return tabId
}

// ---- tally ----------------------------------------------------------------
function record(d: Day, p: Probe) {
  if (p.video && p.video.d > 0) {
    const pct = p.video.ended ? 1 : p.video.t / p.video.d
    const v = (d.videos[p.video.id] ||= { title: p.video.title, pct: 0, seconds: p.video.d, watched: 0 })
    v.pct = Math.max(v.pct, pct)
    // Time actually watched: forward progress between two looks, never a seek
    const dt = p.video.t - (v.lastT ?? p.video.t)
    if (dt > 0 && dt < 900) v.watched = (v.watched || 0) + dt
    v.lastT = p.video.t
    v.title = p.video.title || v.title
  }
  if (p.kind === 'leetcode' && p.accepted && p.slug) d.solved[p.slug] = p.problem || p.slug
  if (p.kind === 'blog' && p.scroll && p.scroll.h > p.scroll.vh * 2.2) {
    const key = p.url.split('#')[0] || p.url
    const post = (d.posts[key] ||= { title: p.title, pct: 0 })
    post.pct = Math.max(post.pct, p.scroll.pct)
  }
}

function saveSlot(s: State, tabId: string, p: Probe) {
  const kind: Kind = p.kind === 'video' ? 'youtube' : p.kind
  const prev = s.slots[kind]
  const slot: Slot = { url: p.url, tabId, title: p.title }
  if (p.video) slot.t = Math.floor(p.video.t)
  // Mid-ad there's no programme time to read: keep the spot we had
  else if (kind === 'youtube' && prev?.t != null && prev.url.split('&')[0] === p.url.split('&')[0]) slot.t = prev.t
  if (p.scroll) slot.y = p.scroll.y
  s.slots[kind] = slot
  s.lastKind = kind
}

function union(iv: [number, number][]) {
  const xs = [...iv].sort((a, b) => a[0] - b[0])
  let total = 0
  let cur: [number, number] | null = null
  for (const [a, b] of xs) {
    if (!cur || a > cur[1]) {
      if (cur) total += cur[1] - cur[0]
      cur = [a, b]
    } else cur[1] = Math.max(cur[1], b)
  }
  if (cur) total += cur[1] - cur[0]
  return total
}

function tallyOf(d: Day, extraWork: [number, number][] = []) {
  const workMs = union([...d.work, ...extraWork])
  const breakMs = d.breaks.reduce((n, [a, b]) => n + (b - a), 0)
  const episodes = Object.values(d.videos).filter(v => v.pct >= 0.9).length
  const watchingMin = Math.round(Object.values(d.videos).reduce((n, v) => n + (v.watched || 0), 0) / 60)
  const solved = Object.keys(d.solved).length
  const posts = Object.values(d.posts).filter(p => p.pct >= 0.85).length
  return { workMs, breakMs, episodes, watchingMin, solved, posts, switches: d.switches, returns: d.returns }
}

function tallySentence(t: ReturnType<typeof tallyOf>) {
  const parts = [
    t.episodes ? `watched ${plural(t.episodes, 'episode')}` : t.watchingMin ? `watched ${t.watchingMin} min` : '',
    t.solved ? `solved ${plural(t.solved, 'LeetCode problem')}` : '',
    t.posts ? `read ${plural(t.posts, 'blog post')}` : '',
  ].filter(Boolean)
  const you = parts.length
    ? parts.length === 1
      ? parts[0]
      : parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1]
    : 'took ' + plural(t.switches, 'break')
  return `Today Claude worked ${fmtDur(t.workMs)}. You ${you}.`
}

async function writeTallyPage($: any) {
  const now = await $.clock.now()
  const s = await loadState($)
  const d = today(s, now)
  const extra: [number, number][] = isTurnRunning ? [[turnStartedAt, now]] : []
  const t = tallyOf(d, extra)
  const data = {
    date: dayKey(now),
    tzOffsetMs,
    sentence: tallySentence(t),
    tally: t,
    work: [...d.work, ...extra],
    breaks: d.breaks,
    videos: Object.values(d.videos),
    solved: Object.values(d.solved),
    posts: Object.entries(d.posts).map(([url, p]) => ({ url, ...p })),
  }
  const tpl = await $.fs.read(`${root}/tally/tally.html`)
  const html = tpl.replace('/*MEANWHILE_DATA*/null', JSON.stringify(data).replace(/</g, '\\u003c'))
  const out = `${dir}/tally.html`
  await $.fs.write(out, html)
  return { out, sentence: data.sentence }
}

// ---- the moves ------------------------------------------------------------
function cancelTimer() {
  timer?.cancel()
  timer = null
}

async function arm($: any) {
  if (!isTurnRunning || phase !== 'idle') return
  const c = await loadConfig($)
  if (!c.enabled) return
  // Where it's allowed to act: the terminal and/or the desktop app, and optionally only some project folders
  const surfaces: string[] = await $.session.surfaces().catch(() => [])
  // The desktop app drives its sessions itself and attaches no surface: [] inside Claude.app is the desktop
  if (!surfaces.length && termBundle === 'com.anthropic.claudefordesktop') surfaces.push('desktop')
  if (!surfaces.some(x => c.surfaces.includes(x))) return void dbg($, `not arming: surfaces ${JSON.stringify(surfaces)}`)
  if (c.folders.length) {
    const cwd: string = await $.session.cwd().catch(() => '')
    const inside = c.folders.some(f => {
      const d = f.replace(/^~(?=\/|$)/, home).replace(/\/+$/, '')
      return cwd === d || cwd.startsWith(d + '/')
    })
    if (!inside) return void dbg($, `not arming: ${cwd} is outside folders`)
  }
  phase = 'waiting'
  void dbg($, `armed: break in ${c.delaySeconds}s`)
  timer = $.clock.after(c.delaySeconds * 1000, () => void goAway($))
}

async function goAway($: any) {
  if (phase !== 'waiting' || !isTurnRunning) return
  timer = null
  const c = await loadConfig($)
  const s0 = await loadState($)
  // Someone's already away (another session sent you): leave it to them
  if (s0.away) {
    phase = 'idle'
    return void dbg($, 'not going: already away from another session')
  }
  if (c.onlyWhenWatching) {
    const front = await frontApp($)
    if (front && front !== termBundle) {
      phase = 'idle' // you're busy elsewhere; the next tool call checks again
      return void dbg($, `not going: front app is ${front}, not ${termBundle}`)
    }
  }
  phase = 'away'
  const kind = chooseKind(c, s0)
  try {
    const tabId = await openBreak($, c, kind, s0.slots[kind])
    const now = await $.clock.now()
    await mutate($, s => {
      s.away = { sessionId, since: now, tabId, kind, turnStartedAt }
      s.lastKind = kind
      today(s, now).switches++
    })
    if (c.showPill) {
      const pill = JSON.stringify({ startedAt: turnStartedAt, label: 'Claude is working', sub: "— enjoy, I'll call you back" })
      await chromeJs($, tabId, `__mw.pill(${pill})`).catch(() => {})
    }
    startWatching($)
    void dbg($, `away: ${kind} in tab ${tabId}`)
    $.ui.status(`Meanwhile: on a ${kind === 'youtube' ? 'video' : kind} break`)
  } catch (err) {
    phase = 'idle'
    if (jsBlocked)
      $.ui.toast('Meanwhile: turn on Chrome › View › Developer › Allow JavaScript from Apple Events')
    else $.ui.log(`meanwhile: could not open the break: ${String(err)}`, { to: 'debug' })
    void dbg($, `could not open the break: ${String(err)}`)
  }
}

// While you're away: note what you watch, solve and read, every 15 s
function startWatching($: any) {
  watcher?.cancel()
  watcher = $.clock.every(15000, () => void tick($))
}

async function tick($: any) {
  if (phase !== 'away') return
  if ((await frontApp($)) !== 'com.google.Chrome') return
  const tab = await frontChromeTab($)
  if (!tab) return
  const p = await probeTab($, tab.id)
  if (!p) return
  const now = await $.clock.now()
  await mutate($, s => {
    record(today(s, now), p)
    if (s.away) s.away.tabId = tab.id
  })
}

function doneLine(ms: number, answer: string) {
  const did = [
    edited.size ? `edited ${plural(edited.size, 'file')}` : '',
    commands ? `ran ${plural(commands, 'command')}` : '',
    !edited.size && !commands && searches ? `read ${plural(searches, 'file')}` : '',
  ].filter(Boolean)
  const head = did.length ? `Claude ${did.join(' and ')} in ${fmtDur(ms)}` : `Claude answered in ${fmtDur(ms)}`
  const plain = (l: string) => l.replace(/[*_`#>]+/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim()
  const said = answer ? short(plain(answer.split('\n').find(l => plain(l)) || ''), 70) : ''
  return said ? `${head}: “${said}”` : head + '.'
}

function askLine(tool: string, input: any) {
  const did = [edited.size ? `edited ${plural(edited.size, 'file')}` : '', commands ? `ran ${plural(commands, 'command')}` : '']
    .filter(Boolean)
    .join(' and ')
  let want = `wants your OK to use ${tool}`
  if (tool === 'Bash' && input?.command) want = `wants your OK to run ${short(String(input.command), 48)}`
  else if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool) && input?.file_path)
    want = `wants your OK to edit ${basename(String(input.file_path))}`
  else if (tool === 'WebFetch' && input?.url) want = `wants your OK to open ${short(String(input.url).replace(/^https?:\/\//, ''), 40)}`
  else if (tool === 'Notification' && input?.message) want = `${short(String(input.message).replace(/^Claude\s+/i, ''), 60)}`
  else if (tool === 'AskUserQuestion') {
    const q = input?.questions?.[0]?.question
    want = q ? `has a question: ${short(String(q), 60)}` : 'has a question for you'
  }
  return stop(did ? `Claude ${did} and ${want}` : `Claude ${want}`)
}

// Claude's done (mode 'done') or needs you now (mode 'needs')
async function land($: any, mode: 'done' | 'needs', line: string) {
  if (phase !== 'away') return
  const token = ++landingToken
  phase = 'landing'
  watcher?.cancel()
  watcher = null
  const c = await loadConfig($)
  const s0 = await loadState($)
  const away = s0.away
  if (!away) {
    phase = 'idle'
    return
  }
  const front = await frontApp($)
  const tab = (front === 'com.google.Chrome' && (await frontChromeTab($))) || null
  const tabId = tab?.id || away.tabId
  const isWatching = front === 'com.google.Chrome'
  const secs = mode === 'needs' ? 1 : c.countdownSeconds

  if (isWatching && secs > 0) {
    const pv = await probeTab($, tabId)
    const sub = pv?.video ? `Pausing at ${clock(pv.video.t)} · back to ${appName()}` : `Saving your place · back to ${appName()}`
    const opts = JSON.stringify({ mode, line, seconds: secs, sub })
    await chromeJs($, tabId, `__mw.land(${opts})`).catch(() => {})
    await $.clock.sleep(secs * 1000)
    // A queued prompt started during the count: stay on the break
    if (token !== landingToken) return
  }

  const p = await chromeJs($, tabId, '__mw.pause()')
    .then(o => JSON.parse(o) as Probe)
    .catch(() => null)
  chromeJs($, tabId, '__mw.clear()').catch(() => {})
  const now = await $.clock.now()
  await mutate($, s => {
    const d = today(s, now)
    if (p) {
      record(d, p)
      saveSlot(s, tabId, p)
    }
    if (s.away) d.breaks.push([s.away.since, now, s.away.kind])
    d.returns++
    s.away = null
  })
  if (isWatching) await backToClaude($)
  void dbg($, `back (${mode}): ${line}`)
  phase = 'idle'
  $.ui.status(undefined)
}

function appName() {
  const names: Record<string, string> = {
    'com.apple.Terminal': 'Terminal',
    'com.googlecode.iterm2': 'iTerm',
    'com.mitchellh.ghostty': 'Ghostty',
    'dev.warp.Warp-Stable': 'Warp',
    'com.microsoft.VSCode': 'VS Code',
    'com.anthropic.claudefordesktop': 'Claude',
  }
  return names[termBundle] || 'Claude'
}

function clock(t: number) {
  t = Math.floor(t)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = t % 60
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + ':' + String(s).padStart(2, '0')
}

async function needsYou($: any, tool: string, input: unknown) {
  if (phase === 'waiting') {
    cancelTimer()
    phase = 'idle'
    return
  }
  if (phase !== 'away') return
  const line = askLine(tool, input)
  lastLine = line
  await land($, 'needs', line)
  $.ui.toast(`Meanwhile: ${line}`)
}

// ---- register -------------------------------------------------------------
export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    home = (await $.env.get('HOME')) || ''
    dir = `${home}/.meanwhile`
    root = $.plugin.root
    sessionId = (await $.process.hookEnv())['CLAUDE_CODE_SESSION_ID'] || String(await $.clock.now())
    pageJs = await $.fs.read(`${root}/mac/page.js`)
    const bundle = await $.env.get('__CFBundleIdentifier')
    const prog = await $.env.get('TERM_PROGRAM')
    const byProg: Record<string, string> = {
      Apple_Terminal: 'com.apple.Terminal',
      'iTerm.app': 'com.googlecode.iterm2',
      ghostty: 'com.mitchellh.ghostty',
      WarpTerminal: 'dev.warp.Warp-Stable',
      vscode: 'com.microsoft.VSCode',
    }
    termBundle = bundle || (prog && byProg[prog]) || 'com.apple.Terminal'
    try {
      const pid = (await $.process.hookEnv())['CLAUDE_PID'] || ''
      const r = await $.process.run(['ps', '-o', 'tty=', '-p', pid])
      const t = r.stdout.trim()
      tty = t && t !== '??' ? `/dev/${t}` : ''
    } catch {}
    try {
      const z = (await $.process.run(['date', '+%z'])).stdout.trim() // +0530
      const sign = z.startsWith('-') ? -1 : 1
      tzOffsetMs = sign * (Number(z.slice(1, 3)) * 60 + Number(z.slice(3, 5))) * 60000
    } catch {}
    await loadConfig($) // writes the defaults on first run, so there's a file to edit
    await $.command.register({
      name: 'meanwhile',
      description: 'Take a break while Claude works: tally · on · off · mode · delay',
      argumentHint: '[tally|on|off|mode youtube|leetcode|blog|auto|last|delay <s>]',
    })
    return next(e)
  })

  on('command.run', { command: 'meanwhile' }, async ($, e) => {
    const [cmd = '', arg = ''] = e.args.trim().split(/\s+/)
    if (cmd === 'off') {
      await saveConfig($, { enabled: false })
      cancelTimer()
      if (phase === 'waiting') phase = 'idle'
      return { text: 'Meanwhile is off. /meanwhile on brings it back.' }
    }
    if (cmd === 'on') {
      const c = await saveConfig($, { enabled: true })
      return { text: `Meanwhile is on: after ${c.delaySeconds}s of Claude working, you go on a break.` }
    }
    if (cmd === 'mode') {
      if (!/^(auto|last|youtube|leetcode|blog)$/.test(arg)) return { text: 'Modes: auto, last, youtube, leetcode, blog.' }
      await saveConfig($, { break: arg as Mode })
      return { text: `Meanwhile break: ${arg}.` }
    }
    if (cmd === 'delay') {
      const n = Number(arg)
      if (!isFinite(n) || n < 0) return { text: 'Usage: /meanwhile delay <seconds>' }
      await saveConfig($, { delaySeconds: n })
      return { text: `Meanwhile switches after ${n}s of Claude working.` }
    }
    if (cmd === 'tally' || cmd === '') {
      const { out, sentence } = await writeTallyPage($)
      if (cmd === 'tally') await $.process.run(['open', '-a', 'Google Chrome', out]).catch(() => {})
      const c = await loadConfig($)
      const status = cmd === '' ? `\nMeanwhile is ${c.enabled ? 'on' : 'off'} · break: ${c.break} · after ${c.delaySeconds}s · config: ~/.meanwhile/config.json` : ''
      return { text: sentence + status }
    }
    return { text: 'Usage: /meanwhile [tally|on|off|mode <m>|delay <s>]' }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    isTurnRunning = true
    turnStartedAt = await $.clock.now()
    edited = new Set()
    commands = 0
    searches = 0
    if (phase === 'landing') {
      // A queued prompt started straight away: stay on the break
      landingToken++
      phase = 'away'
      const s = await loadState($)
      if (s.away) await chromeJs($, s.away.tabId, '__mw.clearLand()').catch(() => {})
      startWatching($)
    }
    await arm($)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    isTurnRunning = false
    cancelTimer()
    const now = await $.clock.now()
    const ms = turnStartedAt ? now - turnStartedAt : e.durationMs
    await mutate($, s => {
      if (turnStartedAt) today(s, turnStartedAt).work.push([turnStartedAt, now])
      s.history = [...s.history, ms].slice(-50)
    })
    const result = await next(e)
    if (phase === 'waiting') {
      phase = 'idle'
      return result
    }
    if (phase === 'away') {
      const line = e.isAborted ? 'You stopped Claude.' : doneLine(ms, e.answer)
      lastLine = line
      if (e.isAborted) {
        // You pressed Esc in Terminal, so you're already back: just pause
        void land($, 'needs', line)
        return result
      }
      void land($, 'done', line)
      return { ...result, text: `⏸ Meanwhile · ${line}` }
    }
    return result
  })

  // What Claude does this turn, for the line on the way back
  on('tool.call', async ($, e, next) => {
    const any = e as any
    try {
      if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(any.tool) && any.file_path) edited.add(String(any.file_path))
      else if (any.tool === 'Bash') commands++
      else if (/^(Read|Grep|Glob)$/.test(any.tool)) searches++
      if (any.tool === 'AskUserQuestion') await needsYou($, 'AskUserQuestion', any)
    } catch {}
    const result = await next(e)
    // An answered prompt lets Claude carry on: go back on the break after the delay
    await arm($).catch(() => {})
    return result
  })

  // The permission check came back "ask": a dialog (or auto mode's classifier) is next.
  // Pulling you back for a classifier ask costs a moment; missing a real prompt costs more.
  on('tool.check', async ($, e, next) => {
    const result = await next(e)
    try {
      const any = e as any
      if (any.tool_use_id && result.decision === 'ask' && any.tool !== 'AskUserQuestion')
        await needsYou($, String(any.tool), any.input)
    } catch {}
    return result
  })

  // A permission dialog is about to be shown: you're needed now
  on('classic.PermissionRequest', async ($, e, next) => {
    const any = e as any
    await needsYou($, String(any.tool_name || 'a tool'), any.tool_input).catch(() => {})
    return next(e)
  })

  on('classic.Notification', async ($, e, next) => {
    const any = e as any
    if (any.notification_type && any.notification_type !== 'idle_prompt' && phase === 'away')
      await needsYou($, 'Notification', { message: any.message }).catch(() => {})
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    cancelTimer()
    watcher?.cancel()
    const s = await loadState($)
    if (s.away && s.away.sessionId === sessionId) await mutate($, x => void (x.away = null))
    return next(e)
  })
}
