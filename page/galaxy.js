// The galaxy: every task as a planet around Claude Code. Like an always-on
// agent's outbox, it shows outcomes, not the step-by-step stream: a planet
// is bright when it asks for you and quiet when it doesn't.
//
//   the centre      Claude Code; a click on it shows every project again
//   an orbit        a project (its git repository); a click on its name
//                   makes it today's focus and dims the others
//   a planet        a task: one conversation, or several given one name
//   small dots      the task's other conversations
//   ? / !           it waits for your answer or approval / it failed;
//                   ripples, the brightest and largest
//   ✓ and a dot     it finished in the last day and you haven't seen it
//   dim             it works (a light arc goes round) — no need to watch
//   a ghost         it finished more than a day ago
//   a satellite     a background shell still running
//   a small moon    a subagent, split off its parent
//
// A click opens one planet as a dial: each step from 12 o'clock, clockwise.
// Canvas 2D only, the same interface as scene.js: setAgents, start, stop,
// resize, hit, highlight/selected, and onFrame(anchors) for the name tags,
// which the galaxy draws itself and so leaves empty.
(() => {
  const TAU = Math.PI * 2
  const BG_MS = 15 * 60e3
  const ORANGE = [232, 128, 84]
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
  function hash(s) {
    let h = 2166136261
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
    return h >>> 0
  }
  const unit = (n) => (hash(String(n)) % 100000) / 100000
  // a session's place: the repository, and the folder when it is another
  const where = (a) => [a.repo, a.project && a.project !== a.repo ? a.project : ""].filter(Boolean).join(" / ")
  const WORKING = new Set(["thinking", "executing", "replying"])
  const GREEN = [74, 222, 128]
  // how much each kind of outcome may ask of you: its rank, size and light
  const REVIEW_MS = 24 * 3600e3
  const RANK = { need: 0, review: 1, work: 2, old: 3 }
  const SIZE = { need: 1.3, review: 1, work: 0.82, old: 0.58 }
  const LIGHT = { need: 1, review: 0.92, work: 0.5, old: 0.16 }
  function att(a, now) {
    if (a.status === "waiting" || a.status === "error") return "need"
    if (WORKING.has(a.status)) return "work"
    return now - a.at <= REVIEW_MS ? "review" : "old"
  }
  const orbitOf = (a) => a.repo || a.project || (a.cwd || "").split(/[\\/]/).filter(Boolean).pop() || a.brand?.name || "—"

  // a step's length as a share of the radius: 0.2 s → short, minutes → long
  function stepLen(ms) {
    if (!ms) return 0
    return clamp(Math.log10(1 + ms / 150) / 3, 0.06, 1)
  }
  function fmtMs(ms) {
    if (ms < 1000) return Math.round(ms) + "ms"
    if (ms < 60e3) return (ms / 1000).toFixed(ms < 10e3 ? 1 : 0) + "s"
    if (ms < 3600e3) return Math.floor(ms / 60e3) + "m" + String(Math.round((ms % 60e3) / 1000)).padStart(2, "0") + "s"
    return (ms / 3600e3).toFixed(1) + "h"
  }

  const WORDS = {
    en: { loop: "LOOP", loopN: "Loop {n}", steps: "{n} steps", loopsSteps: "loops · {n} steps", status: "Status", now: "Now",
      back: "Esc or click empty space to go back", core: "Claude Code", none: "no tool calls yet", waitingFor: "for {n}",
      need: "needs you", review: "to review · brighter is newer", work: "working", old: "over a day", runs: "{n} conversations", task: "Task",
      ended: "ended {n} ago", waited: "waiting {n}", m: "{n} min", h: "{n} h", d: "{n} d",
      focusOn: "Focus: {n} · click the centre for all projects", pick: "Click a project's name to see only it" },
    zh: { loop: "LOOP", loopN: "第 {n} 圈", steps: "{n} 步", loopsSteps: "圈 · {n} 步", status: "状态", now: "当前",
      back: "Esc 或点空白处返回星系", core: "Claude Code", none: "还没有工具调用", waitingFor: "{n}",
      need: "需要你", review: "待你看 · 越亮越新", work: "在干活", old: "一天以前", runs: "{n} 段对话", task: "任务",
      ended: "{n}前结束", waited: "等了 {n}", m: "{n} 分钟", h: "{n} 小时", d: "{n} 天",
      focusOn: "焦点：{n} · 点中心看全部项目", pick: "点轨道上的项目名，只看这个项目" },
  }
  const fill = (s, n) => String(s).replace("{n}", n)

  class Galaxy {
    constructor(canvas, opts = {}) {
      this.c = canvas
      this.g = canvas.getContext("2d")
      this.onFrame = opts.onFrame || (() => {})
      this.label = opts.label || ((a) => a.status)
      this.lang = "en"
      this.list = []
      this.planets = new Map() // key → { spin, angle offset, screen pos }
      this.highlight = ""
      this.selected = ""
      this.focusKey = ""
      this.focusT = 0 // 0 galaxy … 1 dial
      this.project = "" // today's focus project, "" for all
      this.labels = [] // where each orbit's name was drawn, for clicks
      this.core = null
      this.t = 0
      this.last = 0
      this.running = false
      this.mouse = null
      this.reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches || false
      this.stars = Array.from({ length: 160 }, (_, i) => [unit("x" + i), unit("y" + i), unit("z" + i)])
      this.resize()
      canvas.addEventListener("pointermove", (e) => { this.mouse = [e.offsetX, e.offsetY] })
      canvas.addEventListener("pointerleave", () => { this.mouse = null })
    }
    get available() { return !!this.g }
    get words() { return WORDS[this.lang] || WORDS.en }
    setLang(l) { this.lang = String(l || "").startsWith("zh") ? "zh" : "en" }
    setSelected(k) { this.selected = k || "" }
    focus(k) { this.focusKey = k || "" }
    setProject(p) { this.project = p || "" }
    get focused() { return this.focusKey }

    resize() {
      const r = this.c.getBoundingClientRect()
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1)
      this.W = Math.max(200, r.width)
      this.H = Math.max(160, r.height)
      this.c.width = Math.round(this.W * dpr)
      this.c.height = Math.round(this.H * dpr)
      this.g.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    setAgents(list) {
      this.list = Array.isArray(list) ? list : []
      const keys = new Set(this.list.map((a) => a.key))
      for (const k of this.planets.keys()) if (!keys.has(k)) this.planets.delete(k)
      for (const a of this.list) {
        if (!this.planets.has(a.key)) this.planets.set(a.key, { spin: unit(a.key + "s") * TAU, born: this.t, x: 0, y: 0, r: 0 })
      }
      if (this.focusKey && !keys.has(this.focusKey)) this.focusKey = ""
    }

    start() {
      if (this.running) return
      this.running = true
      this.last = 0
      this.raf = requestAnimationFrame((n) => this.frame(n))
    }
    stop() {
      this.running = false
      cancelAnimationFrame(this.raf)
    }
    dispose() { this.stop() }

    hit(px, py) {
      if (this.focusT > 0.5) {
        // in the dial, only the dial itself is a target (it closes nothing)
        const d = this.dial
        if (d && Math.hypot(px - d.x, py - d.y) < d.R * 1.35) return this.focusKey
        return ""
      }
      for (const l of this.labels) {
        if (px >= l.x && px <= l.x + l.w && py >= l.y && py <= l.y + l.h) return "orbit:" + l.name
      }
      let best = "", bd = Infinity
      for (const [k, p] of this.planets) {
        if (!p.r) continue
        const d = Math.hypot(px - p.x, py - p.y)
        if (d < p.r + 8 && d < bd) { bd = d; best = k }
      }
      if (!best && this.project && this.core && Math.hypot(px - this.core.x, py - this.core.y) < this.core.r) return "core"
      return best
    }

    // ---- layout ---------------------------------------------------------
    layout(now) {
      const W = this.W, H = this.H
      const u = clamp(Math.min(W, H * 1.2) / 900, 0.55, 1.5)
      const cx = W / 2, cy = H * 0.5
      const tilt = 0.4
      const coreR = 34 * u
      // the orbits: one per project, oldest innermost, so a new project
      // adds an orbit on the outside and the others keep their places
      const all = this.list.filter((a) => !a.subagent || !this.parentOf(a))
      // a task is one planet: the conversations given one name, led by the
      // one that asks most of you, then the newest; the rest are its dots
      const tasks = new Map()
      for (const a of all) {
        a._att = att(a, now)
        const id = a.task ? "task:" + a.task : a.key
        const t = tasks.get(id) || []
        t.push(a)
        tasks.set(id, t)
      }
      const top = []
      for (const t of tasks.values()) {
        t.sort((x, y) => RANK[x._att] - RANK[y._att] || y.at - x.at)
        t[0]._members = t.length
        t[0]._started = Math.min(...t.map((x) => x.started || x.at || now))
        top.push(t[0])
        for (const x of t.slice(1)) { const st = this.planets.get(x.key); if (st) st.r = 0 }
      }
      const projects = new Map()
      for (const a of top) {
        // one orbit per git repository: its worktrees and subfolders share it
        const p = orbitOf(a)
        const o = projects.get(p) || { name: p, started: Infinity, list: [], need: 0, review: 0 }
        o.started = Math.min(o.started, a._started)
        o.list.push(a)
        if (a._att === "need") o.need++
        else if (a._att === "review") o.review++
        projects.set(p, o)
      }
      const orbits = [...projects.values()].sort((a, b) => a.started - b.started || (a.name < b.name ? -1 : 1))
      const maxR = Math.min(W * 0.47, (H * 0.43) / tilt)
      const r0 = Math.max(coreR * 3.4, maxR * (orbits.length > 3 ? 0.36 : 0.45))
      const gap = orbits.length > 1 ? (maxR - r0) / (orbits.length - 1) : 0
      orbits.forEach((o, i) => {
        o.r = orbits.length > 1 ? r0 + gap * i : (r0 + maxR) / 2
        o.i = i
        // planets on one orbit spread out, each from its own starting angle
        o.list.sort((a, b) => (a._started || 0) - (b._started || 0) || (a.key < b.key ? -1 : 1))
        const base = unit(o.name) * TAU
        o.list.forEach((a, j) => { a._orbit = o; a._theta0 = base + (j / o.list.length) * TAU })
      })
      return { u, cx, cy, tilt, coreR, orbits, top }
    }
    parentOf(a) {
      if (!a.parent) return null
      return this.list.find((p) => p !== a && (p.session === a.parent || p.key === a.parent || p.key.endsWith("|" + a.parent))) || null
    }

    // ---- the frame --------------------------------------------------------
    frame(n) {
      if (!this.running) return
      const dt = this.last ? Math.min(0.1, (n - this.last) / 1000) : 0
      this.last = n
      this.t += dt
      const want = this.focusKey ? 1 : 0
      this.focusT = clamp(this.focusT + (want ? 1 : -1) * dt * 2.2, 0, 1)
      this.draw(Date.now(), dt)
      this.onFrame([])
      this.raf = requestAnimationFrame((m) => this.frame(m))
    }

    draw(now, dt) {
      const g = this.g, W = this.W, H = this.H
      const L = this.layout(now)
      const f = ease(this.focusT)
      g.clearRect(0, 0, W, H)
      // the sky
      g.fillStyle = "#0b0b0e"
      g.fillRect(0, 0, W, H)
      const glow = g.createRadialGradient(L.cx, L.cy, 0, L.cx, L.cy, Math.max(W, H) * 0.6)
      glow.addColorStop(0, "rgba(150,72,40,0.30)")
      glow.addColorStop(0.35, "rgba(90,44,28,0.12)")
      glow.addColorStop(1, "rgba(0,0,0,0)")
      g.fillStyle = glow
      g.fillRect(0, 0, W, H)
      for (const [x, y, z] of this.stars) {
        g.fillStyle = `rgba(255,255,255,${0.05 + z * 0.18})`
        g.fillRect(x * W, y * H, z > 0.85 ? 1.5 : 1, z > 0.85 ? 1.5 : 1)
      }

      const ga = 1 - f * 0.88 // the galaxy fades behind the dial
      if (ga > 0.01) {
        g.save()
        g.globalAlpha = ga
        this.drawGalaxy(L, now, dt)
        g.restore()
      }
      if (f > 0.01) {
        const a = this.list.find((x) => x.key === this.focusKey) || this.lastFocused
        if (a) { this.lastFocused = a; this.drawDial(a, L, now, f) }
      } else this.dial = null
    }

    drawGalaxy(L, now, dt) {
      const g = this.g
      const { cx, cy, tilt, u, coreR, orbits } = L
      const speed = this.reducedMotion ? 0.15 : 1
      // the orbits, and each one's project written under the core
      for (const o of orbits) {
        g.beginPath()
        g.ellipse(cx, cy, o.r, o.r * tilt, 0, 0, TAU)
        g.strokeStyle = !this.project ? "rgba(255,255,255,0.09)" : o.name === this.project ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.035)"
        g.lineWidth = 1
        g.stroke()
      }
      // the planets, with depth: the far side small and behind the core
      const drawn = []
      for (const o of orbits) {
        const w = 0.018 / Math.sqrt(o.i + 1) * speed
        for (const a of o.list) {
          const th = a._theta0 + this.t * w
          const x = cx + Math.cos(th) * o.r
          const y = cy + Math.sin(th) * o.r * tilt
          const depth = (Math.sin(th) + 1) / 2 // 0 far … 1 near
          drawn.push({ a, x, y, depth, th })
        }
      }
      // the far half first, then the core, then the near half
      drawn.sort((p, q) => p.depth - q.depth)
      const far = drawn.filter((p) => p.depth < 0.5), near = drawn.filter((p) => p.depth >= 0.5)
      for (const p of far) this.drawPlanet(p, L, now, dt)
      this.drawCore(cx, cy, coreR, u)
      this.core = { x: cx, y: cy, r: coreR * 1.4 }
      // project names stack beneath the core, on each orbit's near edge;
      // each says what in it asks for you, and a click makes it the focus
      this.labels = []
      g.font = `${Math.round(10.5 * u)}px ui-monospace, SFMono-Regular, Menlo, monospace`
      if ("letterSpacing" in g) g.letterSpacing = "1px"
      g.textBaseline = "middle"
      for (const o of orbits) {
        const y = cy + o.r * tilt
        const name = o.name.length > 22 ? o.name.slice(0, 21) + "…" : o.name
        const on = this.project === o.name, off = this.project && !on
        const hot = this.highlight === "orbit:" + o.name
        const marks = [[o.need, ORANGE], [o.review, GREEN]].filter(([n]) => n > 0)
        const markW = marks.reduce((s, [n]) => s + 12 * u + g.measureText(String(n)).width, 0)
        const w = g.measureText(name).width + 14 + markW
        const h = 16 * u, x0 = cx - w / 2, y0 = y - h / 2
        g.fillStyle = on ? "rgba(255,255,255,0.92)" : hot ? "rgba(40,40,46,0.95)" : "rgba(11,11,14,0.85)"
        g.beginPath(); g.roundRect ? g.roundRect(x0, y0, w, h, h / 2) : g.rect(x0, y0, w, h); g.fill()
        if (hot && !on) { g.strokeStyle = "rgba(255,255,255,0.3)"; g.lineWidth = 1; g.stroke() }
        g.textAlign = "left"
        g.fillStyle = on ? "#0b0b0e" : off ? "rgba(255,255,255,0.22)" : hot ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.45)"
        let tx = x0 + 7
        g.fillText(name, tx, y)
        tx += g.measureText(name).width
        for (const [n, c] of marks) {
          tx += 5 * u
          g.fillStyle = rgba(c, off ? 0.4 : 1)
          g.beginPath(); g.arc(tx + 3 * u, y, 3 * u, 0, TAU); g.fill()
          tx += 8 * u
          g.fillStyle = on ? "#0b0b0e" : off ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.8)"
          g.fillText(String(n), tx, y)
          tx += g.measureText(String(n)).width
        }
        this.labels.push({ name: o.name, x: x0, y: y0, w, h })
      }
      if ("letterSpacing" in g) g.letterSpacing = "0px"
      g.textAlign = "center"
      for (const p of near) this.drawPlanet(p, L, now, dt)
      // subagents: small moons split off their parent's latest spike
      for (const a of this.list) {
        if (!a.subagent) continue
        const parent = this.parentOf(a)
        if (!parent) continue
        const pp = this.planets.get(parent.key), me = this.planets.get(a.key)
        if (!pp || !pp.r || !me) continue
        this.drawMoon(a, pp, me, L, now, dt)
      }
      this.drawKey(L)
      // the one under the pointer: a card
      const hot = this.highlight && this.planets.get(this.highlight)
      if (hot && hot.r && this.focusT < 0.05) {
        const a = this.list.find((x) => x.key === this.highlight)
        if (a) this.drawCard(a, hot, L, now)
      }
    }

    // how long ago, in minutes, hours or days
    age(ms) {
      const w = this.words, m = Math.max(1, Math.round(ms / 60e3))
      return m < 60 ? fill(w.m, m) : m < 1440 ? fill(w.h, Math.round(m / 60)) : fill(w.d, Math.round(m / 1440))
    }

    // the key in the lower left, and what a click on a project's name does
    drawKey(L) {
      const g = this.g, w = this.words, u = L.u
      if (this.focusT > 0.05) return
      g.save()
      g.font = `${Math.round(11 * u)}px ui-sans-serif, -apple-system, "PingFang SC", sans-serif`
      g.textAlign = "left"; g.textBaseline = "middle"
      let x = 16, y = this.H - 16
      const items = [["need", ORANGE, 1], ["review", GREEN, 1], ["work", [255, 255, 255], 0.5], ["old", [255, 255, 255], 0.18]]
      for (const [k, c, a] of items) {
        g.fillStyle = rgba(c, a)
        g.beginPath(); g.arc(x + 4, y, 4, 0, TAU); g.fill()
        g.fillStyle = "rgba(255,255,255,0.5)"
        g.fillText(w[k], x + 12, y)
        x += 12 + g.measureText(w[k]).width + 14
      }
      g.textAlign = "right"
      g.fillStyle = this.project ? "rgba(255,255,255,0.7)" : "rgba(255,255,255,0.35)"
      g.fillText(this.project ? fill(w.focusOn, this.project) : w.pick, this.W - 16, y)
      g.restore()
    }

    // Claude Code: an orange asterisk, turning slowly, with a soft ring
    drawCore(cx, cy, R, u) {
      const g = this.g
      const halo = g.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 3.2)
      halo.addColorStop(0, "rgba(240,140,90,0.35)")
      halo.addColorStop(0.4, "rgba(200,100,60,0.10)")
      halo.addColorStop(1, "rgba(0,0,0,0)")
      g.fillStyle = halo
      g.beginPath(); g.arc(cx, cy, R * 3.2, 0, TAU); g.fill()
      for (let i = 0; i < 3; i++) {
        g.beginPath()
        g.arc(cx, cy, R * (1.75 + i * 0.12), 0, TAU)
        g.strokeStyle = `rgba(232,128,84,${0.22 - i * 0.06})`
        g.lineWidth = 1
        g.stroke()
      }
      const rot = this.t * (this.reducedMotion ? 0.02 : 0.12)
      g.save()
      g.translate(cx, cy)
      g.lineCap = "round"
      g.shadowColor = "rgba(240,140,90,0.55)"
      g.shadowBlur = 18 * u
      const N = 11
      for (let i = 0; i < N; i++) {
        const ang = rot + (i / N) * TAU + Math.sin(i * 2.3) * 0.08
        const len = R * (0.92 + 0.28 * ((i * 7) % 5) / 4)
        const grad = g.createLinearGradient(0, 0, Math.cos(ang) * len, Math.sin(ang) * len)
        grad.addColorStop(0, "#f6b48c")
        grad.addColorStop(1, "#c4643c")
        g.strokeStyle = grad
        g.lineWidth = R * 0.2
        g.beginPath()
        g.moveTo(Math.cos(ang) * R * 0.18, Math.sin(ang) * R * 0.18)
        g.lineTo(Math.cos(ang) * len, Math.sin(ang) * len)
        g.stroke()
      }
      g.shadowBlur = 0
      const ball = g.createRadialGradient(-R * 0.08, -R * 0.08, 0, 0, 0, R * 0.26)
      ball.addColorStop(0, "#ffd9bf")
      ball.addColorStop(1, "#b9572f")
      g.fillStyle = ball
      g.beginPath(); g.arc(0, 0, R * 0.24, 0, TAU); g.fill()
      g.restore()
    }

    planetRadius(a, u, scale) {
      const n = a.stepCount || a.steps?.length || 0
      return (12 + 2.6 * Math.log2(1 + n)) * u * scale * (SIZE[a._att] || 1)
    }

    drawPlanet(p, L, now, dt) {
      const g = this.g
      const { a, x, y, depth } = p
      const st = this.planets.get(a.key)
      const scale = 0.72 + depth * 0.4
      const r = this.planetRadius(a, L.u, scale)
      const working = WORKING.has(a.status)
      const waiting = a.status === "waiting"
      const err = a.status === "error"
      // spin: fast while it works, almost still otherwise
      const spinRate = (working ? 0.55 : waiting ? 0.04 : 0.012) * (this.reducedMotion ? 0.2 : 1)
      st.spin += dt * spinRate
      Object.assign(st, { x, y, r })
      const hot = this.highlight === a.key || this.selected === a.key
      const k = a._att || "old"
      // another project than today's focus: faint, but a planet that waits
      // for you still shows
      const off = this.project && orbitOf(a) !== this.project
      // a result fades over its day: just ended is bright, a day old is dim
      const fresh = k === "review" ? 1 - clamp(Math.log1p((now - a.at) / 60e3) / Math.log1p(1440), 0, 1) : 1
      const base = k === "review" ? 0.3 + 0.68 * fresh : LIGHT[k]
      const light = base * (off ? (k === "need" ? 0.55 : 0.22) : 1)
      g.save()
      g.globalAlpha *= Math.max(light, hot ? 0.85 : 0) * (0.7 + depth * 0.3)

      // it waits for you, or failed: ripples going out
      if (waiting || err) {
        const c = err ? [239, 80, 68] : ORANGE
        for (let i = 0; i < 3; i++) {
          const q = ((this.t * 0.45 + i / 3) % 1)
          g.beginPath()
          g.arc(x, y, r * (1.05 + q * 1.3), 0, TAU)
          g.strokeStyle = rgba(c, (1 - q) * 0.55)
          g.lineWidth = 1.2
          g.stroke()
          if (err) break
        }
      }

      // the body; the step-by-step stream stays in the dial
      const body = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r)
      if (working) { body.addColorStop(0, "#3a2620"); body.addColorStop(0.7, "#1a1513"); body.addColorStop(1, "#2c1a14") }
      else if (err) { body.addColorStop(0, "#3a1c1c"); body.addColorStop(1, "#160d0d") }
      else if (waiting) { body.addColorStop(0, "#3d2a1a"); body.addColorStop(1, "#17110c") }
      else { body.addColorStop(0, "#26272d"); body.addColorStop(1, "#0f1013") }
      g.fillStyle = body
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill()
      g.strokeStyle = hot ? "rgba(255,255,255,0.7)" : err ? "rgba(239,80,68,0.8)" : waiting ? rgba(ORANGE, 0.85)
        : k === "review" ? rgba(GREEN, 0.55) : working ? "rgba(232,128,84,0.45)" : "rgba(255,255,255,0.22)"
      g.lineWidth = hot || waiting || err ? 1.6 : 1
      g.stroke()
      if (working) {
        // warm glow on its lower edge
        const rim = g.createRadialGradient(x, y + r * 0.5, 0, x, y + r * 0.5, r)
        rim.addColorStop(0, "rgba(232,128,84,0.22)")
        rim.addColorStop(1, "rgba(232,128,84,0)")
        g.fillStyle = rim
        g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill()
      }

      // thinking: a light arc going round
      if (a.status === "thinking" || a.status === "replying" || a.status === "executing") {
        const head = this.t * (a.status === "executing" ? 1.6 : 2.6)
        const tail = head - 1.3
        const grad = g.createConicGradient ? g.createConicGradient(tail, x, y) : null
        if (grad) {
          grad.addColorStop(0, rgba(ORANGE, 0))
          grad.addColorStop(1.3 / TAU, rgba(ORANGE, 0.95))
          grad.addColorStop(1.3 / TAU + 0.001, rgba(ORANGE, 0))
          grad.addColorStop(1, rgba(ORANGE, 0))
          g.strokeStyle = grad
        } else g.strokeStyle = rgba(ORANGE, 0.8)
        g.lineWidth = 2
        g.beginPath(); g.arc(x, y, r + 2.5, tail, head); g.stroke()
        g.fillStyle = "#ffd2b8"
        g.shadowColor = rgba(ORANGE, 1); g.shadowBlur = 10
        g.beginPath(); g.arc(x + Math.cos(head) * (r + 2.5), y + Math.sin(head) * (r + 2.5), 2.4, 0, TAU); g.fill()
        g.shadowBlur = 0
      }

      // background shells: satellites
      const bgs = (a.bg || []).filter((t0) => now - t0 < BG_MS && a.sub !== "stopped")
      bgs.forEach((t0, i) => {
        const orbitR = r * (1.55 + i * 0.25)
        g.beginPath()
        g.ellipse(x, y, orbitR, orbitR * 0.38, -0.35, 0, TAU)
        g.setLineDash([2, 3]); g.strokeStyle = "rgba(255,255,255,0.18)"; g.lineWidth = 0.8; g.stroke(); g.setLineDash([])
        const th = this.t * 1.1 + i * 2.1
        const ex = Math.cos(th) * orbitR, ey = Math.sin(th) * orbitR * 0.38
        const sx = x + ex * Math.cos(-0.35) - ey * Math.sin(-0.35)
        const sy = y + ex * Math.sin(-0.35) + ey * Math.cos(-0.35)
        g.fillStyle = "#f3e9e2"; g.shadowColor = "rgba(255,255,255,0.8)"; g.shadowBlur = 6
        g.beginPath(); g.arc(sx, sy, 2.6, 0, TAU); g.fill(); g.shadowBlur = 0
      })

      // the task's other conversations: small dots over its top edge
      const extra = Math.min((a._members || 1) - 1, 9)
      for (let i = 0; i < extra; i++) {
        const ang = -Math.PI / 2 + (i - (extra - 1) / 2) * 0.3
        g.fillStyle = "rgba(255,255,255,0.55)"
        g.beginPath(); g.arc(x + Math.cos(ang) * (r + 6 * L.u), y + Math.sin(ang) * (r + 6 * L.u), 1.8 * L.u, 0, TAU); g.fill()
      }

      // what it asks of you: ? an answer, ! a failure, ✓ a result to see
      const mark = err ? "!" : waiting ? "?" : k === "review" ? "✓" : ""
      g.textAlign = "center"; g.textBaseline = "middle"
      if (mark) {
        g.fillStyle = err ? "rgb(239,80,68)" : waiting ? rgba(ORANGE, 1) : rgba(GREEN, 0.95)
        g.font = `600 ${Math.round(r * 0.78)}px ui-sans-serif, -apple-system, "Helvetica Neue", sans-serif`
        // under half an hour old: it glows
        if (k === "review" && now - a.at < 30 * 60e3) { g.shadowColor = rgba(GREEN, 0.9); g.shadowBlur = 12 }
        g.fillText(mark, x, y + 1)
        g.shadowBlur = 0
      }
      // names only where they matter: what asks for you, or what you point at
      const named = hot || (!off && (k === "need" || k === "review" || (k === "work" && depth > 0.5)))
      if (named) {
        const name = a.task || a.title || ""
        g.font = `${Math.round(11 * L.u * scale)}px ui-sans-serif, -apple-system, "PingFang SC", sans-serif`
        g.fillStyle = hot ? "rgba(255,255,255,0.9)" : k === "work" ? "rgba(255,255,255,0.45)" : "rgba(255,255,255,0.78)"
        g.fillText(name.length > 16 ? name.slice(0, 15) + "…" : name, x, y + r + 16 * L.u * scale)
        // and when: how long ago it ended, or how long it has waited
        const when = k === "review" || k === "old" ? fill(this.words.ended, this.age(now - a.at))
          : k === "need" ? fill(this.words.waited, this.age(now - a.at)) : ""
        if (when) {
          g.font = `${Math.round(10 * L.u * scale)}px ui-sans-serif, -apple-system, "PingFang SC", sans-serif`
          g.fillStyle = "rgba(255,255,255,0.42)"
          g.fillText(when, x, y + r + 30 * L.u * scale)
        }
      }
      g.restore()
    }

    drawMoon(a, pp, me, L, now, dt) {
      const g = this.g
      const parent = this.list.find((x) => x.key === this.parentOf(a)?.key)
      const n = parent?.steps?.length || 1
      const N = Math.max(Math.min(n, 56), 12)
      const ang = pp.spin - Math.PI / 2 + ((Math.min(n, 56) - 1) / N) * TAU + 0.4 * (unit(a.key) - 0.5)
      const d = pp.r * 2.2 + 18 * L.u
      const x = pp.x + Math.cos(ang) * d, y = pp.y + Math.sin(ang) * d
      const r = (5 + 2.2 * Math.log2(1 + (a.stepCount || 0))) * L.u
      Object.assign(me, { x, y, r })
      me.spin += dt * (WORKING.has(a.status) ? 0.8 : 0.02)
      const sx = pp.x + Math.cos(ang) * pp.r, sy = pp.y + Math.sin(ang) * pp.r
      g.save()
      g.globalAlpha *= (a.status === "done" ? 0.5 : 1) * (this.project && parent && orbitOf(parent) !== this.project ? 0.25 : 1)
      g.beginPath()
      g.moveTo(sx, sy)
      g.quadraticCurveTo(pp.x + Math.cos(ang + 0.35) * d * 0.6, pp.y + Math.sin(ang + 0.35) * d * 0.6, x, y)
      g.strokeStyle = rgba(ORANGE, 0.55); g.lineWidth = 1; g.setLineDash([3, 3]); g.stroke(); g.setLineDash([])
      const body = g.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r)
      body.addColorStop(0, "#3a2a24"); body.addColorStop(1, "#120f0e")
      g.fillStyle = body
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill()
      g.strokeStyle = WORKING.has(a.status) ? rgba(ORANGE, 0.8) : "rgba(255,255,255,0.3)"
      g.lineWidth = 1; g.stroke()
      if (WORKING.has(a.status)) {
        const h = this.t * 3
        g.fillStyle = rgba(ORANGE, 1)
        g.beginPath(); g.arc(x + Math.cos(h) * (r + 2), y + Math.sin(h) * (r + 2), 1.6, 0, TAU); g.fill()
      }
      g.restore()
    }

    // a hover card: project, title, status · loop · steps, current step
    drawCard(a, p, L, now) {
      const g = this.g, w = this.words
      const loops = a.loops || a.stepCount || 0
      const lines = [
        [w.status, `${this.label(a)} · ${fill(w.loopN, loops)} · ${fill(w.steps, a.stepCount || 0)}`],
      ]
      if (a.task) lines.unshift([w.task, `${a.task} · ${fill(w.runs, a._members || 1)}`])
      const last = (a.steps || [])[(a.steps || []).length - 1]
      const step = a.step || (last ? last[0] : "")
      if (step) {
        const ms = last ? (last[2] || now - last[1]) : 0
        lines.push([w.now, `${step.length > 34 ? step.slice(0, 33) + "…" : step}${ms ? " · " + fmtMs(ms) : ""}`])
      }
      const u = L.u
      g.save()
      g.font = `${Math.round(12 * u)}px ui-sans-serif, -apple-system, "PingFang SC", sans-serif`
      const tw = Math.max(...lines.map(([k, v]) => g.measureText(v).width + 48 * u), 180 * u)
      const bw = tw + 24 * u, bh = (54 + lines.length * 20) * u
      let bx = p.x - bw - p.r - 14, by = p.y - bh / 2
      if (bx < 8) bx = p.x + p.r + 14
      bx = clamp(bx, 8, this.W - bw - 8); by = clamp(by, 8, this.H - bh - 8)
      g.fillStyle = "rgba(24,24,28,0.94)"
      g.strokeStyle = "rgba(255,255,255,0.12)"
      g.lineWidth = 1
      g.beginPath(); g.roundRect ? g.roundRect(bx, by, bw, bh, 8) : g.rect(bx, by, bw, bh); g.fill(); g.stroke()
      g.textAlign = "left"; g.textBaseline = "alphabetic"
      g.fillStyle = a.status === "waiting" ? rgba(ORANGE, 1) : "rgba(255,255,255,0.8)"
      g.beginPath(); g.arc(bx + 14 * u, by + 17 * u, 2.5, 0, TAU); g.fill()
      g.font = `${Math.round(10 * u)}px ui-monospace, Menlo, monospace`
      g.fillStyle = "rgba(255,255,255,0.55)"
      g.fillText((where(a) || a.brand?.name || "").toUpperCase(), bx + 22 * u, by + 21 * u)
      g.font = `600 ${Math.round(13.5 * u)}px ui-sans-serif, -apple-system, "PingFang SC", sans-serif`
      g.fillStyle = "#fff"
      g.fillText(a.title.length > 28 ? a.title.slice(0, 27) + "…" : a.title, bx + 12 * u, by + 41 * u)
      g.font = `${Math.round(12 * u)}px ui-sans-serif, -apple-system, "PingFang SC", sans-serif`
      lines.forEach(([k, v], i) => {
        const ly = by + (66 + i * 20) * u
        g.fillStyle = "rgba(255,255,255,0.42)"; g.fillText(k, bx + 12 * u, ly)
        g.fillStyle = "rgba(255,255,255,0.88)"; g.fillText(v, bx + 50 * u, ly)
      })
      g.restore()
    }

    // ---- the dial: one session, each step from 12 o'clock, clockwise ------
    drawDial(a, L, now, f) {
      const g = this.g, w = this.words
      const W = this.W, H = this.H
      const R = Math.min(W * (W > 760 ? 0.17 : 0.34), H * 0.3)
      // the agent's panel opens on the right: keep the dial clear of it
      const x = W > 760 ? Math.min(W * 0.6, (W - 420) * 0.64) : W / 2, y = H * 0.52
      this.dial = { x, y, R }
      const steps = a.steps || []
      const N = Math.max(steps.length, 24)
      g.save()
      g.globalAlpha = f
      // a dark disc so the galaxy behind stays out of the way
      const back = g.createRadialGradient(x, y, R * 0.5, x, y, R * 1.9)
      back.addColorStop(0, "rgba(11,11,14,0.96)"); back.addColorStop(1, "rgba(11,11,14,0)")
      g.fillStyle = back
      g.beginPath(); g.arc(x, y, R * 1.9, 0, TAU); g.fill()
      // the rings
      g.strokeStyle = "rgba(255,255,255,0.28)"; g.lineWidth = 1.2
      g.beginPath(); g.arc(x, y, R, 0, TAU); g.stroke()
      g.strokeStyle = "rgba(255,255,255,0.08)"; g.lineWidth = 1
      g.beginPath(); g.arc(x, y, R * 0.72, 0, TAU); g.stroke()
      // the tick marks: one per step, inside the ring
      for (let i = 0; i < N; i++) {
        const ang = -Math.PI / 2 + (i / N) * TAU
        const c0 = Math.cos(ang), s0 = Math.sin(ang)
        g.strokeStyle = i < steps.length ? "rgba(255,255,255,0.32)" : "rgba(255,255,255,0.08)"
        g.lineWidth = 0.8
        g.beginPath(); g.moveTo(x + c0 * R * 0.9, y + s0 * R * 0.9); g.lineTo(x + c0 * R * 0.95, y + s0 * R * 0.95); g.stroke()
      }
      // the spikes, drawn in as the dial opens: 12 o'clock first
      const shown = Math.ceil(steps.length * clamp(f * 1.15, 0, 1))
      let hover = null
      for (let i = 0; i < shown; i++) {
        const [name, at, ms] = steps[i]
        const open = !ms
        const ang = -Math.PI / 2 + (i / N) * TAU
        const c0 = Math.cos(ang), s0 = Math.sin(ang)
        const len = R * (0.06 + 0.5 * stepLen(open ? Math.max(200, now - at) : ms))
        const latest = i === steps.length - 1
        const x1 = x + c0 * (R + 3), y1 = y + s0 * (R + 3), x2 = x + c0 * (R + 3 + len), y2 = y + s0 * (R + 3 + len)
        if (this.mouse && Math.hypot(this.mouse[0] - x2, this.mouse[1] - y2) < 7) hover = { name, ms: ms || now - at, x: x2, y: y2, i }
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2)
        g.strokeStyle = latest ? rgba(ORANGE, 1) : `rgba(255,255,255,${0.25 + 0.4 * stepLen(ms)})`
        g.lineWidth = latest ? 1.8 : 0.9
        g.stroke()
        if (latest || ms > 20000 || (hover && hover.i === i)) {
          g.fillStyle = latest ? rgba(ORANGE, 1) : "rgba(255,255,255,0.75)"
          g.beginPath(); g.arc(x2, y2, latest ? 2.6 : 1.8, 0, TAU); g.fill()
        }
      }
      // 12 o'clock
      g.fillStyle = "#0b0b0e"; g.strokeStyle = "rgba(255,255,255,0.7)"; g.lineWidth = 1.2
      g.beginPath(); g.arc(x, y - R, 3.2, 0, TAU); g.fill(); g.stroke()
      // the centre
      const loops = a.loops || a.stepCount || 0
      const last = steps[steps.length - 1]
      g.textAlign = "center"; g.textBaseline = "middle"
      g.fillStyle = "rgba(255,255,255,0.5)"
      g.font = `${Math.round(R * 0.07)}px ui-sans-serif, -apple-system, "PingFang SC", sans-serif`
      g.fillText(fill(w.loopN, loops), x, y - R * 0.3)
      g.fillStyle = "#fff"
      g.font = `200 ${Math.round(R * 0.34)}px ui-sans-serif, -apple-system, "Helvetica Neue", sans-serif`
      g.fillText(String(loops), x, y - R * 0.04)
      g.fillStyle = "rgba(255,255,255,0.5)"
      g.font = `${Math.round(R * 0.065)}px ui-sans-serif, -apple-system, "PingFang SC", sans-serif`
      g.fillText(fill(w.loopsSteps, a.stepCount || steps.length), x, y + R * 0.18)
      if (last) {
        g.fillStyle = "rgba(255,255,255,0.85)"
        g.font = `${Math.round(R * 0.075)}px ui-sans-serif, -apple-system, "PingFang SC", sans-serif`
        g.fillText(last[0], x, y + R * 0.31)
        g.fillStyle = "rgba(255,255,255,0.45)"
        g.font = `${Math.round(R * 0.06)}px ui-monospace, Menlo, monospace`
        g.fillText(fmtMs(last[2] || now - last[1]), x, y + R * 0.42)
      } else {
        g.fillStyle = "rgba(255,255,255,0.45)"
        g.font = `${Math.round(R * 0.065)}px ui-sans-serif, -apple-system, sans-serif`
        g.fillText(w.none, x, y + R * 0.31)
      }
      // what it is, to the left on a wide stage
      if (W > 760) {
        const lx = Math.max(24, W * 0.06), ly = y - R * 0.5
        g.textAlign = "left"; g.textBaseline = "alphabetic"
        g.fillStyle = "rgba(255,255,255,0.45)"
        g.font = `11px ui-monospace, Menlo, monospace`
        g.fillText(where(a).toUpperCase(), lx, ly)
        g.fillStyle = "#fff"
        g.font = `600 22px ui-sans-serif, -apple-system, "PingFang SC", sans-serif`
        g.fillText(a.title.length > 18 ? a.title.slice(0, 17) + "…" : a.title, lx, ly + 32)
        g.font = `13px ui-sans-serif, -apple-system, "PingFang SC", sans-serif`
        g.fillStyle = a.status === "waiting" || a.status === "error" ? rgba(ORANGE, 1) : "rgba(255,255,255,0.7)"
        g.fillText(this.label(a), lx, ly + 60)
        g.fillStyle = "rgba(255,255,255,0.4)"
        g.font = `12px ui-monospace, Menlo, monospace`
        if (a.model) g.fillText(a.model, lx, ly + 84)
      }
      // the step under the pointer
      if (hover) {
        const txt = `${hover.name} · ${fmtMs(hover.ms)}`
        g.font = `12px ui-sans-serif, -apple-system, sans-serif`
        const tw = g.measureText(txt).width + 16
        const bx = clamp(hover.x + 10, 8, W - tw - 8), by = clamp(hover.y - 26, 8, H - 30)
        g.fillStyle = "rgba(24,24,28,0.95)"; g.strokeStyle = "rgba(255,255,255,0.15)"
        g.beginPath(); g.roundRect ? g.roundRect(bx, by, tw, 22, 6) : g.rect(bx, by, tw, 22); g.fill(); g.stroke()
        g.fillStyle = "#fff"; g.textAlign = "left"; g.textBaseline = "middle"
        g.fillText(txt, bx + 8, by + 11)
      }
      g.textAlign = "center"; g.textBaseline = "alphabetic"
      g.fillStyle = "rgba(255,255,255,0.32)"
      g.font = `11px ui-sans-serif, -apple-system, "PingFang SC", sans-serif`
      g.fillText(w.back, W / 2, H - 16)
      g.restore()
    }
  }

  globalThis.AgentOfficeGalaxy = { Galaxy, stepLen, fmtMs }
})()
