#!/usr/bin/env node
// Meanwhile tally from the command line: writes ~/.meanwhile/tally.html from ~/.meanwhile/state.json.
//   node tally.mjs           print today's sentence and write the page
//   node tally.mjs --open    also open it in Chrome
//   node tally.mjs --date 2026-12-06
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const dir = join(homedir(), '.meanwhile')
const here = dirname(fileURLToPath(import.meta.url))
const tzOffsetMs = -new Date().getTimezoneOffset() * 60000
const args = process.argv.slice(2)
const date = args.includes('--date') ? args[args.indexOf('--date') + 1] : new Date(Date.now() + tzOffsetMs).toISOString().slice(0, 10)

const state = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'))
const d = state.days?.[date] || { work: [], breaks: [], videos: {}, solved: {}, posts: {}, switches: 0, returns: 0 }

function union(iv) {
  const xs = [...iv].sort((a, b) => a[0] - b[0])
  let total = 0, cur = null
  for (const [a, b] of xs) {
    if (!cur || a > cur[1]) { if (cur) total += cur[1] - cur[0]; cur = [a, b] } else cur[1] = Math.max(cur[1], b)
  }
  return cur ? total + cur[1] - cur[0] : total
}
const fmtDur = ms => { const m = Math.round(ms / 60000); if (m < 1) return Math.max(1, Math.round(ms / 1000)) + 's'; const h = Math.floor(m / 60); return h ? `${h}h ${m % 60}m` : `${m}m` }
const plural = (n, one) => `${n} ${n === 1 ? one : one + 's'}`

const t = {
  workMs: union(d.work),
  breakMs: d.breaks.reduce((n, [a, b]) => n + (b - a), 0),
  episodes: Object.values(d.videos).filter(v => v.pct >= 0.9).length,
  watchingMin: Math.round(Object.values(d.videos).reduce((n, v) => n + (v.watched || 0), 0) / 60),
  solved: Object.keys(d.solved).length,
  posts: Object.values(d.posts).filter(p => p.pct >= 0.85).length,
  switches: d.switches,
  returns: d.returns,
}
const parts = [
  t.episodes ? `watched ${plural(t.episodes, 'episode')}` : t.watchingMin ? `watched ${t.watchingMin} min` : '',
  t.solved ? `solved ${plural(t.solved, 'LeetCode problem')}` : '',
  t.posts ? `read ${plural(t.posts, 'blog post')}` : '',
].filter(Boolean)
const you = parts.length ? (parts.length === 1 ? parts[0] : parts.slice(0, -1).join(', ') + ' and ' + parts.at(-1)) : 'took ' + plural(t.switches, 'break')
const sentence = `Today Claude worked ${fmtDur(t.workMs)}. You ${you}.`

const data = {
  date, tzOffsetMs, sentence, tally: t, work: d.work, breaks: d.breaks,
  videos: Object.values(d.videos), solved: Object.values(d.solved),
  posts: Object.entries(d.posts).map(([url, p]) => ({ url, ...p })),
}
const tpl = readFileSync(join(here, '..', 'tally', 'tally.html'), 'utf8')
const out = join(dir, 'tally.html')
writeFileSync(out, tpl.replace('/*MEANWHILE_DATA*/null', JSON.stringify(data).replace(/</g, '\\u003c')))
console.log(sentence)
console.log(out)
if (args.includes('--open')) execFileSync('open', ['-a', 'Google Chrome', out])
