import { relative } from 'node:path';
import { cleanEnv, runProcess } from './process.ts';
import { isSecret } from './claude.ts';
import { editablePath } from './folder.ts';
import { afterOptions, programs, TooComplex } from './shell.ts';

/** 대화 칸에 적는 Claude Code 명령어(/context 등). 읽기만 하는 대화와 달리 고치거나 실행할 때마다 허락을 받는다. */

export interface Command {
  name: string;
  aliases: string[];
  hint: string;
  description: string;
  /** Claude Code에 들어 있는 명령어. 플러그인이나 폴더에 있는 것은 거짓이다 */
  builtin: boolean;
}

/** 명령어가 하려는 일. 허락받을 때 화면에 그대로 보여준다 */
export interface ToolRequest {
  /** 도구를 한 번 쓸 때마다 다른 번호 */
  id?: string;
  tool: string;
  input: Record<string, unknown>;
}

/** 허락받을 내용이 이보다 길면 다 보여줄 수 없으므로 하지 않는다 */
export const MAX_ASK = 60_000;
export const COMMAND_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'NotebookEdit', 'Bash', 'WebSearch', 'WebFetch', 'Skill', 'Task'];
/** 그 안에서 하는 일마다 다시 물어보므로 따로 묻지 않는다 */
export const FREE_TOOLS = ['Skill', 'Task', 'Agent'];

/** 화면이 대신하는 명령어. 이름은 화면(public/commands.js)과 맞춘다. */
const BY_SCREEN: Record<string, string> = {
  model: '모델은 위쪽 메뉴의 "에이전트 설정"에서 고릅니다.',
  effort: '노력은 위쪽 메뉴의 "에이전트 설정"에서 고릅니다.',
  clear: '새로 시작하려면 왼쪽 위 "새 대화"를 누르세요.',
};
/** 터미널 화면이나 켜 둔 대화에서만 뜻이 있거나, 이 앱이 연결하지 않는 외부 서비스가 필요한 명령어 */
const UNUSABLE =
  /^(__.*|workflow-.*|(chrome|built-in)-browser|figma:.*|design(-.*)?|loop|schedule|agents|list-agents|auto-mode-setup|autocompact|advisor|color|focus|fast|config|output-style|rename|debug|heapdump|mcp|import|reload-.*|update-config|fewer-permission-prompts|usage-credits|extra-usage|ultrareview|batch|deep-research|(anthropic-skills:)?(computer-use|deep-research|docs|google-workspace|import-memory|morning))$/;

/** 맨 앞에 적은 명령어 이름. `/api 경로를 고쳐줘`처럼 명령어가 아닌 글도 이름처럼 보일 수 있다. */
export const commandName = (text: string) => text.trim().match(/^\/([A-Za-z][\w:.-]*)(?=\s|$)/)?.[1];

/** 쓸 수 있는 명령어인지 찾는다. 없으면 이유를 돌려준다. */
export function findCommand(name: string, commands: Command[]): Command | { problem: string } {
  if (Object.hasOwn(BY_SCREEN, name)) return { problem: BY_SCREEN[name] };
  return (
    commands.find((command) => command.name === name || command.aliases.includes(name)) ?? {
      problem: `/${name} 명령어는 여기서 쓸 수 없습니다. "/"만 적으면 쓸 수 있는 명령어가 나옵니다. 명령어가 아니라면 맨 앞의 "/"를 빼 주세요.`,
    }
  );
}

