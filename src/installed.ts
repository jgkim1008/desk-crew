import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 앱의 코드, 화면, 지침이 있는 폴더 */
export const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** dmg로 설치해 실행 중이면 그 .app의 경로. 앱 안의 파일은 고치면 안 되므로 바뀌는 것은 REAL_DIR에 둔다 */
export const INSTALLED = process.env.DESK_CREW_APP ?? '';
export const REAL_DIR = join(homedir(), '.desk-crew');

const MARK = '__DESK_CREW_PATH__';

/** Finder로 켜면 터미널에서 쓰는 PATH가 없어 claude와 git을 찾지 못한다. 로그인 셸에 물어본다. */
export function loginPath(shell = process.env.SHELL || '/bin/zsh', timeout = 10_000): string {
  const usual = [join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  let output = '';
  try {
    // 대화형 셸은 보통의 끝내기 신호를 무시하므로 바로 끝낸다.
    output = execFileSync(shell, ['-ilc', `printf '\\n${MARK}%s\\n' "$PATH"`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout, killSignal: 'SIGKILL' });
  } catch (error) {
    // 답은 했지만 셸이 늦게 끝난 때가 있다. 답이 없으면 흔한 위치만 쓴다.
    output = String((error as { stdout?: string }).stdout ?? '');
  }
  const found = output.split('\n').find((line) => line.startsWith(MARK))?.slice(MARK.length) ?? '';
  // Node를 따로 설치하지 않은 Mac에서도 앱에 든 Node를 쓸 수 있게 맨 뒤에 넣는다.
  return [...new Set([...found.split(':'), ...usual, dirname(process.execPath)].filter(Boolean))].join(':');
}
