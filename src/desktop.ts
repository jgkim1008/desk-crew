import { spawn } from 'node:child_process';

/**
 * Claude 데스크톱 앱에서 대화를 연다.
 * `claude --desktop`은 터미널 화면이 있어야 실행되므로 script로 가상 터미널을 붙인다.
 */
export function openInDesktop(sessionId: string, cwd: string, env: Record<string, string>): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/script', ['-q', '/dev/null', 'claude', '--desktop', '--resume', sessionId], {
      cwd,
      env: { ...env, TERM: 'xterm-256color' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (output = (output + data).slice(-4000)));
    const timer = setTimeout(() => child.kill(), 30_000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      const reason = output.replace(/\x1b\[[0-9;?]*[a-zA-Z]|[\x00-\x08\x0b-\x1f]/g, '').trim().slice(-300);
      reject(new Error(reason || '응답이 없습니다.'));
    });
  });
}