/** 이 폴더에서 쓸 수 있는 명령어를 Claude Code에 물어본다. 모델은 부르지 않아 사용량이 들지 않는다. */
export async function listCommands(folder: string, binary = 'claude'): Promise<Command[]> {
  let found: Command[] | undefined;
  const { stderr } = await runProcess({
    command: binary,
    args: ['-p', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json', '--no-session-persistence', '--strict-mcp-config', '--tools', COMMAND_TOOLS.join(',')],
    cwd: folder,
    env: cleanEnv(),
    timeoutMs: 20_000,
    onOpen: (io) => io.write(`${JSON.stringify({ type: 'control_request', request_id: 'list', request: { subtype: 'initialize' } })}\n`),
    onLine: (line, kill) => {
      let event: any;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (event.type !== 'control_response') return;
      found = (event.response?.response?.commands ?? []).map((command: any) => ({
        name: String(command.name),
        aliases: command.aliases ?? [],
        hint: command.argumentHint ?? '',
        description: command.menuDescription ?? command.description ?? '',
        builtin: Boolean(command.builtin),
      }));
      kill('done');
    },
  });
  if (!found) throw new Error(`Claude에서 명령어 목록을 받지 못했습니다. ${stderr.trim().slice(0, 200)}`);
  return found.filter(({ name }) => !UNUSABLE.test(name) && !Object.hasOwn(BY_SCREEN, name));
}

const SERVER = /^(?:aws|kubectl|helm|terraform|pulumi|gcloud|flyctl|fly|vercel|netlify|netlify-cli|firebase|firebase-tools|heroku|serverless|sls|fastlane|ansible-playbook|eb|eksctl)$/;
/** 만들어 보기만 하는 명령도 많아 서버를 바꾸는 말이 있을 때만 막는다 */
const BUILDERS = /^(?:cdk|aws-cdk|sam|wrangler)$/;
const DATABASE = /^(?:sqlplus|sqlcl|mysql|mysqldump|mariadb|psql|pg_dump|mongosh?|redis-cli)$/;
const PACKAGERS = /^(?:npm|pnpm|yarn|bun|gradlew?|mvnw?|make)$/;
const isFile = (word: string) => /\/|\.(?:[cm]?[jt]sx?|json|sh|py|java|kts?|ya?ml|md|html|css)$/i.test(word);

/** 하지 않기로 한 일이면 그 이름을 돌려준다. */
function forbidden([name, ...args]: string[]): string {
  if (name === 'git') return args[0] === 'push' || (['subtree', 'lfs'].includes(args[0]) && args.includes('push')) ? 'push는' : '';
  if (name === 'gh') {
    const [area, action] = afterOptions(args, ['-R', '--repo']);
    const writes = area === 'api' ? args.some((word) => /^(?:-[XfF]|--(?:method|field|raw-field|input)\b)/.test(word))
      : ['pr', 'issue'].includes(area) ? /^(?:create|merge|close|reopen|comment|review|edit|ready|delete)$/.test(action)
        : ['release', 'workflow', 'repo', 'secret', 'variable', 'run'].includes(area) && Boolean(action) && !/^(?:list|view|status|download|watch|-.*)$/.test(action);
    return writes ? 'GitHub에 쓰는 일은' : '';
  }
  if (SERVER.test(name) || (BUILDERS.test(name) && args.some((word) => /^(?:deploy|destroy|publish|delete|sync|rollback|bootstrap|import|secret|d1|r2|kv)$/.test(word)))) return '배포나 서버 변경은';
  if (name === 'docker' && args.some((word) => word === 'push' || word === '--push')) return '배포는';
  if (PACKAGERS.test(name) && args.some((word) => /\b(?:publish|deploy\w*|jib)\b/.test(word) && !isFile(word))) return '배포는';
  if (DATABASE.test(name)) return 'SQL이나 데이터베이스 실행은';
  if (/^(?:ssh|scp|sftp)$/.test(name)) return '서버 접속은';
  return '';
}

/** 하지 않기로 한 일이 들어 있는지 본다. 실수를 막는 장치라 일부러 숨긴 명령까지 찾지는 않는다. */
function problemOf(command: string): string {
  if (command.length > MAX_ASK) return '내용이 너무 길어 화면에서 확인할 수 없습니다';
  try {
    const found = programs(command).map(forbidden).find(Boolean);
    return found ? `${found} 데스크 크루에서 하지 않습니다` : '';
  } catch (error) {
    if (error instanceof TooComplex) return '명령이 너무 복잡해 무엇을 하는지 확인할 수 없습니다';
    throw error;
  }
}

/** 허락을 물어보기 전에 거른다. 고칠 파일이면 폴더 기준 경로를 함께 돌려준다. */
export function screen(folder: string, { tool, input }: ToolRequest): { problem: string } | { path?: string } {
  if (['Edit', 'Write', 'NotebookEdit'].includes(tool)) return editablePath(folder, relative(folder, String(input.file_path ?? input.notebook_path ?? '')));
  if (tool !== 'Bash') return {};
  const command = String(input.command ?? '');
  const problem = problemOf(command);
  if (problem) return { problem };
  // process.env는 파일이 아니라 코드다.
  if (command.split(/[\s"'=:<>|;&()]+/).some((word) => word && !/^(process|import\.meta)\.env\b/.test(word) && isSecret(word))) return { problem: '비밀 정보가 들어 있는 파일은 쓰지 않습니다' };
  return {};
}
