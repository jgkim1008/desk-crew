import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { INSTALLED, REAL_DIR, ROOT } from './installed.ts';
import type { RepoConfig, RepoState } from './types.ts';

const USER_RULES = join(homedir(), '.claude', 'CLAUDE.md');
/** 저장소마다 쓰는 이름이 달라 둘 다 읽는다. 내용이 같으면 한 번만 넣는다 */
export const REPO_RULES = ['AGENTS.md', 'CLAUDE.md'];
const AGENTS = join(ROOT, 'agents');
/** 설치한 앱의 파일은 고칠 수 없어, 화면에서 고친 지침을 여기에 따로 둔다. 고치지 않은 지침은 앱에 든 것을 쓴다 */
const EDITED = INSTALLED ? join(REAL_DIR, 'agents') : AGENTS;

/** 이름을 AGENTS.md로 바꾸기 전에 화면에서 고쳐 둔 지침. 다시 저장하면 새 이름으로 옮겨진다 */
const oldEdit = (agent: string) => join(EDITED, agent, 'CLAUDE.md');

/** 에이전트의 지침 파일. 실행할 때마다 읽으므로 고치면 다음 단계부터 적용된다. */
export function guideFile(agent: string): string {
  const inside = join(AGENTS, agent, 'AGENTS.md');
  return [join(EDITED, agent, 'AGENTS.md'), oldEdit(agent), inside].find((file) => existsSync(file)) ?? inside;
}

/** 화면에서 고칠 수 있는 지침. 내 공통 규칙과 저장소 규칙은 다른 작업에도 쓰이므로 넣지 않는다. */
const EDITABLE = ['common', 'analyze', 'plan', 'implement', 'verify', 'review', 'advise'];

export class GuideError extends Error {}

/** before는 화면이 고치기 시작할 때의 내용이다. 그 사이 파일이 바뀌었으면 덮어쓰지 않는다. */
export function saveGuide(agent: string, text: string, before: string, file = guideFile(agent)): void {
  if (!EDITABLE.includes(agent)) throw new GuideError('화면에서 고칠 수 없는 파일입니다.');
  if (!text.trim()) throw new GuideError('지침을 비워 둘 수 없습니다.');
  if (readFileSync(file, 'utf8') !== before) {
    throw new GuideError('고치는 동안 파일이 다른 곳에서 바뀌어 저장하지 않았습니다. 쓴 내용을 복사해 두고 취소한 뒤 다시 고쳐주세요.');
  }
  const target = file.startsWith(AGENTS + sep) || file === oldEdit(agent) ? join(EDITED, agent, 'AGENTS.md') : file;
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(`${target}.tmp`, `${text.replaceAll('\r\n', '\n').trimEnd()}\n`);
  renameSync(`${target}.tmp`, target);
}

export function readGuide(agent: string): string {
  const text = readRules(guideFile(agent));
  if (!text) throw new Error(`에이전트 지침 파일이 없거나 비어 있습니다: ${guideFile(agent)}`);
  return text;
}

/** `@파일` 한 줄로 다른 규칙을 가리키는 규칙 파일을 펼쳐 읽는다. root가 있으면 그 폴더 밖의 파일은 읽지 않는다. */
export function readRules(file: string, root?: string, depth = 0): string {
  if (!existsSync(file) || depth > 3) return '';
  if (root && !realpathSync(file).startsWith(realpathSync(root) + sep)) return '';
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => {
      const reference = line.trim().match(/^@([\w./-]+)$/);
      if (!reference) return line;
      return readRules(resolve(dirname(file), reference[1]), root, depth + 1) || line;
    })
    .join('\n')
    .trim();
}

/** 폴더 작업의 규칙 파일. files는 고칠 파일에 적용되는 AGENTS.md와 CLAUDE.md다. */
export function writeFolderRules(target: string, files: string[]): string {
  return save(target, (add) => {
    for (const file of files) add(`${file.replace(homedir(), '~')} 규칙`, readRules(file, dirname(file)));
  });
}

/** 단계에 넘길 규칙 파일을 만든다. 같은 규칙이 두 번 들어가지 않게 내용으로 중복을 거른다. */
export function writeRules(target: string, configs: RepoConfig[], states: RepoState[]): string {
  return save(target, (add) => {
    for (const config of configs) for (const file of config.rules) add(`공통 규칙: ${file}`, readRules(file));
    for (const state of states) {
      for (const name of REPO_RULES) add(`${state.id} 저장소 규칙`, readRules(join(state.worktree, name), state.worktree));
    }
  });
}

function save(target: string, fill: (add: (title: string, content: string) => void) => void): string {
  const sections: string[] = [readGuide('common')];
  const seen = new Set<string>();
  const add = (title: string, content: string) => {
    if (!content) return;
    const hash = createHash('sha256').update(content).digest('hex');
    if (seen.has(hash)) return;
    seen.add(hash);
    sections.push(`# ${title}\n\n${content}`);
  };
  add('사용자 공통 규칙', readRules(USER_RULES));
  fill(add);
  writeFileSync(target, sections.join('\n\n---\n\n'), { mode: 0o600 });
  return target;
}

export interface RuleFile {
  title: string;
  path: string;
  text: string;
  /** 화면에서 고칠 수 있는 파일이면 에이전트 이름과 파일 원문 */
  edit?: { agent: string; source: string };
}

/** 화면에서 보여줄 지침과 규칙 파일. 저장소 규칙은 내 폴더에 있는 것을 읽는다. */
export function describeGuides(repos: RepoConfig[]) {
  const seen = new Set<string>();
  const files = (list: [string, string, string?][]): RuleFile[] =>
    list.flatMap(([title, path, root]) => {
      const text = readRules(path, root);
      if (!text || seen.has(text)) return [];
      seen.add(text);
      return [{ title, path: path.replace(homedir(), '~'), text }];
    });
  const guide = (agent: string, title: string): RuleFile[] =>
    files([[title, guideFile(agent)]]).map((file) => ({ ...file, edit: { agent, source: readFileSync(guideFile(agent), 'utf8') } }));
  return {
    guides: Object.fromEntries(['analyze', 'plan', 'implement', 'verify', 'review'].map((agent) => [agent, [...guide(agent, '이 에이전트의 지침'), ...(agent === 'plan' ? guide('advise', '함께 고민하는 AI의 지침') : [])]])),
    common: [...guide('common', '모든 에이전트의 공통 규칙'), ...files([['내 공통 규칙', USER_RULES]])],
    repos: files([
      ...repos.flatMap((repo) => repo.rules.map((path): [string, string] => ['저장소 공통 규칙', path])),
      ...repos.flatMap((repo) => REPO_RULES.map((name): [string, string, string] => [`${repo.id} 저장소 규칙`, join(repo.path, name), repo.path])),
    ]),
  };
}
