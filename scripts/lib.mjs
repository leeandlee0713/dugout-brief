// Shared helpers for the DUGOUT BRIEF updater.
import fs from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
export const D = p => path.join(ROOT, "data", p);
export const S = p => path.join(ROOT, "scripts", p);
export const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36";
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

export const NOW = Date.now();
const kst = new Date(NOW + 9 * 3600e3);
export const Y = kst.getUTCFullYear(), M = kst.getUTCMonth() + 1, DD = kst.getUTCDate(), HH = kst.getUTCHours();
// Season in progress or most recently finished (new season counted from 20 Mar)
export const SEASON = M < 3 || (M === 3 && DD < 20) ? Y - 1 : Y;
export const IN_SEASON = M >= 3 && M <= 11 && SEASON === Y;
export const pad = n => String(n).padStart(2, "0");
export const TODAY = `${Y}-${pad(M)}-${pad(DD)}`;
export const kstISO = `${TODAY}T${pad(HH)}:${pad(kst.getUTCMinutes())}+09:00`;
export const DAY = 864e5;

export async function getText(url, opt = {}, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...opt, headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9,ja;q=0.8,en;q=0.7", ...(opt.headers || {}) } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      return { text: buf.toString("utf8"), res: r };
    } catch (e) {
      if (i === tries - 1) throw new Error(url + " → " + e.message);
      await sleep(1500 * (i + 1));
    }
  }
}
export const getJSON = async url => JSON.parse((await getText(url)).text);

export const decodeEnt = s => String(s ?? "")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;|&#039;/g, "'").replace(/&nbsp;/g, " ")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
export const attr = (tag, n) => { const m = tag.match(new RegExp("\\b" + n + "\\s*=\\s*\"([^\"]*)\"", "i")); return m ? decodeEnt(m[1]) : null; };
export const strip = s => decodeEnt(String(s).replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "")).replace(/[\s\u3000]+/g, " ").trim();
export const num = v => { const x = parseFloat(String(v ?? "").replace(/[,()]/g, "")); return Number.isFinite(x) ? x : 0; };

