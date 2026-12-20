// Meanwhile: the part that runs inside the break tab (YouTube, LeetCode, a blog).
// Sent ahead of every call; installs window.__mw once per page (per version).
// No innerHTML anywhere: YouTube enforces Trusted Types, so the DOM is built by hand.
(function () {
  var VERSION = 8
  if (window.__mw && window.__mw.version === VERSION) return
  if (window.__mw && window.__mw.clear) try { window.__mw.clear() } catch (e) {}

  var ORANGE = '#D77757'
  var HOST_ID = 'meanwhile-host'

  function el(tag, cls, text) {
    var n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = text
    return n
  }
  function svg(tag, attrs) {
    var n = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (var k in attrs) n.setAttribute(k, attrs[k])
    return n
  }

  var CSS = [
    ':host{all:initial}',
    '*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Inter",system-ui,sans-serif;-webkit-font-smoothing:antialiased}',
    '.glass{background:linear-gradient(135deg,rgba(255,255,255,.86),rgba(255,250,246,.62));-webkit-backdrop-filter:blur(26px) saturate(180%);backdrop-filter:blur(26px) saturate(180%);border:1px solid rgba(255,255,255,.95);box-shadow:0 1px 0 #fff inset,0 -1px 0 rgba(215,119,87,.10) inset,0 28px 70px -18px rgba(70,35,15,.55),0 8px 22px -8px rgba(70,35,15,.28),0 0 0 1px rgba(215,119,87,.10)}',
    // the pill while you are on a break
    '.pill{position:fixed;top:18px;right:18px;z-index:2147483647;display:flex;align-items:center;gap:10px;padding:9px 16px 9px 12px;border-radius:999px;color:#2a211c;font-size:14px;font-weight:600;letter-spacing:-.01em;transform-origin:top right;animation:pillIn .7s cubic-bezier(.2,1.3,.4,1) both;pointer-events:none}',
    '.pill .spark{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;color:#fff;font-size:13px;background:radial-gradient(circle at 32% 28%,#f3b49b,' + ORANGE + ' 55%,#a9492c);box-shadow:0 0 0 0 rgba(215,119,87,.55);animation:pulse 1.8s ease-out infinite}',
    '.pill .time{font-variant-numeric:tabular-nums;color:' + ORANGE + '}',
    '.pill .sub{font-weight:500;color:#7a6a60;max-width:0;overflow:hidden;white-space:nowrap;transition:max-width .8s ease,margin .8s ease}',
    '.pill.open .sub{max-width:300px;margin-left:2px}',
    '@keyframes pillIn{from{opacity:0;transform:translateY(-14px) scale(.8)}to{opacity:1;transform:none}}',
    '@keyframes pulse{0%{box-shadow:0 0 0 0 rgba(215,119,87,.55)}100%{box-shadow:0 0 0 12px rgba(215,119,87,0)}}',
    // the landing card
    '.veil{position:fixed;inset:0;z-index:2147483646;background:radial-gradient(120% 90% at 50% 60%,rgba(30,16,8,.10),rgba(30,16,8,.55));animation:fade .5s ease both;pointer-events:none}',
    '.card{position:fixed;left:50%;top:50%;z-index:2147483647;width:min(560px,calc(100vw - 48px));padding:26px 28px 24px;border-radius:28px;color:#221a15;transform:translate(-50%,-50%);animation:cardIn .75s cubic-bezier(.18,1.25,.35,1) both;display:flex;gap:22px;align-items:center;pointer-events:none}',
    '.card.out{animation:cardOut .35s ease-in both}',
    '.ring{position:relative;flex:0 0 92px;height:92px;filter:drop-shadow(0 10px 18px rgba(215,119,87,.45))}',
    '.ring svg{position:absolute;inset:0;transform:rotate(-90deg)}',
    '.ring .num{position:absolute;inset:0;display:grid;place-items:center;font-size:40px;font-weight:750;letter-spacing:-.04em;color:' + ORANGE + ';font-variant-numeric:tabular-nums}',
    '.ring .bang{font-size:44px}',
    '.txt{min-width:0}',
    '.eyebrow{font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:' + ORANGE + ';margin-bottom:6px;display:flex;align-items:center;gap:7px}',
    '.eyebrow i{width:7px;height:7px;border-radius:50%;background:' + ORANGE + ';box-shadow:0 0 0 4px rgba(215,119,87,.18)}',
    '.title{font-size:30px;font-weight:750;letter-spacing:-.035em;line-height:1.05}',
    '.line{margin-top:9px;font-size:16px;line-height:1.35;color:#4b3f38;font-weight:500}',
    '.sub2{margin-top:12px;font-size:12.5px;color:#8a7a70;font-weight:500;display:flex;gap:6px;align-items:center}',
    '.sub2 b{color:#5a4b42;font-weight:650}',
    '@keyframes fade{from{opacity:0}to{opacity:1}}',
    '@keyframes cardIn{from{opacity:0;transform:translate(-50%,-38%) scale(.86) rotateX(14deg)}to{opacity:1;transform:translate(-50%,-50%)}}',
    '@keyframes cardOut{to{opacity:0;transform:translate(-50%,-56%) scale(.96)}}'
  ].join('\n')

  var host, root, pillNode, pillTimer, landNode, veilNode, fadeTimer

  function mount() {
    if (host && host.isConnected) { place(); return root }
    host = document.getElementById(HOST_ID)
    if (!host) {
      host = el('div')
      host.id = HOST_ID
      root = host.attachShadow({ mode: 'open' })
      var st = el('style')
      st.textContent = CSS
      root.appendChild(st)
    } else root = host.shadowRoot
    place()
    return root
  }
  // A fullscreen video hides everything outside the fullscreen element
  function place() {
    var parent = document.fullscreenElement || document.body || document.documentElement
    if (host.parentNode !== parent) parent.appendChild(host)
  }
  document.addEventListener('fullscreenchange', function () { if (host) place() })

  function media() {
    return Array.prototype.slice.call(document.querySelectorAll('video,audio'))
  }
  function mainVideo() {
    var vs = media().filter(function (v) { return v.tagName === 'VIDEO' && v.duration > 0 })
    vs.sort(function (a, b) { return b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight })
    return vs[0] || null
  }

  function probe() {
    var host_ = location.hostname, out = { url: location.href, title: document.title, host: host_, kind: 'blog' }
    var v = mainVideo()
    if (/(^|\.)youtube\.com$/.test(host_)) {
      out.kind = 'youtube'
      var p = document.getElementById('movie_player'), data = null
      try { data = p && p.getVideoData && p.getVideoData() } catch (e) {}
      out.ad = !!(p && p.classList && p.classList.contains('ad-showing'))
      if (v && !out.ad) {
        var id = null
        try { id = new URL(location.href).searchParams.get('v') } catch (e) {}
        out.video = {
          id: id || (data && data.video_id) || location.pathname,
          t: v.currentTime, d: v.duration, paused: v.paused, ended: v.ended,
          title: (data && data.title) || document.title.replace(/ - YouTube$/, '')
        }
      }
    } else if (/(^|\.)leetcode\.(com|cn)$/.test(host_)) {
      out.kind = 'leetcode'
      var m = location.pathname.match(/\/problems\/([^/]+)/)
      out.slug = m ? m[1] : null
      var r = document.querySelector('[data-e2e-locator="submission-result"]')
      out.accepted = !!(r && /Accepted/.test(r.textContent))
      var h = document.querySelector('.text-title-large, [data-cy="question-title"]')
      out.problem = h ? h.textContent.trim() : (out.slug || '')
    } else if (v) {
      out.kind = 'video'
      out.video = { id: location.pathname, t: v.currentTime, d: v.duration, paused: v.paused, ended: v.ended, title: document.title }
    }
    var se = document.scrollingElement || document.documentElement
    out.scroll = { y: Math.round(window.scrollY), h: se.scrollHeight, vh: window.innerHeight, pct: Math.min(1, (window.scrollY + window.innerHeight) / Math.max(1, se.scrollHeight)) }
    out.fullscreen = !!document.fullscreenElement
    return out
  }

  function play() {
    var p = document.getElementById('movie_player')
    var v = mainVideo()
    if (!v) return false
    var pr = v.play()
    if (pr && pr.catch) pr.catch(function () {
      try { if (p && p.playVideo) p.playVideo(); else (document.querySelector('.ytp-play-button') || {}).click() } catch (e) {}
    })
    return true
  }

  // spec: { t, y }: bring the page back to where it was
  function resume(spec) {
    spec = spec || {}
    var v = mainVideo()
    var pl = document.getElementById('movie_player')
    var isAd = !!(pl && pl.classList && pl.classList.contains('ad-showing'))
    if (v) {
      if (!isAd && spec.t != null && Math.abs(v.currentTime - spec.t) > 4) v.currentTime = spec.t
      play()
    } else if (spec.y) {
      window.scrollTo({ top: spec.y, behavior: Math.abs(window.scrollY - spec.y) > 4000 ? 'auto' : 'smooth' })
    }
    return probe()
  }

  function pause() {
    clearInterval(fadeTimer)
    media().forEach(function (m) {
      if (!m.paused) m.pause()
      if (m.__mwVol != null) { m.volume = m.__mwVol; m.__mwVol = null }
    })
    return probe()
  }

  // Lower the volume over `ms`, so the pause doesn't land like a slap
  function fadeOut(ms) {
    var ms_ = Math.max(200, ms), steps = 24, i = 0
    var vs = media().filter(function (m) { return !m.paused })
    vs.forEach(function (m) { if (m.__mwVol == null) m.__mwVol = m.volume })
    clearInterval(fadeTimer)
    fadeTimer = setInterval(function () {
      i++
      vs.forEach(function (m) { m.volume = Math.max(0, m.__mwVol * (1 - (i / steps) * 0.85)) })
      if (i >= steps) clearInterval(fadeTimer)
    }, ms_ / steps)
  }

  function fmt(s) {
    s = Math.max(0, Math.floor(s))
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (x < 10 ? '0' : '') + x
  }

  // opts: { startedAt (ms epoch), label, sub }
  function pill(opts) {
    var r = mount()
    clearInterval(pillTimer)
    if (pillNode) pillNode.remove()
    pillNode = el('div', 'pill glass open')
    var spark = el('div', 'spark', '✻')
    var label = el('span', null, (opts.label || 'Claude is working') + ' · ')
    var time = el('span', 'time', '0:00')
    var sub = el('span', 'sub', opts.sub || '')
    label.appendChild(time)
    pillNode.appendChild(spark)
    pillNode.appendChild(label)
    if (opts.sub) pillNode.appendChild(sub)
    r.appendChild(pillNode)
    var start = opts.startedAt || Date.now()
    var tick = function () { time.textContent = fmt((Date.now() - start) / 1000) }
    tick()
    pillTimer = setInterval(tick, 500)
    setTimeout(function () { if (pillNode) pillNode.classList.remove('open') }, 4200)
    return true
  }

  // opts: { mode: 'done'|'needs', title, line, sub, seconds }
  function land(opts) {
    var r = mount()
    clearLand()
    var secs = Math.max(1, opts.seconds || 3)
    veilNode = el('div', 'veil')
    landNode = el('div', 'card glass')
    var ring = el('div', 'ring')
    var g = svg('svg', { viewBox: '0 0 92 92', width: '92', height: '92' })
    var defs = svg('defs', {})
    var lg = svg('linearGradient', { id: 'mwg', x1: '0', y1: '0', x2: '1', y2: '1' })
    lg.appendChild(svg('stop', { offset: '0', 'stop-color': '#F2A78A' }))
    lg.appendChild(svg('stop', { offset: '1', 'stop-color': '#C2573A' }))
    defs.appendChild(lg)
    g.appendChild(defs)
    g.appendChild(svg('circle', { cx: '46', cy: '46', r: '40', fill: 'rgba(255,255,255,.7)', stroke: 'rgba(215,119,87,.16)', 'stroke-width': '8' }))
    var C = 2 * Math.PI * 40
    var arc = svg('circle', { cx: '46', cy: '46', r: '40', fill: 'none', stroke: 'url(#mwg)', 'stroke-width': '8', 'stroke-linecap': 'round', 'stroke-dasharray': String(C), 'stroke-dashoffset': '0' })
    g.appendChild(arc)
    ring.appendChild(g)
    var num = el('div', 'num' + (opts.mode === 'needs' ? ' bang' : ''), opts.mode === 'needs' ? '!' : String(secs))
    ring.appendChild(num)
    var txt = el('div', 'txt')
    var eb = el('div', 'eyebrow')
    eb.appendChild(el('i'))
    eb.appendChild(el('span', null, opts.mode === 'needs' ? 'Meanwhile · heads up' : 'Meanwhile · break over'))
    txt.appendChild(eb)
    txt.appendChild(el('div', 'title', opts.title || (opts.mode === 'needs' ? 'Claude needs you' : "Claude's done")))
    if (opts.line) txt.appendChild(el('div', 'line', opts.line))
    if (opts.sub) {
      var s2 = el('div', 'sub2')
      s2.appendChild(el('span', null, opts.sub))
      txt.appendChild(s2)
    }
    landNode.appendChild(ring)
    landNode.appendChild(txt)
    r.appendChild(veilNode)
    r.appendChild(landNode)
    if (pillNode) { pillNode.remove(); pillNode = null; clearInterval(pillTimer) }
    // the ring drains over the countdown, the number ticks down
    var t0 = performance.now(), total = secs * 1000
    if (opts.mode !== 'needs') fadeOut(total)
    var raf = function (now) {
      if (!landNode) return
      var k = Math.min(1, (now - t0) / total)
      arc.setAttribute('stroke-dashoffset', String(C * k))
      if (opts.mode !== 'needs') num.textContent = String(Math.max(1, Math.ceil(secs - (now - t0) / 1000)))
      if (k < 1) requestAnimationFrame(raf)
    }
    requestAnimationFrame(raf)
    return true
  }

  function clearLand() {
    if (landNode) { var n = landNode, v = veilNode; n.classList.add('out'); if (v) v.style.transition = 'opacity .35s', v.style.opacity = '0'; setTimeout(function () { n.remove(); if (v) v.remove() }, 380) }
    landNode = null
    veilNode = null
  }

  function clear() {
    clearInterval(pillTimer)
    if (pillNode) pillNode.remove()
    pillNode = null
    clearLand()
    return true
  }

  window.__mw = {
    version: VERSION,
    probe: function () { return JSON.stringify(probe()) },
    resume: function (s) { return JSON.stringify(resume(s)) },
    pause: function () { return JSON.stringify(pause()) },
    pill: function (o) { return pill(o) },
    land: function (o) { return land(o) },
    clearLand: function () { clearLand(); return true },
    clear: function () { return clear() },
    ready: function () { return document.readyState }
  }
})();
