#!/usr/bin/env node
// 문구 규칙 검사 — 이 브랜치가 새로 넣은 줄에 쓰지 않기로 한 말이 있으면 실패한다.
// 목록은 AGENTS.md(또는 CLAUDE.md) 「문구」 절의 표와 같다. 고칠 때는 두 곳과 다른 whale-erp 저장소를 함께 고친다.
//
//   node .github/scripts/wording-check.mjs            # origin/main 과 비교
//   node .github/scripts/wording-check.mjs origin/dev # 다른 기준 브랜치와 비교
//
// 검사하지 않는 것: 코드 주석, 테스트 파일, 규칙 문서(AGENTS.md · CLAUDE.md · GEMINI.md), docs/raw 원자료, 잠금 파일.
// 옛 문구를 인용해야 하는 줄은 줄 끝에 `wording-check-ignore` 를 붙이면 그 줄만 넘어간다(리뷰에서 이유를 확인한다).
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { extname, basename } from "node:path";

/**
 * [찾을 말, 대신 쓸 말] — AGENTS.md 「문구」 표와 같은 순서.
 * 다른 뜻과 글자가 같은 말(둔 · 둬 · 찍은 · 섭니다 밖의 서다 · 가요)은 검사하지 않고 리뷰에서 확인한다(AGENTS.md 에 적음).
 */
export const RULES = [
  [/고르(?:다|세요|십시오|시|면|는|기|고|며|게 하)|고를(?:지| )|고르지|골랐|고릅니다|고른|골라/g, "선택하다 · 선택하세요 · 선택한 · 선택하면"],
  [/두다(?![가-힣])|둡니다|두세요|둘게요|두었습니다|둔다|둬야|둬서/g, "유지됩니다 · 설정합니다 · 표시합니다 · 넣습니다(뜻에 맞게)"],
  [/남다(?!른)|남으며|남습니다|남아요|남는다|남아(?=[\s.,!?]|$)/g, "저장됩니다 · 기록됩니다"],
  [/빠집니다|빠져요|빠진|빠뜨린/g, "제외됩니다 · 누락된"],
  [/지웁니다/g, "삭제됩니다 · 해제됩니다"],
  [/적어요|적습니다|적으세요/g, "입력합니다"],
  [/담는|담습니다|담아/g, "포함하는 · 포함합니다"],
  [/고쳐요/g, "수정합니다"],
  [/짜기/g, "등록"],
  [/섭니다/g, "표시됩니다 · 배치됩니다(뜻에 맞게)"],
  [/하나도 없/g, "없"],
  [/바뀌지 않습니다/g, "변경되지 않습니다"],
];

const IGNORE_MARK = "wording-check-ignore";

const SKIP_PATH = [
  /(^|\/)(AGENTS|CLAUDE|GEMINI)\.md$/,
  /(^|\/)docs\/raw\//,
  /(^|\/)\.claude\//, // 에이전트 지침 · 스킬 — AGENTS.md 와 같은 성격
  /(^|\/)docs\/demo\/(?!src\/).*\.(html|js)$/, // build.mjs 가 만든 데모 — 원본 docs/demo/src 만 본다
  /(^|\/)\.github\/scripts\/wording-check(\.test)?\.mjs$/,
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|pubspec\.lock)$/,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /_test\.dart$/,
  /(^|\/)(test|tests|__tests__)\//,
];

const TEXT_EXT = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".dart", ".kt", ".swift", ".java", ".prisma",
  ".css", ".scss", ".sql", ".py", ".sh", ".yml", ".yaml",
  ".md", ".mdx", ".html", ".txt", ".json", ".arb", ".xml", ".strings", ".plist",
]);

/** 주석 문법 — 없는 확장자는 주석이 없는 문서로 보고 모든 글을 검사한다 */
const SLASH = { line: ["//"], block: [["/*", "*/"]] };
const HASH = { line: ["#"], block: [] };
const COMMENTS = {
  ".ts": SLASH, ".tsx": SLASH, ".mts": SLASH, ".cts": SLASH, ".js": SLASH, ".jsx": SLASH, ".mjs": SLASH, ".cjs": SLASH,
  ".dart": SLASH, ".kt": SLASH, ".swift": SLASH, ".java": SLASH, ".prisma": SLASH,
  ".css": { line: [], block: [["/*", "*/"]] }, ".scss": SLASH,
  ".sql": { line: ["--"], block: [["/*", "*/"]] },
  ".py": HASH, ".sh": HASH, ".yml": HASH, ".yaml": HASH,
  ".html": { line: [], block: [["<!--", "-->"]] },
  ".xml": { line: [], block: [["<!--", "-->"]] },
  ".plist": { line: [], block: [["<!--", "-->"]] },
};

