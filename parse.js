/* 読み取った文字の行から、品目・合計・日付・店名を取り出す */
const PARSE = (() => {
  const HAN = { 值: "値", 额: "額", 对: "対", 个: "個", 单: "単", 费: "費", 责: "責", 证: "証", 总: "総", 计: "計", 预: "預", 现: "現", 购: "購", 买: "買", 领: "領", 收: "収", 稅: "税", 點: "点", 册: "冊", 纸: "紙", 电: "電", 话: "話", 书: "書", 气: "気" }; // 似た中国の字を日本の字に直す
  const mark = s => s.replace(/結東/g, "結束").replace(/([かきくけこさしすせそたちつてとはひふへほカキクケコサシスセソタチツテトハヒフヘホウ])\s?[゛"“”〝ﾞ\u3099]/g, (_, c) => (c + "\u3099").normalize("NFC")).replace(/([はひふへほハヒフヘホ])\s?[゜°ﾟ˚º\u309a]/g, (_, c) => (c + "\u309a").normalize("NFC")).replace(/([ガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポヴ])[\u3099\u309a゛゜]/g, "$1").replace(/([ぁ-ん])[リ!][リ!](?=[^ァ-ヴー]|$)/g, "$1!!").replace(/([ァ-ヴー])\s?['‘’`´](?=[ァ-ヴー]|$)/g, "$1");
  const nfkc = s => mark(String(s).normalize("NFKC").replace(/ ([\u3099\u309a])/g, "$1").normalize("NFC")).replace(/[\u4e00-\u9fff]/g, c => HAN[c] || c).replace(/[，､]/g, ",").replace(/[ー―−–—](?=[\d¥])/g, "-").replace(/[￥\\]/g, "¥").replace(/\s+/g, " ").trim();
  // 行の右はしの金額。例: ¥1,280 / 298※ / -50 / 1.280外
  const AMT = /(?:^|[\s¥*※軽(]|(?<=[^\d,.\-¥]))(-?)\s*¥?\s*(-?)\s*(\d{1,3}(?:\s?[,.]\s?\d{3})+|\d{1,7})\s*-?\s*(?:円|YEN)?\s*(?:税込|税抜|[)\s*※★☆◎軽内外非込除抜課税TKXABE])*$/;
  const amount = s => { const m = AMT.exec(s); if (!m) return null; const v = +m[3].replace(/[\s,.]/g, ""); return { v: m[1] || m[2] || /[▲△]/.test(m[0] + s.slice(Math.max(0, m.index - 2), m.index + 1)) ? -v : v, name: s.slice(0, m.index + (/^[^\d\-¥\s]/.test(m[0]) && !/^[*※軽(]/.test(m[0]) ? 1 : 0)).replace(/[¥▲△\s\-]+$/, ""), yen: /[¥円]/.test(m[0]) }; };
  const TOTAL = /^(?!.*(小計|対象|点数|消費税|税額|うち|内税|ポイント|割引|値引)).*(合\s*計|総\s*計|お?買上(げ)?\s*(金額|計)|ご?請求(金)?額|領収(金)?額|お支払(い)?(金額|合計)|税込計)/;
  const SUB = /小\s*計|商品計|税抜(き)?(計|合計)/, TAX = /外税|内税|消費税|税額|^\(?税|税等/;
  const PAY = /お?預(か)?り|お?釣|おつり|現金|現計|クレジット|カード|電子マネー|PayPay|楽天ペイ|d払|WAON|nanaco|iD|QUIC|Suica|ポイント|支払|残高|対象|点数|買上点|承認|会員|累計|有効期限/i;
  const HEAD = /TEL|電話|FAX|〒|登録番号|T\d{10,}|レジ(?!袋)|責|担当|取引|伝票|領収[証書]|レシート|No[.:]?\s*\d|営業時間|店長|http|www|いらっしゃい|ありがとう|ございます|お買(い)?上げ(ありがとう|明細)|またの|返品|印紙|\d{2}:\d{2}|[都道府県市区町村].*\d+-\d+|^\d+-\d+/i;
  const U = "点|個|コ|ヶ|ケ|冊|本|袋|枚|箱|組|通|パック";
  const X = new RegExp(`(@|単価?)?\\s*¥?\\s*(\\d[\\d,]*)\\s*(${U})?\\s*[xX×✕*]\\s*(@|単価?)?\\s*¥?\\s*(\\d[\\d,]*)\\s*(${U})?`), AT = new RegExp(`@\\s*¥?(\\d[\\d,]*)\\s+(\\d+)\\s*(?:${U})`);
  function qty(s) { // 「2コ×単149」「(2個×214)」「1,480×2点」「@110×3」
    const n = v => +v.replace(/,/g, ""); let m = X.exec(s);
    if (m) { const a = n(m[2]), b = n(m[5]); if (!a || !b) return null; const first = m[1] ? false : m[4] || m[3] ? true : m[6] ? false : a <= b; return { ...(first ? { n: a, p: b } : { n: b, p: a }), at: m.index }; }
    m = new RegExp(`^\\(?(\\d+)\\s*(?:${U})\\s*[@¥]?\\s*(\\d[\\d,]*)\\)?$`).exec(s); if (m) return { n: n(m[1]), p: n(m[2]), at: 0 };
    m = AT.exec(s); return m ? { p: n(m[1]), n: n(m[2]), at: m.index } : null; }
  const real = s => /[ぁ-んァ-ヶ一-龠]/.test(s) || /[A-Za-z]{3,}/.test(s);
  const clean = s => s.replace(/^[\s*※★☆◎■●・#]+/, "").replace(/^(?:\d{4,}|[内外非軽](?=\s)|\(軽\)|軽(?=[ァ-ヶ]))\s*/, "").replace(/[\s*※★☆◎¥@.…·:]+$/, "").replace(/\s*(?:内|外|非|軽|\(軽\))$/, "").trim();
  function date(s) {
    const y = new Date().getFullYear(), ok = (Y, M, D) => { Y = +Y; M = +M; D = +D; if (Y < 100) Y += 2000; return Y >= 2019 && Y <= y + 1 && M > 0 && M < 13 && D > 0 && D < 32 ? `${Y}-${String(M).padStart(2, "0")}-${String(D).padStart(2, "0")}` : ""; };
    let m = /(20\d\d)\s*[年\/\-.]\s*(\d{1,2})\s*[月\/\-.]\s*(\d{1,2})/.exec(s); if (m) return ok(m[1], m[2], m[3]);
    m = /(?:令和|R)\s*(\d{1,2})\s*[年\/\-.]\s*(\d{1,2})\s*[月\/\-.]\s*(\d{1,2})/.exec(s); if (m) return ok(2018 + +m[1], m[2], m[3]);
    m = /(?:^|\D)'?(\d\d)\s*[年\/]\s*(\d{1,2})\s*[月\/]\s*(\d{1,2})(?!\d)/.exec(s); if (m) return +m[1] < 19 ? ok(2018 + +m[1], m[2], m[3]) : ok(m[1], m[2], m[3]);
    return ""; }
  const CHAINS = ["DCM", "ホームセンタームサシ", "ムサシ", "コメリ", "カインズ", "コーナン", "ニトリ", "ダイソー", "セリア", "キャンドゥ", "無印良品", "大阪屋ショップ", "アルビス", "バロー", "イオン", "マックスバリュ", "アルプラザ", "フードコース", "業務スーパー", "コストコ", "西友", "イトーヨーカドー", "クスリのアオキ", "ウエルシア", "ウェルシア", "スギ薬局", "ゲンキー", "コスモス", "マツモトキヨシ", "シメノドラッグ", "Vドラッグ", "セブン-イレブン", "ファミリーマート", "ローソン", "紀伊國屋書店", "喜久屋書店", "文苑堂書店", "明文堂書店", "TSUTAYA", "丸善", "ジュンク堂書店", "三省堂書店", "未来屋書店", "ヤマダデンキ", "ケーズデンキ", "ジョーシン", "エディオン", "ビックカメラ", "ヨドバシカメラ", "郵便局"];
  const key = s => nfkc(s).replace(/[\s\-・國]/g, c => c === "國" ? "国" : "").toUpperCase();
  const near = (a, b) => { if (a === b || Math.abs(a.length - b.length) > 1) return a === b; let i = 0; while (i < a.length && a[i] === b[i]) i++; const x = a.length > b.length ? 1 : 0, y = b.length > a.length ? 1 : 0; return a.slice(i + (x || !y)) === b.slice(i + (y || !x)); }; // 1字だけのちがい
  function store(rows, end) {
    const all = key(rows.map(r => r.text).join("\n")), top = rows.slice(0, Math.max(3, Math.min(end, 9)));
    const hit = CHAINS.find(c => key(top.map(r => r.text).join("")).includes(key(c))) || CHAINS.find(c => c.length > 3 && all.includes(key(c))) || CHAINS.find(c => c.length > 3 && top.some(r => near(key(r.text), key(c)))); if (hit) return hit;
    const c = top.filter(r => real(r.text) && !HEAD.test(r.text) && !date(r.text) && !PAY.test(r.text) && !/[¥\\]\s?\d[\d,]*\D{0,3}$/.test(r.text) && !/\d{10}/.test(r.text)).map((r, i) => ({ t: r.text, s: r.h * (/(店|堂|屋|書店|商店|社|会社|センター|ストア|マート)/.test(r.text) ? 1.6 : 1) - i * .5 })).sort((a, b) => b.s - a.s)[0];
    return c ? clean(c.t).replace(/\s*[^\s]{1,8}(支?店|営業所)$/, m => /(書店|商店|売店)$/.test(m) ? m : "").slice(0, 30) || clean(c.t).slice(0, 30) : ""; }

  /** rows: OCR.lines() の結果（写真1枚分） */
  function receipt(raw) {
    const rows = raw.map(r => ({ text: nfkc(r.map(b => b.text).join(" ")), h: Math.max(...r.map(b => b.h)), score: Math.min(...r.map(b => b.score)) })).filter(r => r.text);
    let d = ""; for (const r of rows) { d = date(r.text); if (d) break; }
    let total = null, tax = 0, sub = null, end = rows.findIndex(r => SUB.test(r.text) || TOTAL.test(r.text)); if (end < 0) end = rows.length;
    rows.forEach((r, i) => { let a = amount(r.text); if (!a && i + 1 < rows.length && /^[\s¥\d,.\-円]+$/.test(rows[i + 1].text)) a = amount(rows[i + 1].text);
      if (!a) return; if (SUB.test(r.text)) sub ??= a.v; else if (TOTAL.test(r.text)) total ??= a.v; else if (/外税|消費税|税額|税等/.test(r.text) && !/対象(?!.*税)/.test(r.text) && a.v < (total ?? 1e9)) tax += /内/.test(r.text) ? 0 : a.v; });
    if (total === null) { const c = rows.find(r => /現\s*計/.test(r.text)); total = c ? amount(c.text)?.v ?? null : null; }
    const st = store(rows, end), items = [], low = []; let name = "", held = null, first = true;
    for (const r of rows.slice(0, end)) { const s = r.text; if (date(s) || HEAD.test(s) && !/値引|割引/.test(s)) { name = ""; continue; }
      const q = qty(s);
      if (q && q.n < 1000) { const t = q.n * q.p, nm = clean(s.slice(0, q.at).replace(/[\s(]+$/, "")), last = items.at(-1);
        if (real(nm) || name) items.push({ name: real(nm) ? nm : name, qty: q.n, unit_price: q.p, amount: t });
        else if (last && last.qty === 1 && (last.amount === t || last.amount === q.p)) Object.assign(last, { qty: q.n, unit_price: q.p }, last.amount === t ? {} : { amount: t });
        name = ""; continue; }
      const a = amount(s);
      if (/値引|割引|クーポン|OFF|%引/i.test(s) && a) { if (a.v) items.push({ name: "値引", qty: 1, unit_price: null, amount: -Math.abs(a.v) }); name = ""; continue; }
      if (PAY.test(s) || TAX.test(s) || /様$/.test(a ? a.name : s)) { name = ""; continue; }
      if (/^\d{8,}$/.test(s.replace(/\s/g, ""))) continue;
      const code = /^[^\d]{0,2}(?:97[89]|4[59]|19)\d{10,11}(?=\D|$)/.exec(s); // 本や商品の番号の行。値段が右にあれば次の品名に使う
      if (code) { const rest = s.slice(code[0].length).replace(/\bC\s?\d{4}\b/i, ""), a = amount(rest.replace(/\bY\s?\d+(?:\s?[EP])?/i, "")); held = a?.v >= 10 ? a.v : null; name = ""; if (!held && real(rest) && !/^\s*[YC\d\s]+$/i.test(rest)) name = clean(rest); continue; }
      if (a && (a.yen || a.v >= 10 || /袋/.test(s)) && (real(a.name) || name)) { const n = clean(real(a.name) ? a.name : name); if (n && a.v < 1e7) { items.push({ name: n, qty: 1, unit_price: a.v, amount: a.v }); if (r.score < .8) low.push(n); } name = ""; }
      else if (real(s)) { name = clean(s); if (held) { items.push({ name, qty: 1, unit_price: held, amount: held }); if (r.score < .8) low.push(name); name = ""; } }
      if (a) held = null; }
    const sum = items.reduce((x, i) => x + i.amount, 0);
    if (total === null && sub !== null) total = sub + (sub === sum ? tax : 0);
    const add = total !== null && sum !== total && total - sum > 0 && total - sum <= sum * .1 + 5 && (total - sum === tax || (sub === sum && tax === 0)) ? total - sum : 0;
    if (total === null && !items.length) { const c = rows.find(r => /^[*※金\s]*¥?\s*\d[\d,]*\s*[-円也※*\s]*$/.test(r.text) && /[¥円\-]/.test(r.text)); if (c) total = +c.text.replace(/\D/g, ""); }
    const tada = rows.map(r => /但し?\s*(.+?)(?:として|$)/.exec(r.text)?.[1]).find(Boolean); // 手書きの領収書「但し ○○代として」
    if (!items.length && total !== null && tada) items.push({ name: clean(tada).slice(0, 30), qty: 1, unit_price: total, amount: total });
    if (!items.length && total !== null) items.push({ name: "", qty: 1, unit_price: null, amount: total });
    const fix = s => typeof KANA === "object" ? KANA.fix(s) : s; // 片仮名の濁点の読み間違いを直す
    const shop = CHAINS.includes(st) ? st : fix(st);
    return { date: d, store: shop, items: items.map(i => ({ ...i, name: fix(i.name), unit: "個", store: shop })), tax: add, total, low: low.map(fix), seen: rows.length }; }

  const RULES = [[/切手|はがき|葉書|郵便|郵送|送料|宅急便|宅配|レターパック/, "通信費"], [/絆創膏|ばんそうこう|バンドエイド|包帯|ガーゼ|消毒|マスク|体温計|湿布/, "保健衛生費"], [/弁当|おにぎり|お茶|緑茶|麦茶|ウーロン|コーヒー|ジュース|菓子|クッキー|チョコ|せんべい|煎餅|ケーキ|飴/, "行事会合費"], [/印紙/, "公租公課"], [/ガソリン|駐車|高速|乗車券/, "旅費交通費"]];
  function kamoku(items) { const s = {}; for (const i of items) { const k = RULES.find(([r]) => r.test(i.name))?.[1] || "消耗品費"; s[k] = (s[k] || 0) + Math.max(i.amount || 0, 1); } return Object.entries(s).sort((a, b) => b[1] - a[1])[0]?.[0] || "消耗品費"; }
  /** 写真ごとの結果をまとめて、画面に渡す形にする */
  function merge(list) {
    const items = list.flatMap(r => r.items), unclear = list.flatMap(r => r.low).slice(0, 4).map(n => `「${n}」`), t = list.filter(r => r.total !== null);
    if (list.length > 1) unclear.push("写真が複数あります。同じ品目が二重になっていないか見てください");
    if (items.length && items.every(i => !i.name)) unclear.push("品名が読めませんでした。手で入れてください"); if (!t.length) unclear.push("合計が読めませんでした");
    return { is_receipt: items.length > 0 || t.length > 0, date: list.map(r => r.date).sort().at(-1) || "", store: [...new Set(list.map(r => r.store).filter(Boolean))].join("　"), items, tax_added: list.reduce((a, r) => a + r.tax, 0), total: t.length ? t.reduce((a, r) => a + r.total, 0) : null, kamoku: kamoku(items), reason: "", unclear }; }
  return { receipt, merge };
})();
