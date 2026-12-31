/* レシートの文字を、この端末の中だけで読み取る。写真は外へ送らない。
   文字認識: PP-OCRv6 small（PaddleOCR, Apache-2.0）／実行: ONNX Runtime Web（MIT） */
const OCR = (() => {
  let det, rec, dict, loading;
  const FILES = [["det.onnx", 5041451], ["rec.onnx", 10646738], ["dict.txt", 74946]];
  const TOTAL = FILES.reduce((a, f) => a + f[1], 0), STORE = "ukagai-ocr-1";

  async function get(name, tick) { // 一度読み込んだら端末に残す
    let c = null; try { c = await caches.open(STORE); const h = await c.match(name); if (h) { const b = await h.arrayBuffer(); tick(b.byteLength); return b; } } catch {}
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
    })().catch(e => { loading = null; throw e?.code ? e : { code: "engine", message: String(e?.message || e) }; });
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
    const lim = Math.min(1280 / Math.max(src.width, src.height), Math.max(1, 736 / Math.min(src.width, src.height)));
    const w = Math.max(32, Math.round(src.width * lim / 32) * 32), h = Math.max(32, Math.round(src.height * lim / 32) * 32), c = canvas(w, h);
    const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(src, 0, 0, w, h);
    const out = Object.values(await det.run({ x: new ort.Tensor("float32", tensor(c, w, h), [1, 3, h, w]) }))[0].data;
    const seen = new Uint8Array(w * h), st = new Int32Array(w * h), boxes = [];
    for (let i = 0; i < w * h; i++) { if (seen[i] || out[i] <= .3) continue;
      let n = 1, k = 0, sum = 0; st[0] = i; seen[i] = 1; const edge = [];
      while (k < n) { const j = st[k++], x = j % w, y = (j / w) | 0; sum += out[j]; let e = x === 0 || y === 0 || x === w - 1 || y === h - 1;
        for (const [q, ok] of [[j - 1, x > 0], [j + 1, x < w - 1], [j - w, y > 0], [j + w, y < h - 1]]) { if (!ok) continue; if (out[q] <= .3) e = true; else if (!seen[q]) { seen[q] = 1; st[n++] = q; } }
        if (e) edge.push([x, y], [x + 1, y + 1]); }
      if (n < 12 || sum / n < .5) continue; const r = rect(edge); if (!r || Math.min(r.w, r.h) < 3) continue;
      const d = r.w * r.h * 1.6 / (2 * (r.w + r.h)), sx = src.width / w, sy = src.height / h;
      boxes.push({ cx: r.cx * sx, cy: r.cy * sy, w: (r.w + 2 * d) * sx, h: (r.h + 2 * d) * sy, t: Math.atan2(Math.sin(r.t) * sy, Math.cos(r.t) * sx) }); }
    return boxes;
  }
  async function read(src, b) {
    const w = Math.max(16, Math.min(1600, Math.round(b.w * 48 / b.h))), W = Math.ceil(Math.max(w, 160) / 32) * 32, c = canvas(w, 48), g = c.getContext("2d", { willReadFrequently: true });
    g.imageSmoothingQuality = "high"; g.scale(w / b.w, 48 / b.h); g.translate(b.w / 2, b.h / 2); g.rotate(-b.t); g.translate(-b.cx, -b.cy); g.drawImage(src, 0, 0);
    const o = Object.values(await rec.run({ x: new ort.Tensor("float32", tensor(c, w, 48, W), [1, 3, 48, W]) }))[0], [, T, C] = o.dims, p = o.data;
    let s = "", last = 0, sc = 0, n = 0; for (let t = 0; t < T; t++) { let m = 0, v = -1; for (let k = t * C, e = k + C, j = 0; k < e; k++, j++) if (p[k] > v) { v = p[k]; m = j; } if (m && m !== last) { s += dict[m] ?? ""; sc += v; n++; } last = m; }
    return { ...b, text: s.trim(), score: n ? sc / n : 0 };
  }
  const turn = (src, q) => { const c = q % 2 ? canvas(src.height, src.width) : canvas(src.width, src.height), g = c.getContext("2d"); g.translate(c.width / 2, c.height / 2); g.rotate(q * Math.PI / 2); g.drawImage(src, -src.width / 2, -src.height / 2); return c; };
  async function scan(src, boxes, onStep, signal) { const out = []; for (let i = 0; i < boxes.length; i++) { if (signal?.aborted) throw { code: "cancelled" }; const r = await read(src, boxes[i]); if (r.text) out.push(r); onStep?.((i + 1) / boxes.length); } return out; }
  const mean = l => l.length ? l.reduce((a, b) => a + b.score, 0) / l.length : 0;
  /** 画像 → 行の配列。1行は左から右へ並んだ {text,score,...}。横向きや逆さの写真は回して読む */
  async function lines(src, onStep, signal) {
    let all = await detect(src); if (signal?.aborted) throw { code: "cancelled" };
    if (all.filter(b => b.h > b.w * 1.5).length > all.length / 2) { src = turn(src, 1); all = await detect(src); }
    let boxes = all.filter(b => b.w > b.h * .6);
    const big = [...boxes].sort((a, b) => b.w - a.w).slice(0, 6); // 長い行だけ先に読み、逆さでないか確かめる
    if (big.length && mean(await scan(src, big, null, signal)) < .75) { const s2 = turn(src, 2), b2 = big.map(b => ({ ...b, cx: src.width - b.cx, cy: src.height - b.cy })); if (mean(await scan(s2, b2, null, signal)) > mean(await scan(src, big, null, signal))) { src = s2; boxes = boxes.map(b => ({ ...b, cx: src.width - b.cx, cy: src.height - b.cy })); } }
    const wide = boxes.filter(b => b.w > b.h * 3).map(b => b.t).sort((a, b) => a - b), t = wide.length ? wide[wide.length >> 1] : 0;
    const out = (await scan(src, boxes, onStep, signal)).filter(r => r.score > .5).map(r => ({ ...r, u: r.cx * Math.cos(t) + r.cy * Math.sin(t), v: r.cy * Math.cos(t) - r.cx * Math.sin(t) }));
    out.sort((a, b) => a.v - b.v); const rows = [];
    for (const b of out) { const r = rows.slice().reverse().find(r => { const near = r.reduce((m, q) => Math.abs(q.u - b.u) < Math.abs(m.u - b.u) ? q : m); return Math.abs(near.v - b.v) < .5 * Math.min(near.h, b.h) && r.every(q => Math.abs(q.u - b.u) > (q.w + b.w) * .35); }); r ? r.push(b) : rows.push([b]); }
    return rows.map(r => r.sort((a, b) => a.u - b.u));
  }
  return { load, lines };
})();
