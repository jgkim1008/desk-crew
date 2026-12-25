import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const quote = (path: string) => `"${path.replace(/["\\]/g, '\\$&')}"`;
const escape = (path: string) => path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const real = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

export interface SandboxOptions {
  workspace: string;
  dataDir: string;
  /** 이 앱의 포트. 검증 명령이 앱에 승인이나 연결 요청을 보내지 못하게 막는다 */
  ports?: number[];
  /** 의존성을 받는 준비 명령만 외부 네트워크를 쓴다 */
  network?: boolean;
  /** 기본으로 막는 곳 외에 더 막을 폴더의 전체 경로 */
  privateFolders?: string[];
  home?: string;
}

/**
 * 준비·검증 명령용 샌드박스 규칙. 뒤에 적은 규칙이 앞의 규칙을 이긴다.
 * Claude가 방금 쓴 코드를 사용자 권한으로 실행하므로 외부 네트워크, 비밀 파일, 작업 폴더 밖 쓰기를 막는다.
 */
export function sandboxProfile({ workspace, dataDir, ports = [], network = false, privateFolders = [], home = homedir() }: SandboxOptions): string {
  const secrets = ['.ssh', '.aws', '.gnupg', '.claude', '.config/gh', '.docker', 'Library/Keychains'];
  const secretFiles = ['.zshrc', '.zprofile', '.zshenv', '.bash_profile', '.netrc', '.npmrc', '.claude.json', '.git-credentials'];
  const caches = ['.gradle', '.m2', '.cache', '.local/share/pnpm', '.local/state/pnpm', 'Library/Caches', 'Library/pnpm'];
  // 캐시 폴더에 있지만 고치면 다음 빌드 때 샌드박스 밖에서도 실행되는 파일
  const buildHooks = ['.gradle/init.d', '.gradle/init.gradle', '.gradle/init.gradle.kts', '.gradle/gradle.properties', '.m2/settings.xml'];
  // 샌드박스 밖에서 다른 프로그램을 띄우거나 키체인을 읽는 도구
  const escapes = ['/usr/bin/security', '/usr/bin/open', '/bin/launchctl', '/usr/bin/osascript'];
  const root = real(workspace);
  const work = escape(join(home, 'Desktop/work'));
  return [
    '(version 1)',
    '(allow default)',
    ...(network
      ? []
      : ['(deny network-outbound (remote ip "*:*"))', '(allow network-outbound (remote ip "localhost:*"))', '(allow network-outbound (remote unix-socket))']),
    ...ports.map((port) => `(deny network-outbound (remote ip "localhost:${port}"))`),
    // Docker에 접속하면 컨테이너로 샌드박스 밖 파일을 읽고 쓸 수 있다.
    `(deny network-outbound (remote unix-socket (path-regex #"docker(\\.raw)?\\.sock$")))`,
    `(deny process-exec ${escapes.map((path) => `(literal ${quote(path)})`).join(' ')})`,
    '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.coreservices.launchservicesd"))',
    '(deny appleevent-send)',
    `(deny file-read* ${[...secrets.map((path) => join(home, path)), ...privateFolders].map((path) => `(subpath ${quote(path)})`).join(' ')})`,
    `(deny file-read* ${secretFiles.map((path) => `(literal ${quote(join(home, path))})`).join(' ')})`,
    `(deny file-read* (literal ${quote(join(dataDir, 'settings.json'))}) (subpath ${quote(join(dataDir, 'runs'))}))`,
    `(deny file-read* (regex #"^${work}/(.*/)?[^/]*\\.env(\\.[^/]*)?$") (regex #"^${work}/(.*/)?application-[^/]*(prod|real)[^/]*$"))`,
    '(deny file-write*)',
    `(allow file-write* ${[root, dirname(real(tmpdir())), '/private/tmp', '/dev', ...caches.map((path) => join(home, path))]
      .map((path) => `(subpath ${quote(path)})`)
      .join(' ')})`,
    `(deny file-write* ${buildHooks.map((path) => `(subpath ${quote(join(home, path))})`).join(' ')})`,
    // git 연결 파일을 바꾸면 앱이 실행하는 git이 다른 저장소를 건드리게 된다.
    `(deny file-write* (regex #"^${escape(root)}/[^/]+/\\.git$"))`,
    // 원본 폴더에서 검증할 때 저장소의 설정과 hook을 바꾸지 못하게 한다.
    `(deny file-write* (subpath ${quote(join(root, '.git'))}))`,
  ].join('\n');
}
