import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { Turn } from './types.ts';

/** Claude Code가 이 Mac에 남긴 대화 기록의 목록과 내용. 읽기만 하고 고치지 않는다. */

const KEY = /\b[A-Z][A-Z0-9]+-\d+\b/g;
/** 한 기록에 같은 프로젝트의 티켓이 이보다 많으면 목록을 훑은 것으로 보고 세지 않는다. */
const LISTING = 3;
const CHUNK = 4 * 1024 * 1024;
const MAX_ANSWER = 20_000;
/** 형식을 바꾸면 올린다. 저장해 둔 것을 버리고 처음부터 다시 읽는다. */
const VERSION = 2;

interface Entry {
  /** 여기까지 읽었다. 기록은 뒤에 덧붙기만 하므로 다음에는 이 뒤만 읽는다. */
  size: number;
  title: string;
  prompt: string;
  /** 사람이 말한 적이 있는지. 프로그램이 claude -p로 부른 것뿐이면 대화로 보지 않는다. */
  talked: boolean;
  cwd: string;
  last: string;
  keys: Record<string, number>;
}

export interface SessionRef {
  id: string;
  title: string;
  cwd: string;
  last: string;
  /** 티켓 번호마다 나온 횟수 */
  keys: Record<string, number>;
}

/** from부터 완성된 줄만 넘기고, 마지막으로 읽은 줄의 끝 위치를 돌려준다. */
async function readLines(file: string, from: number, onLine: (line: Buffer) => void): Promise<number> {
  const handle = await open(file, 'r');
  let end = from;
  let rest: Buffer[] = [];
  try {
    for (let at = from; ; ) {
      const { bytesRead, buffer } = await handle.read(Buffer.allocUnsafe(CHUNK), 0, CHUNK, at);
      if (!bytesRead) return end;
      const chunk = buffer.subarray(0, bytesRead);
      let start = 0;
      for (let stop = chunk.indexOf(10); stop >= 0; stop = chunk.indexOf(10, start)) {
        const piece = chunk.subarray(start, stop);
        onLine(rest.length ? Buffer.concat([...rest, piece]) : piece);
        rest = [];
        start = stop + 1;
        end = at + start;
      }
      if (start < bytesRead) rest.push(chunk.subarray(start));
      at += bytesRead;
    }
  } finally {
    await handle.close();
  }
}

function parse(line: Buffer): any {
  try {
    return JSON.parse(line.toString('utf8'));
  } catch {
    return undefined;
  }
}

function texts(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((part) => part?.type === 'text').map((part) => part.text).join('\n');
}