// Generic <table> parser: returns {head, rows:[{header:cellText, _cells:[], _html}]}
export function tables(html) {
  const out = [];
  for (const t of html.matchAll(/<table\b[\s\S]*?<\/table>/gi)) {
    const tb = t[0];
    const trs = [...tb.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(x => x[1]);
    if (!trs.length) continue;
    let head = [...(tb.match(/<thead[\s\S]*?<\/thead>/i)?.[0] || "").matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(x => strip(x[1]));
    let bodyRows = trs;
    if (!head.length) {
      const first = trs.find(r => /<th\b/i.test(r));
      if (first) { head = [...first.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(x => strip(x[1])); bodyRows = trs.slice(trs.indexOf(first) + 1); }
    } else {
      const body = tb.match(/<tbody[\s\S]*?<\/tbody>/i)?.[0];
      bodyRows = body ? [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(x => x[1]) : trs.filter(r => !/<th\b/i.test(r));
    }
    const rows = bodyRows.map(r => {
      const cells = [...r.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(x => x[1]);
      const o = { _cells: cells.map(strip), _html: r };
      head.forEach((h, i) => { o[h] = strip(cells[i] ?? ""); });
      return o;
    }).filter(o => o._cells.length);
    out.push({ head, rows, html: tb, start: t.index });
  }
  return out;
}

export function readJSON(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fallback; }
}
export function writeIfChanged(file, content) {
  const old = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  if (old === content) return false;
  fs.writeFileSync(file, content);
  return true;
}
export function ipToDec(s) { // "162 1/3" | "162" | "1/3" | "15.1"(thirds) handled by caller
  const t = String(s).trim();
  let m = t.match(/^(\d+)\s+(\d)\/3$/); if (m) return +m[1] + +m[2] / 3;
  m = t.match(/^(\d)\/3$/); if (m) return +m[1] / 3;
  return num(t);
}
export const thirds = s => { const m = String(s).trim().match(/^(\d+)(?:\.([012]))?$/); return m ? +m[1] + (+m[2] || 0) / 3 : num(s); };
export const ipText = x => { const o = Math.round(x * 3); const w = Math.floor(o / 3), f = o % 3; return f ? `${w} ${f}/3` : String(w); };
export const f3 = x => { const s = Number(x).toFixed(3); return s.startsWith("0.") ? s.slice(1) : s; };

// Japanese kana → Hangul (국립국어원 일본어 표기법, 어두/어중 구분)
const KANA = {
  あ:"아",い:"이",う:"우",え:"에",お:"오",
  か:["가","카"],き:["기","키"],く:["구","쿠"],け:["게","케"],こ:["고","코"],
  さ:"사",し:"시",す:"스",せ:"세",そ:"소",
  た:["다","타"],ち:["지","치"],つ:"쓰",て:["데","테"],と:["도","토"],
  な:"나",に:"니",ぬ:"누",ね:"네",の:"노",
  は:"하",ひ:"히",ふ:"후",へ:"헤",ほ:"호",
  ま:"마",み:"미",む:"무",め:"메",も:"모",
  や:"야",ゆ:"유",よ:"요",
  ら:"라",り:"리",る:"루",れ:"레",ろ:"로",
  わ:"와",を:"오",
  が:"가",ぎ:"기",ぐ:"구",げ:"게",ご:"고",
  ざ:"자",じ:"지",ず:"즈",ぜ:"제",ぞ:"조",
  だ:"다",ぢ:"지",づ:"즈",で:"데",ど:"도",
  ば:"바",び:"비",ぶ:"부",べ:"베",ぼ:"보",
  ぱ:"파",ぴ:"피",ぷ:"푸",ぺ:"페",ぽ:"포",
  ゔ:"부",
};
const YOON = {
  きゃ:["갸","캬"],きゅ:["규","큐"],きょ:["교","쿄"],
  しゃ:"샤",しゅ:"슈",しょ:"쇼",しぇ:"셰",
  ちゃ:["자","차"],ちゅ:["주","추"],ちょ:["조","초"],ちぇ:["제","체"],
  にゃ:"냐",にゅ:"뉴",にょ:"뇨",ひゃ:"햐",ひゅ:"휴",ひょ:"효",
  みゃ:"먀",みゅ:"뮤",みょ:"묘",りゃ:"랴",りゅ:"류",りょ:"료",
  ぎゃ:"갸",ぎゅ:"규",ぎょ:"교",じゃ:"자",じゅ:"주",じょ:"조",じぇ:"제",
  びゃ:"뱌",びゅ:"뷰",びょ:"뵤",ぴゃ:"퍄",ぴゅ:"퓨",ぴょ:"표",
  ふぁ:"파",ふぃ:"피",ふぇ:"페",ふぉ:"포",てぃ:"티",でぃ:"디",うぃ:"위",うぇ:"웨",うぉ:"워",
};
const kataToHira = s => s.replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
const addJong = (syl, jong) => { // jong: 4=ㄴ, 19=ㅅ
  const c = syl.charCodeAt(0) - 0xac00;
  if (c < 0 || c > 11171 || c % 28) return syl + (jong === 4 ? "ㄴ" : "ㅅ");
  return String.fromCharCode(0xac00 + c + jong);
};
function kanaWord(w) {
  w = kataToHira(w);
  const out = [];
  let i = 0, lastVowel = "";
  const vowelOf = h => { const c = h.charCodeAt(0) - 0xac00; if (c < 0) return ""; return "aaeeeeeeoooooouuuuuii"[Math.floor((c % 588) / 28)] || ""; };
  while (i < w.length) {
    const two = w.slice(i, i + 2), ch = w[i];
    const initial = out.length === 0;
    if (ch === "ん") { if (out.length) out[out.length - 1] = addJong(out[out.length - 1], 4); else out.push("ㄴ"); i++; continue; }
    if (ch === "っ") { if (out.length) out[out.length - 1] = addJong(out[out.length - 1], 19); i++; continue; }
    if (ch === "ー") { i++; continue; }
    // long vowels: おう/おお/うう/ゆう…
    if (out.length && !/[あいうえお]/.test(w[i + 1] || "") && (ch === "う" && /^[ou]$/.test(lastVowel) || ch === "お" && lastVowel === "o")) { i++; continue; }
    let v = YOON[two] ?? null, step = 2;
    if (v === null) { v = KANA[ch] ?? (/[ぁぃぅぇぉゃゅょ]/.test(ch) ? KANA[String.fromCharCode(ch.charCodeAt(0) + 1)] : ch); step = 1; }
    const syl = Array.isArray(v) ? v[initial ? 0 : 1] : v;
    out.push(syl);
    const code = syl.charCodeAt(0) - 0xac00;
    lastVowel = code >= 0 ? ["a","ae","ya","yae","eo","e","yeo","ye","o","wa","wae","oe","yo","u","wo","we","wi","yu","eu","ui","i"][Math.floor(code / 28) % 21] : "";
    lastVowel = /o$/.test(lastVowel) ? "o" : /u$/.test(lastVowel) ? "u" : lastVowel;
    i += step;
  }
  return out.join("");
}
export function kanaToHangul(reading) {
  return String(reading || "").split(/[・\s　,，]+/).filter(Boolean).map(kanaWord).join(" ");
}