/**
 * 파일 전체에서 주석을 공백으로 바꾼 줄 배열을 돌려준다. 문자열(' " ` 와 Dart · Python 의 세 겹 따옴표) 안의 주석 기호는 주석이 아니다.
 * 템플릿 문자열 안 ${ … } 은 다시 코드로 읽고, 그 안에 겹친 템플릿 문자열도 따라간다(데모 원본에 흔하다).
 * 정규식 리터럴처럼 드문 경우는 다루지 않는다.
 */
export function stripComments(text, ext) {
  if (ext === ".html") {
    // <script> 안은 JS 주석 문법, <style> 안은 CSS 주석 문법, 그 밖은 <!-- --> 만 주석이다
    const EMBED = /(<(script|style)\b[^>]*>)([\s\S]*?)<\/\2>/gi;
    const outside = stripComments(text.replace(EMBED, (m, open, tag, body) => open + body.replace(/[^\n]/g, " ") + `</${tag}>`), ".xml");
    const inside = text.split("\n").map(() => "");
    for (const m of text.matchAll(EMBED)) {
      const at = m.index + m[1].length;
      const start = text.slice(0, at).split("\n").length - 1;
      const firstCol = at - (text.lastIndexOf("\n", at - 1) + 1);
      stripComments(m[3], m[2].toLowerCase() === "style" ? ".css" : ".js").forEach((row, k) => { inside[start + k] = (k === 0 ? " ".repeat(firstCol) : "") + row; });
    }
    return outside.map((row, i) => (inside[i] ? row + " " + inside[i] : row));
  }
  const syntax = COMMENTS[ext] ?? (ext === "dockerfile" ? HASH : undefined);
  if (!syntax) return text.split("\n");
  const hashIsComment = syntax.line.includes("#");
  const interpolates = ext !== ".css" && !hashIsComment && ext !== ".sql" && ext !== ".xml" && ext !== ".plist";
  let out = "";
  let i = 0;
  // 맨 위가 지금 읽는 자리 — { code, depth } 또는 { quote }
  const stack = [{ code: true, depth: 0 }];
  while (i < text.length) {
    const top = stack[stack.length - 1];
    if (!top.code) {
      const quote = top.quote;
      if (text[i] === "\\" && quote.length === 1) { out += text.slice(i, i + 2); i += 2; continue; }
      if (text.startsWith(quote, i)) { out += quote; i += quote.length; stack.pop(); continue; }
      // 템플릿 문자열에 넣은 <script> 의 주석 — 줄 처음(공백 뒤)의 // · /* 는 그 스크립트의 주석이다
      if (quote === "`" && interpolates && /^[ \t]*$/.test(text.slice(text.lastIndexOf("\n", i - 1) + 1, i))) {
        if (text.startsWith("//", i)) { const e = text.indexOf("\n", i); const stop = e === -1 ? text.length : e; out += " ".repeat(stop - i); i = stop; continue; }
        if (text.startsWith("/*", i)) { const e = text.indexOf("*/", i + 2); const stop = e === -1 ? text.length : e + 2; out += text.slice(i, stop).replace(/[^\n]/g, " "); i = stop; continue; }
      }
      // `…${ 는 JS · TS, "…${ 는 Dart 의 끼워 넣기 — 다시 코드로 읽는다
      if (interpolates && text.startsWith("${", i) && (quote === "`" || ext === ".dart")) {
        out += "${"; i += 2; stack.push({ code: true, depth: 0, inString: true }); continue;
      }
      if (text[i] === "\n" && quote.length === 1 && quote !== "`") stack.pop(); // 닫히지 않은 한 줄 문자열
      out += text[i++];
      continue;
    }
    if (top.inString && text[i] === "}" && top.depth === 0) { out += "}"; i += 1; stack.pop(); continue; }
    if (text[i] === "{") top.depth += 1;
    else if (text[i] === "}" && top.depth > 0) top.depth -= 1;
    const block = syntax.block.find(([open]) => text.startsWith(open, i));
    if (block) {
      const end = text.indexOf(block[1], i + block[0].length);
      const stop = end === -1 ? text.length : end + block[1].length;
      out += text.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
      continue;
    }
    const line = syntax.line.find((mark) => text.startsWith(mark, i));
    // `#` 은 줄 처음이나 공백 뒤에서만 주석이다(YAML 값 · URL 의 # 은 그대로)
    if (line && !(line === "#" && i > 0 && !/\s/.test(text[i - 1]))) {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? text.length : end;
      out += " ".repeat(stop - i);
      i = stop;
      continue;
    }
    const triple = ['"""', "'''"].find((q) => text.startsWith(q, i));
    if (triple && (ext === ".dart" || ext === ".py")) { stack.push({ quote: triple }); out += triple; i += 3; continue; }
    const ch = text[i];
    if (ch === '"' || ch === "`" || (ch === "'" && (!hashIsComment || ext === ".py"))) stack.push({ quote: ch });
    out += ch;
    i += 1;
  }
  return out.split("\n");
}

