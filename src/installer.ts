import { execFile } from 'node:child_process';
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { INSTALLED, ROOT } from './installed.ts';

/** 다른 Mac에 설치할 수 있는 dmg를 만든다. 대화, 토큰, 저장소 목록은 앱 폴더 밖에 있어 들어가지 않는다. */

const NAME = '데스크 크루';
/** 저장소에서 앱에 담는 것. config는 이 Mac의 저장소 경로라 담지 않는다 */
const PARTS = ['src', 'public', 'agents', 'package.json'];
export const VERSION: string = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

export class InstallerError extends Error {}

function run(command: string, args: string[], failure: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 180_000, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new InstallerError(`${failure} ${(stderr || error.message).trim().slice(-300)}`));
      else resolve(stdout);
    });
  });
}

const INFO: Record<string, string | boolean> = {
  CFBundleName: NAME,
  CFBundleDisplayName: NAME,
  CFBundleIdentifier: 'local.desk-crew',
  CFBundleExecutable: 'DeskCrew',
  CFBundleIconFile: 'icon',
  CFBundlePackageType: 'APPL',
  CFBundleShortVersionString: VERSION,
  CFBundleVersion: VERSION,
  CFBundleDevelopmentRegion: 'ko',
  LSMinimumSystemVersion: '14.0',
  NSHighResolutionCapable: true,
  NSDesktopFolderUsageDescription: '고른 폴더의 파일을 읽고 고치는 데 씁니다.',
  NSDocumentsFolderUsageDescription: '고른 폴더의 파일을 읽고 고치는 데 씁니다.',
  NSDownloadsFolderUsageDescription: '고른 폴더의 파일을 고치고 설치 파일을 저장하는 데 씁니다.',
};

const plist = () => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${Object.entries(INFO).map(([key, value]) => `<key>${key}</key>${value === true ? '<true/>' : `<string>${value}</string>`}`).join('\n')}
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
`;

async function buildApp(app: string): Promise<void> {
  const contents = join(app, 'Contents');
  const programs = join(contents, 'MacOS');
  const resources = join(contents, 'Resources');
  mkdirSync(programs, { recursive: true });
  mkdirSync(join(resources, 'app'), { recursive: true });

  const libraries = await run('/usr/bin/otool', ['-L', process.execPath], 'Node를 확인하지 못했습니다.');
  const outside = libraries.split('\n').slice(1).map((line) => line.trim().split(' ')[0]).find((path) => path && !/^\/(System|usr\/lib)\//.test(path));
  if (outside) throw new InstallerError(`지금 쓰는 Node는 다른 Mac에서 돌지 않습니다(${basename(outside)}가 따로 필요합니다). nodejs.org에서 받은 Node로 앱을 켜고 다시 만들어 주세요.`);
  copyFileSync(process.execPath, join(programs, 'node'));
  // Node를 나눠 줄 때는 사용 조건도 함께 넣어야 한다.
  const license = join(dirname(dirname(process.execPath)), 'LICENSE');
  if (existsSync(license)) copyFileSync(license, join(resources, 'Node-LICENSE.txt'));

  await run('/usr/bin/xcrun', ['swiftc', '-O', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`, join(ROOT, 'mac/main.swift'), '-o', join(programs, 'DeskCrew')],
    '앱 창을 만들지 못했습니다. 터미널에서 xcode-select --install을 실행했는지 확인해 주세요.');
  for (const part of PARTS) cpSync(join(ROOT, part), join(resources, 'app', part), { recursive: true, filter: (path) => !/^\.|\.tmp$/.test(basename(path)) });
  copyFileSync(join(ROOT, 'mac/icon.icns'), join(resources, 'icon.icns'));
  writeFileSync(join(contents, 'Info.plist'), plist());

  await run('/usr/bin/xattr', ['-cr', app], '앱 파일을 정리하지 못했습니다.');
  // 개발자 계정의 서명에는 이름이 들어가고 배포용도 아니라서 이름 없는 서명을 쓴다.
  await run('/usr/bin/codesign', ['--force', '--sign', '-', app], '앱에 서명하지 못했습니다.');
}

/** 같은 이름이 있으면 덮어쓰지 않고 번호를 붙인다. */
function place(from: string, folder: string): string {
  mkdirSync(folder, { recursive: true });
  for (let number = 1; ; number += 1) {
    const file = join(folder, `desk-crew-${VERSION}${number > 1 ? ` (${number})` : ''}.dmg`);
    try {
      copyFileSync(from, file, constants.COPYFILE_EXCL);
      return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw new InstallerError(`${folder}에 저장하지 못했습니다. ${(error as Error).message}`);
    }
  }
}

async function make(folder: string): Promise<{ file: string; size: number }> {
  const work = mkdtempSync(join(tmpdir(), 'desk-crew-dmg-'));
  try {
    const disk = join(work, 'disk');
    const app = join(disk, `${NAME}.app`);
    mkdirSync(disk);
    // 설치한 앱에서는 자신을 그대로 담는다. 만드는 도구가 없는 Mac에서도 된다.
    if (INSTALLED) await run('/usr/bin/ditto', ['--noqtn', INSTALLED, app], '앱을 복사하지 못했습니다.');
    else await buildApp(app);
    await run('/usr/bin/codesign', ['--verify', '--strict', app], '앱의 서명이 맞지 않습니다.');
    symlinkSync('/Applications', join(disk, 'Applications'));
    const image = join(work, 'image.dmg');
    await run('/usr/bin/hdiutil', ['create', '-quiet', '-volname', NAME, '-srcfolder', disk, '-fs', 'HFS+', '-format', 'ULFO', image], 'dmg를 만들지 못했습니다.');
    const file = place(image, folder);
    return { file, size: statSync(file).size };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

let making: Promise<{ file: string; size: number }> | undefined;

/** 만드는 중에 다시 부르면 같은 결과를 돌려준다. */
export function makeInstaller(folder = join(homedir(), 'Downloads')): Promise<{ file: string; size: number }> {
  making ??= make(folder).finally(() => { making = undefined; });
  return making;
}
