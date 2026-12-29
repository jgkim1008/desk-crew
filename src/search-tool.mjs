// Antigravity가 파일 목록을 보고 글자를 찾을 때 쓰는 읽기 전용 도구(MCP). 명령 실행을 막으면 Antigravity에는 찾는 방법이 없다.
// Antigravity와 같은 샌드박스 안에서 돌기 때문에 비밀 파일은 여기서도 읽지 못한다.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const [root, ...also] = process.argv.slice(2);
const MAX_LINES = 300;
const MAX_BYTES = 1_000_000;
/** 내려받거나 만들어 낸 파일이 든 폴더. folder로 직접 고르면 볼 수 있다 */
const SKIP = new Set(['.git', 'node_modules', '.next', '.gradle', 'dist', 'build', 'target', 'coverage']);

const show = (path) => {
  const inside = relative(root, path);
  return inside.startsWith('..') || isAbsolute(inside) ? path : inside;
};

/** 찾지 않고 넘어간 것. 없다고 잘못 알지 않게 답에 함께 적는다 */
let skipped = new Set();

function* walk(folder) {
  let names = [];
  try {
    names = readdirSync(folder).sort();
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(folder, name);
    let kind;
    try {
      kind = lstatSync(path);
    } catch {
      // 막아 둔 파일은 있는지도 알리지 않는다.
      continue;
    }
    if (kind.isDirectory() && SKIP.has(name)) skipped.add(show(path));
    else if (kind.isDirectory()) yield* walk(path);
    else if (kind.isFile()) yield { path, size: kind.size };
  }
}

/** 이름에 *, ?, {}가 있으면 그 모양에 맞는 것을, 없으면 그 글자가 든 것을 찾는다. /가 있으면 경로 전체를 본다. */
function nameTest(name) {
  // 맥의 한글 파일 이름은 풀어쓴 모양일 때가 있고, 대소문자를 가리지 않는다.
  const tidy = (text) => text.normalize('NFC').toLowerCase();
  const wanted = tidy(String(name ?? '')).replace(/^\.\//, '');
  const target = (path) => tidy(wanted.includes('/') ? path : path.slice(path.lastIndexOf('/') + 1));
  if (!/[*?{]/.test(wanted)) return (path) => target(path).includes(wanted);
  let depth = 0;
  const pattern = wanted.replace(/\*\*\/|\*+|[?{},]|[^*?{},]+/g, (part) => {
    if (part === '**/') return '(.*/)?';
    if (part[0] === '*') return part.length > 1 ? '.*' : '[^/]*';
    if (part === '?') return '[^/]';
    if (part === '{') return (depth += 1, '(');
    if (part === '}' && depth) return (depth -= 1, ')');
    if (part === ',' && depth) return '|';
    return part.replace(/[.+^$()|[\]\\{}]/g, '\\$&');
  });
  const shape = new RegExp(`^${pattern}${')'.repeat(depth)}$`);
  return (path) => shape.test(target(path));
}

function* files({ folder, name }) {
  const wanted = nameTest(name);
  for (const start of folder ? [resolve(root, String(folder))] : [root, ...also]) {
    let kind;
    try {
      kind = lstatSync(start);
    } catch {
      continue;
    }
    for (const file of kind.isFile() ? [{ path: start, size: kind.size }] : walk(start)) if (wanted(show(file.path))) yield file;
  }
}

function* find(input) {
  let pattern;
  try {
    pattern = new RegExp(input.text, 'i');
  } catch {
    pattern = { test: (line) => line.includes(input.text) };
  }
  for (const { path, size } of files(input)) {
    if (size > MAX_BYTES) {
      skipped.add(show(path));
      continue;
    }
    let text = '';
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      continue;
    }
    if (text.includes('\0')) continue;
    for (const [index, line] of text.split(/\r?\n/).entries()) if (pattern.test(line)) yield `${show(path)}:${index + 1}: ${line.trim().slice(0, 300)}`;
  }
}

function* list(input) {
  for (const { path } of files(input)) yield show(path);
}

const where = {
  folder: { type: 'string', description: '찾을 폴더나 파일. 비우면 작업 폴더 전체' },
  name: { type: 'string', description: '파일 이름에 든 글자나 glob. 예: .ts, *.{ts,tsx}, src/**/*.ts' },
};
const TOOLS = {
  list_files: { run: list, description: '파일 목록을 본다', inputSchema: { type: 'object', properties: where } },
  search_text: { run: find, description: '파일에서 글자나 정규식을 찾아 경로와 줄 번호를 알려준다', inputSchema: { type: 'object', properties: { text: { type: 'string', description: '찾을 글자나 정규식' }, ...where }, required: ['text'] } },
};

function call({ name, arguments: given }) {
  const input = given ?? {};
  skipped = new Set();
  const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : undefined;
  if (!tool || (name === 'search_text' && !input.text)) return { isError: true, content: [{ type: 'text', text: '도구 이름이나 찾을 글자가 없습니다.' }] };
  const lines = [];
  for (const line of tool.run(input)) {
    if (lines.length === MAX_LINES) {
      lines.push(`${MAX_LINES}개까지만 보여줍니다. folder나 name으로 좁혀 다시 찾으세요.`);
      break;
    }
    lines.push(line);
  }
  if (!lines.length) lines.push('찾지 못했습니다.');
  if (skipped.size) lines.push(`찾지 않고 넘어간 곳(필요하면 folder로 직접 고르세요. 1MB가 넘는 파일은 볼 수 없습니다): ${[...skipped].slice(0, 20).join(', ')}`);
  return { content: [{ type: 'text', text: lines.join('\n') }] };
}

const answers = {
  initialize: ({ protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'desk-crew', version: '1' } }),
  'tools/list': () => ({ tools: Object.entries(TOOLS).map(([name, { description, inputSchema }]) => ({ name, description, inputSchema })) }),
  'tools/call': call,
  ping: () => ({}),
};

createInterface({ input: process.stdin }).on('line', (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.id === undefined) return;
  let answer;
  try {
    answer = Object.hasOwn(answers, message.method) ? { result: answers[message.method](message.params ?? {}) } : { error: { code: -32601, message: '없는 기능입니다.' } };
  } catch (error) {
    // 요청 하나가 잘못돼도 다음 검색은 할 수 있어야 한다.
    answer = { error: { code: -32603, message: String(error.message) } };
  }
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, ...answer })}\n`);
});
