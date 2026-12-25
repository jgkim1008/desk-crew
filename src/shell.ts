import { basename } from 'node:path';

/** 쉘 명령을 단어로 나눠 실제로 실행할 프로그램을 찾는다. 따옴표 안의 글이나 다른 명령의 값에 적힌 이름은 프로그램으로 보지 않는다. */

/** 이보다 깊이 겹친 명령은 읽지 않는다 */
const MAX_DEPTH = 20;
/** 너무 복잡해 무엇을 실행하는지 알 수 없는 명령 */
export class TooComplex extends Error {}

interface Step {
  words: string[];
  /** <<EOF 나 <<< 로 넘기는 글 */
  input: string;
}

/** ;, &&, |, 줄바꿈, $( ) 등으로 나뉜 명령을 하나씩 떼어 낸다. */
function split(text: string): Step[] {
  const steps: Step[] = [];
  const heredocs: { step: Step; end: string }[] = [];
  let at = 0;

  const readHeredocs = () => {
    for (const { step, end } of heredocs.splice(0)) {
      while (at < text.length) {
        const next = text.indexOf('\n', at);
        const line = text.slice(at, next < 0 ? text.length : next);
        at = next < 0 ? text.length : next + 1;
        if (line.replace(/^\t+/, '') === end) break;
        step.input += `${line}\n`;
      }
    }
  };

  const list = (close: string, depth: number) => {
    if (depth > MAX_DEPTH) throw new TooComplex();
    let step: Step = { words: [], input: '' };
    let word: string | undefined;
    let target = '';
    const endWord = () => {
      if (word === undefined) return;
      if (target === 'input') step.input += `${word}\n`;
      else if (!target) step.words.push(word);
      word = undefined;
      target = '';
    };
    const endStep = () => {
      endWord();
      target = '';
      if (step.words.length) steps.push(step);
      step = { words: [], input: '' };
    };
    const quoted = () => {
      for (at += 1; at < text.length && text[at] !== '"'; ) {
        if (text[at] === '\\') {
          if (text[at + 1] !== '\n') word += text[at + 1] ?? '';
          at += 2;
        } else if (text.startsWith('$(', at)) {
          at += 2;
          list(')', depth + 1);
        } else if (text[at] === '`' && close !== '`') {
          at += 1;
          list('`', depth + 1);
        } else word += text[at++];
      }
      at += 1;
    };

    while (at < text.length) {
      const char = text[at];
      if (char === close) {
        at += 1;
        break;
      }
      if (char === '\\') {
        if (text[at + 1] !== '\n') word = (word ?? '') + (text[at + 1] ?? '');
        at += 2;
      } else if (char === "'") {
        const end = text.indexOf("'", at + 1);
        word = (word ?? '') + text.slice(at + 1, end < 0 ? text.length : end);
        at = end < 0 ? text.length : end + 1;
      } else if (char === '"') {
        word ??= '';
        quoted();
      } else if (char === '`' || /^[$<>]\($/.test(text.slice(at, at + 2))) {
        at += char === '`' ? 1 : 2;
        word ??= '';
        list(char === '`' ? '`' : ')', depth + 1);
      } else if (char === '#' && word === undefined) {
        const end = text.indexOf('\n', at);
        at = end < 0 ? text.length : end;
      } else if (char === '<' || char === '>' || text.startsWith('&>', at)) {
        if (word && /^\d+$/.test(word)) word = undefined;
        endWord();
        const [operator] = text.slice(at, at + 3).match(/^(?:<<<|<<|&>>?|[<>]>?[&|]?)/)!;
        at += operator.length;
        const end = operator === '<<' && text.slice(at, at + 200).match(/^-?[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([^\s'"\\;&|<>()]+))/);
        if (end) {
          heredocs.push({ step, end: end[1] ?? end[2] ?? end[3] });
          at += end[0].length;
        } else target = operator === '<<<' ? 'input' : 'file';
      } else if (';&|()\n'.includes(char)) {
        endStep();
        at += 1;
        if (char === '\n') readHeredocs();
        if (char === '(') list(')', depth + 1);
      } else if (/\s/.test(char)) {
        endWord();
        at += 1;
      } else {
        word = (word ?? '') + char;
        at += 1;
      }
    }
    endStep();
  };
  while (at < text.length) list('', 0);
  return steps;
}

/** 뒤에 다른 명령을 받아 실행하는 프로그램과, 그 옵션 가운데 다음 단어를 값으로 쓰는 것 */
const WRAPPERS: Record<string, string[]> = {
  env: ['-u', '-C', '--unset', '--chdir'], exec: ['-a'], command: [], builtin: [], nohup: [], time: ['-f', '-o'], nice: ['-n'], setsid: [], stdbuf: ['-i', '-o', '-e'],
  sudo: ['-u', '-g', '-h', '-p', '-C', '-D', '-R', '-T'], doas: ['-u', '-C'], timeout: ['-s', '-k', '--signal', '--kill-after'], gtimeout: ['-s', '-k'], watch: ['-n', '-d', '--interval'],
  xargs: ['-I', '-J', '-R', '-S', '-n', '-P', '-L', '-s', '-E', '-d', '-a'], parallel: ['-j', '--jobs'], caffeinate: ['-t', '-w'],
  npx: ['-p', '--package', '--node-options'], bunx: ['-p', '--package'],
};
const AFTER_DASHES = ['doppler', 'dotenv', 'op', 'aws-vault'];
const KEYWORDS = ['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}'];
const SHELLS = /^(?:ba|z|da|k)?sh$/;
const INTERPRETERS = /^(?:node|deno|python[\d.]*|ruby|perl|php|osascript)$/;
const GIT = ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'];
const DOCKER = ['-H', '--host', '-c', '--context', '--config', '-l', '--log-level', '-f', '--file', '-p', '--project-name', '--project-directory', '--profile', '--env-file'];
const DOCKER_RUN = [
  '-e', '--env', '--env-file', '-u', '--user', '-w', '--workdir', '--name', '--network', '--net', '--network-alias', '--ip', '-v', '--volume', '--volumes-from', '--mount', '--tmpfs', '-p', '--publish', '--expose', '--platform', '-h', '--hostname',
  '--add-host', '--dns', '-l', '--label', '-m', '--memory', '--cpus', '--shm-size', '--ulimit', '--gpus', '--device', '--restart', '--pull', '--entrypoint', '--link', '--log-driver', '--log-opt', '--security-opt', '--cap-add', '--cap-drop', '--index', '--detach-keys', '-a', '--attach', '--cidfile', '--ipc', '--pid',
];

/** 앞의 옵션을 건너뛴다. valued는 다음 단어를 값으로 쓰는 옵션이다. */
export function afterOptions(words: string[], valued: string[] = []): string[] {
  let at = 0;
  while (at < words.length && /^-./.test(words[at])) {
    if (words[at] === '--') return words.slice(at + 1);
    at += valued.includes(words[at]) ? 2 : 1;
  }
  return words.slice(at);
}

/** 이 글이 실행하는 프로그램과 값. 앞의 옵션은 빼고, 다른 프로그램이나 쉘을 거쳐 실행하는 것도 찾는다. */
export function programs(text: string, depth = 0): string[][] {
  if (depth > MAX_DEPTH) throw new TooComplex();
  return split(text).flatMap((step) => unwrap(step, depth));
}

function unwrap({ words, input }: Step, depth: number): string[][] {
  const inner = (text = '') => programs(text, depth + 1);
  for (;;) {
    words = words.slice(Math.max(0, words.findIndex((word) => !KEYWORDS.includes(word) && !/^[A-Za-z_]\w*\+?=/.test(word))));
    const [first, ...rest] = words;
    if (first === undefined || KEYWORDS.includes(first) || /^[A-Za-z_]\w*\+?=/.test(first)) return [];
    // 함수에 넘기는 "git push"처럼 명령 자리에 온 글
    if (/\s/.test(first)) return inner(first);
    const name = basename(first).replace(/(?<=.)@.*$/, '');

    if (name === 'command' && /^-\w*[vV]/.test(rest[0] ?? '')) return [];
    if (Object.hasOwn(WRAPPERS, name)) {
      const script = name === 'npx' ? rest.findIndex((word) => word === '-c' || word === '--call') : -1;
      if (script >= 0) return inner(rest[script + 1]);
      words = afterOptions(rest, WRAPPERS[name]);
      if (/^g?timeout$/.test(name)) words = words.slice(1);
      continue;
    }
    if (AFTER_DASHES.includes(name) && rest.includes('--')) {
      words = rest.slice(rest.indexOf('--') + 1);
      continue;
    }
    if (['npm', 'pnpm', 'yarn', 'bun'].includes(name)) {
      const after = afterOptions(rest, ['-C', '--dir', '--prefix', '--cwd', '--filter', '-F', '-w', '--workspace']);
      if (['exec', 'x', 'dlx'].includes(after[0])) {
        words = ['npx', ...after.slice(1)];
        continue;
      }
      // pnpm vercel처럼 exec 없이도 프로그램을 실행한다.
      return [[name, ...after], ...(name === 'npm' ? [] : [after])];
    }
    if (name === 'docker' || name === 'docker-compose' || name === 'podman') {
      let after = afterOptions(rest, DOCKER);
      if (['compose', 'container'].includes(after[0])) after = afterOptions(after.slice(1), DOCKER);
      if (!['exec', 'run'].includes(after[0])) return [['docker', ...after]];
      words = afterOptions(after.slice(1), DOCKER_RUN).slice(1);
      continue;
    }
    if (SHELLS.test(name) || name === 'su') {
      const script = rest.findIndex((word) => /^-\w*c$/.test(word));
      return [...(script < 0 ? [] : inner(rest[script + 1])), ...inner(input)];
    }
    if (name === 'eval') return inner(rest.join(' '));
    if (name === 'trap') return inner(rest[0]);
    if (name === 'concurrently') return rest.flatMap((word) => (/\s/.test(word) ? inner(word) : []));
    if (INTERPRETERS.test(name)) {
      const script = rest.findIndex((word) => /^(?:-\w*[ecp]|--eval|--print)$/.test(word));
      const code = `${script < 0 ? '' : rest[script + 1]}\n${input}`;
      return /exec|spawn|system|popen|subprocess|shell/i.test(code) ? [...code.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)].flatMap((found) => inner(found[1] ?? found[2] ?? found[3])) : [];
    }
    if (name === 'find' || name === 'fd') {
      const starts = rest.flatMap((word, at) => (/^(?:-exec|-execdir|-ok|-okdir|-x|-X|--exec|--exec-batch)$/.test(word) ? [at + 1] : []));
      return starts.flatMap((start, at) => unwrap({ words: rest.slice(start, starts[at + 1]), input: '' }, depth));
    }
    if (name === 'git') {
      const after = afterOptions(rest, GIT);
      const each = after[0] === 'submodule' && after.includes('foreach') ? afterOptions(after.slice(after.indexOf('foreach') + 1)) : [];
      return [['git', ...after], ...inner(each.join(' '))];
    }
    if (name === 'bundle' && rest[0] === 'exec') {
      words = rest.slice(1);
      continue;
    }
    if (name === 'alias') return rest.flatMap((word) => inner(word.slice(word.indexOf('=') + 1)));
    // 여기서 모르는 프로그램이 다른 명령을 실행하는 것일 수 있다. git만은 뒤에 적힌 것도 본다.
    const git = rest.findIndex((word) => basename(word) === 'git');
    return [[name, ...rest], ...(git < 0 ? [] : [['git', ...afterOptions(rest.slice(git + 1), GIT)]])];
  }
}