/** 사용자가 직접 쓴 글. 도구 결과나 앱이 끼워 넣은 글이면 빈 글이다. */
function typed(record: any): string {
  if (record?.type !== 'user' || record.isMeta || record.isCompactSummary || record.toolUseResult) return '';
  const text = texts(record.message?.content)
    .replace(/<(system-reminder|local-command-[a-z]+|command-[a-z]+|task-notification)>[\s\S]*?<\/\1>/g, '')
    .trim();
  return /^\[Request interrupted/.test(text) ? '' : text;
}

/** 이 줄에서 다룬 티켓. 여러 티켓이 한꺼번에 나온 목록은 뺀다. */
function ticketsIn(line: Buffer): string[] {
  const project = (key: string) => key.slice(0, key.lastIndexOf('-'));
  const keys = [...new Set(line.toString('latin1').match(KEY) ?? [])];
  return keys.filter((key) => keys.filter((other) => project(other) === project(key)).length <= LISTING);
}

const isTalk = (record: any) => (record?.type === 'user' && !record.isCompactSummary) || record?.type === 'assistant';

export class Sessions {
  private readonly root: string;
  private readonly cache: string;
  private readonly entries = new Map<string, Entry>();
  private reading: Promise<void> | undefined;

  constructor(root: string, cache: string) {
    this.root = root;
    this.cache = cache;
    try {
      const saved = JSON.parse(readFileSync(cache, 'utf8'));
      if (saved.version === VERSION) for (const [file, entry] of Object.entries(saved.entries)) this.entries.set(file, entry as Entry);
    } catch {
      // 처음이거나 읽을 수 없으면 새로 만든다.
    }
  }

  /** 모든 대화를 최근 것부터 돌려준다. */
  async list(): Promise<SessionRef[]> {
    await this.refresh();
    return [...this.entries]
      .filter(([, entry]) => entry.talked && (entry.title || entry.prompt))
      .map(([file, { title, prompt, cwd, last, keys }]) => ({ id: basename(file, '.jsonl'), title: title || prompt, cwd, last, keys }))
      .sort((a, b) => b.last.localeCompare(a.last));
  }

  get(id: string): { file: string; cwd: string } | undefined {
    const found = [...this.entries].find(([file]) => basename(file, '.jsonl') === id);
    return found && { file: found[0], cwd: found[1].cwd };
  }

  /** 대화의 마지막 count마디를 오래된 것부터 돌려준다. more는 그 앞에 더 있는지다. */
  async turns(id: string, count: number): Promise<{ turns: Turn[]; more: boolean }> {
    const found = this.get(id);
    const turns: Turn[] = [];
    let more = false;
    if (!found) return { turns, more };
    await readLines(found.file, 0, (line) => {
      const fromUser = line.includes('"type":"user"');
      if (!fromUser && !line.includes('"type":"assistant"')) return;
      // 도구만 쓰거나 도구 결과만 있는 줄은 커서 풀지 않고 건너뛴다.
      if (fromUser ? line.includes('"tool_use_id"') : !line.includes('"type":"text"')) return;
      const record = parse(line);
      if (!isTalk(record) || record.isSidechain) return;
      const ask = typed(record);
      if (ask) {
        turns.push({ at: record.timestamp ?? '', ask, answer: '' });
        if (turns.length > count) more = Boolean(turns.shift());
      }
      // 중간에 한 말은 버리고 마지막 답만 남긴다.
      const answer = record.type === 'assistant' && texts(record.message?.content).trim();
      if (answer && turns.length) turns.at(-1)!.answer = answer.slice(0, MAX_ANSWER);
    });
    return { turns, more };
  }

  /** 새로 생기거나 늘어난 기록만 읽는다. 동시에 불러도 한 번만 읽는다. */
  refresh(): Promise<void> {
    this.reading ??= this.read().finally(() => (this.reading = undefined));
    return this.reading;
  }

  private async read(): Promise<void> {
    if (!existsSync(this.root)) return;
    const files = new Set(
      readdirSync(this.root, { withFileTypes: true })
        .filter((folder) => folder.isDirectory())
        .flatMap((folder) => readdirSync(join(this.root, folder.name)).filter((name) => name.endsWith('.jsonl')).map((name) => join(this.root, folder.name, name))),
    );
    let changed = false;
    for (const file of this.entries.keys()) {
      if (files.has(file)) continue;
      this.entries.delete(file);
      changed = true;
    }
    for (const file of files) {
      const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
      const before = this.entries.get(file);
      if (!size || before?.size === size) continue;
      const entry: Entry = before && before.size < size ? before : { size: 0, title: '', prompt: '', talked: false, cwd: '', last: '', keys: {} };
      entry.size = await readLines(file, entry.size, (line) => this.note(entry, line));
      this.entries.set(file, entry);
      changed = true;
    }
    if (changed) this.save();
  }

  private note(entry: Entry, line: Buffer): void {
    if (line.includes('"type":"custom-title"') || line.includes('"type":"ai-title"')) {
      const record = parse(line);
      if (record?.type === 'custom-title') entry.title = record.customTitle ?? entry.title;
      else if (record?.type === 'ai-title') entry.title ||= record.aiTitle ?? '';
      return;
    }
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) return;
    entry.talked ||= line.includes('"type":"user"') && !line.includes('"entrypoint":"sdk-cli"');
    const keys = ticketsIn(line);
    if (!keys.length && entry.prompt && entry.cwd) {
      // 글 전체를 풀지 않고 시각만 꺼낸다.
      const at = line.lastIndexOf('"timestamp":"');
      if (at >= 0) entry.last = line.toString('latin1', at + 13, at + 37);
      return;
    }
    const record = parse(line);
    if (!isTalk(record)) return;
    entry.cwd ||= record.cwd ?? '';
    entry.last = record.timestamp ?? entry.last;
    entry.prompt ||= typed(record).replace(/\s+/g, ' ').slice(0, 60);
    for (const key of keys) entry.keys[key] = (entry.keys[key] ?? 0) + 1;
  }

  private save(): void {
    mkdirSync(dirname(this.cache), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.cache}.tmp`, JSON.stringify({ version: VERSION, entries: Object.fromEntries(this.entries) }), { mode: 0o600 });
    renameSync(`${this.cache}.tmp`, this.cache);
  }
}