/** 개발자만 보는 로그 줄 — 화면에 나오지 않는다. print · log 는 줄 처음일 때만(Math.log 등은 아니다) */
const DEV_LOG = /\bconsole\.(?:log|warn|error|info|debug)\(|^\s*(?:debugPrint|print|log)\(/;

/** 여러 줄로 나눈 console.*( … ) 호출의 줄 번호(0부터) — 괄호 짝으로 끝을 찾는다. rows 는 주석을 지운 줄 */
export function devLogRows(rows) {
  const text = rows.join("\n");
  const out = new Set();
  for (const m of text.matchAll(/\bconsole\.(?:log|warn|error|info|debug)\(/g)) {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    for (; i < text.length; i += 1) {
      if (text[i] === "(") depth += 1;
      else if (text[i] === ")" && --depth === 0) break;
    }
    const first = text.slice(0, m.index).split("\n").length - 1;
    const last = text.slice(0, i).split("\n").length - 1;
    for (let n = first; n <= last; n += 1) out.add(n);
  }
  return out;
}

/** 한 줄에서 찾은 말(되풀이 포함) — 고친 줄에 원래 있던 말과 견줄 때 쓴다 */
export function wordsIn(line) {
  return RULES.flatMap(([re]) => line.match(re) || []);
}

/** 한 줄에서 찾은 [말, 대신 쓸 말] 목록. raw 는 주석을 지우기 전 줄(무시 표시는 주석에 붙여도 된다) */
export function findBanned(line, raw = line) {
  if (raw.includes(IGNORE_MARK) || DEV_LOG.test(line)) return [];
  const hits = [];
  for (const [re, use] of RULES) {
    const found = [...new Set(line.match(re) || [])];
    if (found.length) hits.push([found.join(" · "), use]);
  }
  return hits;
}

export function shouldCheck(path) {
  if (SKIP_PATH.some((re) => re.test(path))) return false;
  const ext = extname(path).toLowerCase();
  return TEXT_EXT.has(ext) || basename(path) === "Dockerfile";
}

/** git 이 따옴표로 감싼 경로(C 문자열 이스케이프, 8진수는 UTF-8 바이트)를 푼다 */
function unquote(q) {
  const bytes = [];
  for (let i = 0; i < q.length; i += 1) {
    if (q[i] !== "\\") { bytes.push(...Buffer.from(q[i])); continue; }
    const next = q[++i];
    if (/[0-7]/.test(next)) { bytes.push(parseInt(q.slice(i, i + 3), 8)); i += 2; }
    else bytes.push(({ n: 10, t: 9, r: 13, '"': 34, "\\": 92 })[next] ?? next.charCodeAt(0));
  }
  return Buffer.from(bytes).toString("utf8");
}

/** `git diff --unified=0` 결과에서 파일마다 새로 넣은 줄 번호를 모은다 */
export function addedLines(diff, hunks = new Map()) {
  const files = new Map();
  let hunk = null;
  let current = null;
  let inHeader = false; // diff --git 뒤 첫 @@ 전까지만 머리말이다 — 내용이 「++ 」로 시작하는 줄도 「+++ 」로 보인다
  for (const raw of diff.split("\n")) {
    const row = raw.replace(/\r$/, "");
    if (row.startsWith("diff --git ")) { inHeader = true; current = null; continue; }
    if (inHeader && row.startsWith("+++ ")) {
      // 공백이 있는 경로는 끝에 탭이 붙는다. 한글 경로는 git 을 core.quotePath=false 로 불러 따옴표 없이 받는다
      let path = row.slice(4).replace(/\t$/, "");
      if (path.startsWith('"') && path.endsWith('"')) path = unquote(path.slice(1, -1));
      current = path === "/dev/null" ? null : path.replace(/^b\//, "");
      if (current && !files.has(current)) { files.set(current, new Set()); hunks.set(current, []); }
      continue;
    }
    if (hunk && !inHeader && row.startsWith("-")) { hunk.removed.push(row.slice(1)); continue; }
    if (row.startsWith("@@")) inHeader = false;
    const head = row.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (head && current) {
      const start = Number(head[1]);
      const count = head[2] === undefined ? 1 : Number(head[2]);
      hunk = { added: [], removed: [] };
      hunks.get(current).push(hunk);
      for (let n = start; n < start + count; n += 1) { files.get(current).add(n); hunk.added.push(n); }
    }
  }
  return files;
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
}

/** 커밋한 내용을 읽는다 — 작업 트리의 고치는 중인 파일과 diff 줄 번호가 어긋나지 않게 */
function committed(path) {
  try {
    return execFileSync("git", ["show", `HEAD:${path}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return null;
  }
}

/** ::error 속성 · 표 칸에 넣는 경로 — 쉼표 · 콜론 · 줄바꿈 · 표 기호가 다른 뜻으로 읽히지 않게 */
export const annotationProp = (v) => v.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A").replace(/:/g, "%3A").replace(/,/g, "%2C");
const cell = (v) => v.replace(/[|`]/g, (c) => "\\" + c);

function main() {
  // 하위 폴더에서 실행해도 diff 경로(저장소 루트 기준)로 파일을 찾게
  process.chdir(git(["rev-parse", "--show-toplevel"]).trim());
  const base = process.argv[2] || "origin/main";
  const diff = git(["-c", "core.quotePath=false", "diff", "--unified=0", "--no-color", "--no-ext-diff", "--text", "--diff-filter=AMR", `${base}...HEAD`]);
  const problems = [];
  const hunks = new Map();
  for (const [path] of addedLines(diff, hunks)) {
    if (!shouldCheck(path)) continue;
    const text = committed(path);
    if (text === null) {
      // 조용히 넘어가면 검사한 것처럼 보인다 — 실패로 처리한다
      problems.push({ path, n: 1, word: "(파일을 읽지 못함)", use: "검사하지 못했습니다. 경로를 확인해 주세요" });
      continue;
    }
    const raw = text.split("\n");
    const rows = stripComments(text, extname(path).toLowerCase() || basename(path).toLowerCase());
    const logs = devLogRows(rows);
    for (const { added, removed } of hunks.get(path)) {
      // 고친 줄에 원래 있던 말은 이 PR 이 넣은 것이 아니다 — 같은 덩어리에서 지운 줄보다 늘어난 만큼만 위반으로 본다
      const kept = new Map();
      for (const w of removed.flatMap(wordsIn)) kept.set(w, (kept.get(w) ?? 0) + 1);
      for (const n of added) {
        if (logs.has(n - 1) || DEV_LOG.test(rows[n - 1] ?? "")) continue;
        const fresh = [];
        for (const w of wordsIn(rows[n - 1] ?? "")) {
          if ((kept.get(w) ?? 0) > 0) kept.set(w, kept.get(w) - 1);
          else fresh.push(w);
        }
        if (!fresh.length) continue;
        for (const [word, use] of findBanned(fresh.join(" "), raw[n - 1] ?? "")) problems.push({ path, n, word, use });
      }
    }
  }
  if (!problems.length) {
    console.log("문구 규칙: 새로 넣은 줄에 쓰지 않기로 한 말이 없습니다.");
    return;
  }
  const inActions = process.env.GITHUB_ACTIONS === "true";
  for (const { path, n, word, use } of problems) {
    const message = `「${word}」 → ${use}`;
    if (inActions) console.log(`::error file=${annotationProp(path)},line=${n},title=문구 규칙::${message.replace(/\r?\n/g, " ")}`);
    else console.log(`${path}:${n}  ${message}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = problems.map(({ path, n, word, use }) => `| ${cell(`${path}:${n}`)} | ${word} | ${use} |`);
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      ["## 문구 규칙 위반", "", "| 위치 | 쓴 말 | 대신 쓸 말 |", "| --- | --- | --- |", ...rows, ""].join("\n"),
    );
  }
  console.log(`\n문구 규칙 위반 ${problems.length}건 — AGENTS.md 「문구」 표의 말로 고친 뒤 다시 올려 주세요.`);
  process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("wording-check.mjs")) main();
