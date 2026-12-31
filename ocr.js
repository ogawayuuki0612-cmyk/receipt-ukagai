/* レシートの文字を、この端末の中だけで読み取る。写真は外へ送らない。
   文字認識: PP-OCRv6 small（PaddleOCR, Apache-2.0）／実行: ONNX Runtime Web（MIT） */
const OCR = (() => {
  let det, rec, dict, ok, loading;
  const FILES = [["det.onnx", 5041451], ["rec-2.onnx", 10646738], ["dict.txt", 74946]];
  const TOTAL = FILES.reduce((a, f) => a + f[1], 0), STORE = "ukagai-ocr-1";

  async function get(name, tick) { // 一度読み込んだら端末に残す
    let c = null; try { c = await caches.open(STORE); if (name === "rec-2.onnx") c.delete("rec.onnx"); const h = await c.match(name); if (h) { const b = await h.arrayBuffer(); tick(b.byteLength); return b; } } catch {}
    const r = await fetch(name); if (!r.ok) throw { code: "network" };
    const parts = []; let n = 0;
    if (r.body?.getReader) { const rd = r.body.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; tick(value.length); } }
    else { const b = new Uint8Array(await r.arrayBuffer()); parts.push(b); tick(b.length); }
    const blob = new Blob(parts); try { await c?.put(name, new Response(blob)); } catch {}
    return blob.arrayBuffer();
  }
  function load(onProgress) {
    return loading ??= (async () => {
      let n = 0; const tick = k => onProgress?.(Math.min(1, (n += k) / TOTAL));
      const [d, r, t] = await Promise.all(FILES.map(f => get(f[0], tick)));
      ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = true; // 画面が固まらないよう裏で動かす
      const o = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
      det = await ort.InferenceSession.create(new Uint8Array(d), o); rec = await ort.InferenceSession.create(new Uint8Array(r), o);
      dict = ["", ...new TextDecoder().decode(t).split("\n"), " "];
      ok = jis(dict);
    })().catch(e => { loading = null; throw e?.code ? e : { code: "engine", message: String(e?.message || e) }; });
  }
  /* 日本のレシートに出ない字（中国語の略字など）を候補から外す。Shift_JIS にある字だけを残す */
  function jis(d) {
    const s = new Set(), t = new TextDecoder("shift_jis"), add = b => { const c = t.decode(new Uint8Array(b)); if (c.length === 1 && c !== "\ufffd") s.add(c); };
    for (let a = 0x20; a < 0x7f; a++) add([a]); for (let a = 0xa1; a < 0xe0; a++) add([a]);
    for (let a = 0x81; a < 0xfd; a++) if (a < 0xa0 || a > 0xdf) for (let b = 0x40; b < 0xfd; b++) if (b !== 0x7f) add([a, b]);
    s.add("¥"); s.add("・"); s.add("〜"); return Uint8Array.from(d, (c, i) => i === 0 || c === " " || s.has(c) ? 1 : 0);
  }
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  const tensor = (cv, w, h, W = w) => { // BGR、-1〜1
    const p = cv.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data, a = new Float32Array(3 * W * h), s = W * h;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { const k = y * W + x; a[k] = p[i + 2] / 127.5 - 1; a[k + s] = p[i + 1] / 127.5 - 1; a[k + 2 * s] = p[i] / 127.5 - 1; }
    return a;
  };

  /* 文字のかたまりを囲む、傾いた四角を求める */
  function hull(p) { p.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const x = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), f = q => { const r = []; for (const v of q) { while (r.length > 1 && x(r.at(-2), r.at(-1), v) <= 0) r.pop(); r.push(v); } r.pop(); return r; }; return [...f(p), ...f([...p].reverse())]; }
  function rect(pts) { const h = hull(pts); let best = null; if (h.length < 3) return null;
    for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length], t = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(t), s = Math.sin(t); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const [x, y] of h) { const u = x * c + y * s, v = y * c - x * s; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
      const A = (x1 - x0) * (y1 - y0); if (!best || A < best.A) { const u = (x0 + x1) / 2, v = (y0 + y1) / 2; best = { A, w: x1 - x0, h: y1 - y0, t, cx: u * c - v * s, cy: u * s + v * c }; } }
    let { w, h: H, t } = best; t = Math.atan2(Math.sin(t), Math.cos(t)); if (Math.abs(Math.cos(t)) < Math.SQRT1_2) { [w, H] = [H, w]; t += Math.PI / 2; } t = Math.atan2(Math.sin(t), Math.cos(t)); if (Math.cos(t) < 0) t += Math.PI; t = Math.atan2(Math.sin(t), Math.cos(t));
    return { ...best, w, h: H, t }; }
  async function detect(src) {
    const lim = Math.min(Math.sqrt(1.25e6 / (src.width * src.height)), 2560 / Math.max(src.width, src.height), 2);
    const w = Math.max(32, Math.round(src.width * lim / 32) * 32), h = Math.max(32, Math.round(src.height * lim / 32) * 32), c = canvas(w, h);
    const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(src, 0, 0, w, h);
    const x0 = tensor(c, w, h), gray = Float32Array.from({ length: w * h }, (_, i) => (x0[i] + x0[i + w * h] + x0[i + 2 * w * h]) / 3);
    const out = Object.values(await det.run({ x: new ort.Tensor("float32", x0, [1, 3, h, w]) }))[0].data;
    const seen = new Uint8Array(w * h), st = new Int32Array(w * h), boxes = [];
    for (let i = 0; i < w * h; i++) { if (seen[i] || out[i] <= .3) continue;
      let n = 1, k = 0, sum = 0; st[0] = i; seen[i] = 1; const edge = [];
      while (k < n) { const j = st[k++], x = j % w, y = (j / w) | 0; sum += out[j]; let e = x === 0 || y === 0 || x === w - 1 || y === h - 1;
        for (const [q, ok] of [[j - 1, x > 0], [j + 1, x < w - 1], [j - w, y > 0], [j + w, y < h - 1]]) { if (!ok) continue; if (out[q] <= .3) e = true; else if (!seen[q]) { seen[q] = 1; st[n++] = q; } }
        if (e) edge.push([x, y], [x + 1, y + 1]); }
      if (n < 12 || sum / n < .5) continue; const r = rect(edge); if (!r || Math.min(r.w, r.h) < 3) continue;
      const d = r.w * r.h * 1.6 / (2 * (r.w + r.h)), sx = src.width / w, sy = src.height / h;
      // 囲みの中の明るさから、白い紙に黒い字かどうかを見る
      const v = [], rim = [], ct = Math.cos(r.t), sn = Math.sin(r.t); for (let a = -.48; a <= .48; a += .02) for (let e = -.6; e <= .6; e += .15) { const X = Math.round(r.cx + a * r.w * ct - e * r.h * sn), Y = Math.round(r.cy + a * r.w * sn + e * r.h * ct); if (X >= 0 && Y >= 0 && X < w && Y < h) { v.push(gray[Y * w + X]); if (Math.abs(e) > .4) rim.push(gray[Y * w + X]); } }
      v.sort((a, b) => a - b); rim.sort((a, b) => a - b); const q = k => v[Math.min(v.length - 1, v.length * k | 0)], dark = Math.max(q(.5), rim[rim.length >> 1] ?? -1) > (q(.03) + q(.97)) / 2;
      boxes.push({ dark, v, bg: q(.9), px: r.cx, py: r.cy, pw: r.w, cx: r.cx * sx, cy: r.cy * sy, w: (r.w + 2 * d) * sx, h: (r.h + 2 * d) * sy, t: Math.atan2(Math.sin(r.t) * sy, Math.cos(r.t) * sx) }); }
    return Object.assign(boxes, { gray, W: w, H: h });
  }
  /* レシートの紙の範囲を探す。うしろの机やキーボードの文字を読まないようにするため */
  function paper(b) {
    const { gray, W, H } = b, ink = b.filter(x => x.dark), B = 8, w = Math.ceil(W / B), h = Math.ceil(H / B); if (ink.length < 3) return null;
    const lum = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = []; for (let j = y * B; j < Math.min(H, y * B + B); j += 2) for (let i = x * B; i < Math.min(W, x * B + B); i += 2) v.push(gray[j * W + i] + 1); v.sort((p, q) => p - q); lum[y * w + x] = v[v.length * .7 | 0]; }
    // 明るさがなだらかに続く所までを同じ紙とみなす。影があってもよく、紙のふちの急な暗さで止まる
    const at = x => Math.min(h - 1, Math.max(0, x.py / B | 0)) * w + Math.min(w - 1, Math.max(0, x.px / B | 0)), used = new Uint8Array(w * h), st = new Int32Array(w * h); let top = null;
    for (const s of ink) { let i0 = at(s); if (used[i0]) continue; const L = Math.max(s.v[s.v.length * .8 | 0] + 1, .05), e = { l: new Int32Array(h).fill(1e6), r: new Int32Array(h).fill(-1), t: new Int32Array(w).fill(1e6), b: new Int32Array(w).fill(-1) }, val = new Float32Array(w * h);
      let n = 1, k = 0; st[0] = i0; val[i0] = L; while (k < n) { const j = st[k++], x = j % w, y = j / w | 0, c = val[j]; used[j] = 1; e.l[y] = Math.min(e.l[y], x); e.r[y] = Math.max(e.r[y], x); e.t[x] = Math.min(e.t[x], y); e.b[x] = Math.max(e.b[x], y);
        for (const [q, o] of [[j - 1, x > 0], [j + 1, x < w - 1], [j - w, y > 0], [j + w, y < h - 1]]) if (o && !val[q] && lum[q] > c * .86 && lum[q] > L * .3) { val[q] = c * .6 + lum[q] * .4; st[n++] = q; } }
      e.in = x => { const j = at(x), X = j % w, Y = j / w | 0; return X >= e.l[Y] && X <= e.r[Y] && Y >= e.t[X] && Y <= e.b[X]; }; e.hit = b.filter(e.in).reduce((a, x) => a + (x.dark ? x.pw : 0), 0); if (!top || e.hit > top.hit) top = e; }
    if (b.filter(top.in).length < 3 || top.hit < ink.reduce((a, x) => a + x.pw, 0) * .4) return null;
    const k = b.filter(top.in), e = f => k.flatMap(x => [f(x, 1), f(x, -1)]), X = e((x, s) => x.cx + s * (Math.abs(Math.cos(x.t)) * x.w + Math.abs(Math.sin(x.t)) * x.h) / 2), Y = e((x, s) => x.cy + s * (Math.abs(Math.sin(x.t)) * x.w + Math.abs(Math.cos(x.t)) * x.h) / 2);
    const x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y), m = Math.max(x1 - x0, y1 - y0) * .04;
    return { x: x0 - m, y: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m, has: top.in };
  }
  async function read(src, b) {
    const w = Math.max(16, Math.min(1600, Math.round(b.w * 48 / b.h))), W = Math.ceil(Math.max(w, 160) / 32) * 32, c = canvas(w, 48), g = c.getContext("2d", { willReadFrequently: true });
    g.imageSmoothingQuality = "high"; g.scale(w / b.w, 48 / b.h); g.translate(b.w / 2, b.h / 2); g.rotate(-b.t); g.translate(-b.cx, -b.cy); g.drawImage(src, 0, 0);
    const o = Object.values(await rec.run({ x: new ort.Tensor("float32", tensor(c, w, 48, W), [1, 3, 48, W]) }))[0], [, T, C] = o.dims, p = o.data;
    let s = "", last = 0, sc = 0, n = 0; for (let t = 0; t < T; t++) { let m = 0, v = -1; for (let k = t * C, e = k + C, j = 0; k < e; k++, j++) if (p[k] > v && ok[j]) { v = p[k]; m = j; } if (m && m !== last) { s += dict[m] ?? ""; sc += v; n++; } last = m; }
    return { ...b, text: s.trim(), score: n ? sc / n : 0 };
  }
  const turn = (src, q) => { const c = q % 2 ? canvas(src.height, src.width) : canvas(src.width, src.height), g = c.getContext("2d"); g.translate(c.width / 2, c.height / 2); g.rotate(q * Math.PI / 2); g.drawImage(src, -src.width / 2, -src.height / 2); return c; };
  async function scan(src, boxes, onStep, signal) { const out = []; for (let i = 0; i < boxes.length; i++) { if (signal?.aborted) throw { code: "cancelled" }; const r = await read(src, boxes[i]); if (r.text) out.push(r); onStep?.((i + 1) / boxes.length); } return out; }
  const mean = l => l.length ? l.reduce((a, b) => a + b.score, 0) / l.length : 0;
  /** 画像 → 行の配列。1行は左から右へ並んだ {text,score,...}。横向きや逆さの写真は回して読む */
  async function lines(src, onStep, signal) {
    let all = await detect(src); if (signal?.aborted) throw { code: "cancelled" };
    let pp = paper(all);
    if (pp && pp.w * pp.h < .8 * src.width * src.height) { // 紙だけを切り出して、大きくして見直す
      const x = Math.max(0, pp.x) | 0, y = Math.max(0, pp.y) | 0, w = Math.ceil(Math.min(src.width - x, pp.w)), h = Math.ceil(Math.min(src.height - y, pp.h));
      const c = canvas(w, h); c.getContext("2d").drawImage(src, -x, -y); src = c; all = await detect(src); pp = paper(all); if (signal?.aborted) throw { code: "cancelled" };
    }
    if (pp) all = all.filter(pp.has);
    if (all.filter(b => b.h > b.w * 1.5).length > all.length / 2) { src = turn(src, 1); all = await detect(src); }
    let boxes = all.filter(b => b.w > b.h * .6);
    const big = [...boxes].sort((a, b) => b.w - a.w).slice(0, 6); // 長い行だけ先に読み、逆さでないか確かめる
    if (big.length && mean(await scan(src, big, null, signal)) < .75) { const s2 = turn(src, 2), b2 = big.map(b => ({ ...b, cx: src.width - b.cx, cy: src.height - b.cy })); if (mean(await scan(s2, b2, null, signal)) > mean(await scan(src, big, null, signal))) { src = s2; boxes = boxes.map(b => ({ ...b, cx: src.width - b.cx, cy: src.height - b.cy })); } }
    const wide = boxes.filter(b => b.w > b.h * 3).map(b => b.t).sort((a, b) => a - b), t = wide.length ? wide[wide.length >> 1] : 0;
    const out = (await scan(src, boxes, onStep, signal)).filter(r => r.score > .5).map(r => ({ ...r, u: r.cx * Math.cos(t) + r.cy * Math.sin(t), v: r.cy * Math.cos(t) - r.cx * Math.sin(t) }));
    out.sort((a, b) => a.v - b.v); const rows = [];
    for (const b of out) { let r = null, gap = 1e9; for (const q of rows) { const near = q.reduce((m, z) => Math.abs(z.u - b.u) < Math.abs(m.u - b.u) ? z : m), d = Math.abs(near.v - b.v); if (d < gap && d < .5 * Math.min(near.h, b.h) && q.every(z => Math.abs(z.u - b.u) > (z.w + b.w) * .35)) { gap = d; r = q; } } r ? r.push(b) : rows.push([b]); }
    return rows.map(r => r.sort((a, b) => a.u - b.u));
  }
  return { load, lines };
})();
