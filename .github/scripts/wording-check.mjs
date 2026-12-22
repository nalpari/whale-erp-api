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
import { readFileSync, existsSync, appendFileSync } from "node:fs";
import { extname, basename } from "node:path";

/** [찾을 말, 대신 쓸 말] — AGENTS.md 「문구」 표와 같은 순서 */
export const RULES = [
  [/고르(?:다|세요|십시오|시|면|는|기|고|며|게 하)|고를 |고릅니다|고른|골라/g, "선택하다 · 선택하세요 · 선택한 · 선택하면"],
  [/둡니다|두세요|둘게요|두었습니다|둔다|둬야|둬서/g, "유지됩니다 · 설정합니다 · 표시합니다 · 넣습니다(뜻에 맞게)"],
  [/남으며|남습니다|남아요|남는다|남아(?=[\s.,!?]|$)/g, "저장됩니다 · 기록됩니다"],
  [/빠집니다|빠져요|빠진|빠뜨린/g, "제외됩니다 · 누락된"],
  [/지웁니다/g, "삭제됩니다 · 해제됩니다"],
  [/적어요|적습니다|적으세요/g, "입력합니다"],
  [/담는|담습니다|담아/g, "포함하는 · 포함합니다"],
  [/고쳐요/g, "수정합니다"],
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
  ".ts": SLASH, ".tsx": SLASH, ".js": SLASH, ".jsx": SLASH, ".mjs": SLASH, ".cjs": SLASH,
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
 * 정규식 리터럴 · 템플릿 문자열 안 ${} 처럼 드문 경우는 다루지 않는다(검사가 한두 줄 더 보거나 덜 볼 뿐이다).
 */
export function stripComments(text, ext) {
  if (ext === ".html") {
    // <script> 안은 JS 주석 문법, 그 밖은 <!-- --> 만 주석이다
    const outside = stripComments(text.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (m, a, body, b) => a + body.replace(/[^\n]/g, " ") + b), ".xml");
    const inside = text.split("\n").map(() => "");
    for (const m of text.matchAll(/(<script\b[^>]*>)([\s\S]*?)<\/script>/gi)) {
      const start = text.slice(0, m.index + m[1].length).split("\n").length - 1;
      const firstCol = m.index + m[1].length - (text.lastIndexOf("\n", m.index + m[1].length - 1) + 1);
      stripComments(m[2], ".js").forEach((row, k) => { inside[start + k] = (k === 0 ? " ".repeat(firstCol) : "") + row; });
    }
    return outside.map((row, i) => (inside[i] ? row + " " + inside[i] : row));
  }
  const syntax = COMMENTS[ext];
  if (!syntax) return text.split("\n");
  const hashIsComment = syntax.line.includes("#");
  let out = "";
  let i = 0;
  let quote = null; // 지금 안에 있는 문자열의 닫는 기호
  while (i < text.length) {
    if (quote) {
      if (text[i] === "\\" && quote.length === 1) { out += text.slice(i, i + 2); i += 2; continue; }
      if (text.startsWith(quote, i)) { out += quote; i += quote.length; quote = null; continue; }
      if (text[i] === "\n" && quote.length === 1 && quote !== "`") quote = null; // 닫히지 않은 한 줄 문자열
      out += text[i++];
      continue;
    }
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
    if (triple && (ext === ".dart" || ext === ".py")) { quote = triple; out += triple; i += 3; continue; }
    const ch = text[i];
    if (ch === '"' || ch === "`" || (ch === "'" && !hashIsComment) || (ch === "'" && ext === ".py")) {
      quote = ch;
    }
    out += ch;
    i += 1;
  }
  return out.split("\n");
}

/** 개발자만 보는 로그 줄 — 화면에 나오지 않는다. print · log 는 줄 처음일 때만(Math.log 등은 아니다) */
const DEV_LOG = /\bconsole\.(?:log|warn|error|info|debug)\(|^\s*(?:debugPrint|print|log)\(/;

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

/** `git diff --unified=0` 결과에서 파일마다 새로 넣은 줄 번호를 모은다 */
export function addedLines(diff) {
  const files = new Map();
  let current = null;
  let inHeader = false; // diff --git 뒤 첫 @@ 전까지만 머리말이다 — 내용이 「++ 」로 시작하는 줄도 「+++ 」로 보인다
  for (const raw of diff.split("\n")) {
    const row = raw.replace(/\r$/, "");
    if (row.startsWith("diff --git ")) { inHeader = true; current = null; continue; }
    if (inHeader && row.startsWith("+++ ")) {
      // 공백이 있는 경로는 끝에 탭이 붙는다. 한글 경로는 git 을 core.quotePath=false 로 불러 따옴표 없이 받는다
      const path = row.slice(4).replace(/\t$/, "");
      current = path === "/dev/null" ? null : path.replace(/^b\//, "");
      if (current && !files.has(current)) files.set(current, new Set());
      continue;
    }
    if (row.startsWith("@@")) inHeader = false;
    const hunk = row.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (hunk && current) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      for (let n = start; n < start + count; n += 1) files.get(current).add(n);
    }
  }
  return files;
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
}

function main() {
  const base = process.argv[2] || "origin/main";
  const diff = git(["-c", "core.quotePath=false", "diff", "--unified=0", "--no-color", "--no-ext-diff", "--diff-filter=AMR", `${base}...HEAD`]);
  const problems = [];
  for (const [path, lines] of addedLines(diff)) {
    if (!shouldCheck(path)) continue;
    if (!existsSync(path)) {
      // 조용히 넘어가면 검사한 것처럼 보인다
      console.log(process.env.GITHUB_ACTIONS === "true" ? `::warning file=${path},title=문구 규칙::파일을 찾지 못해 검사하지 못했습니다` : `${path}  파일을 찾지 못해 검사하지 못했습니다`);
      continue;
    }
    const text = readFileSync(path, "utf8");
    const raw = text.split("\n");
    const rows = stripComments(text, extname(path).toLowerCase());
    for (const n of [...lines].sort((a, b) => a - b)) {
      for (const [word, use] of findBanned(rows[n - 1] ?? "", raw[n - 1] ?? "")) problems.push({ path, n, word, use });
    }
  }
  if (!problems.length) {
    console.log("문구 규칙: 새로 넣은 줄에 쓰지 않기로 한 말이 없습니다.");
    return;
  }
  const inActions = process.env.GITHUB_ACTIONS === "true";
  for (const { path, n, word, use } of problems) {
    const message = `「${word}」 → ${use}`;
    if (inActions) console.log(`::error file=${path},line=${n},title=문구 규칙::${message}`);
    else console.log(`${path}:${n}  ${message}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = problems.map(({ path, n, word, use }) => `| \`${path}:${n}\` | ${word} | ${use} |`);
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      ["## 문구 규칙 위반", "", "| 위치 | 쓴 말 | 대신 쓸 말 |", "| --- | --- | --- |", ...rows, ""].join("\n"),
    );
  }
  console.log(`\n문구 규칙 위반 ${problems.length}건 — AGENTS.md 「문구」 표의 말로 고친 뒤 다시 올려 주세요.`);
  process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("wording-check.mjs")) main();
