import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { RepoConfig, Settings } from './types.ts';

export const DEFAULT_SETTINGS: Settings = {
  port: 4730,
  jira: {
    email: '',
    cloudId: '',
    siteUrl: '',
    jql: 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC',
  },
  models: { analyze: 'sonnet', plan: 'sonnet', implement: 'sonnet', verify: '', review: 'sonnet' },
  efforts: { analyze: '', plan: '', implement: '', verify: '', review: '' },
  advisors: [],
  autoAdvise: false,
  together: { analyze: [], review: [] },
  agents: [],
  flow: 'fixed',
  usageStopAt: 0.95,
  maxFixAttempts: 2,
  timeouts: { stageMinutes: 40, idleMinutes: 10, commandMinutes: 20 },
  runtimeEnv: '',
  reposFile: '',
  folder: '',
  recentFolders: [],
  privateFiles: [],
  privateFolders: [],
};

export function expandHome(path: string): string {
  return path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
}

/** 저장소 설정을 읽는다. 빠진 값이 있으면 어떤 저장소의 무엇이 문제인지 알려주며 실패한다. */
export function parseRepos(raw: unknown, configDir: string): RepoConfig[] {
  if (!Array.isArray(raw)) throw new Error('repos.json은 배열이어야 합니다.');
  const seen = new Set<string>();
  return raw.map((entry) => {
    const id = String(entry?.id ?? '');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) throw new Error(`저장소 id가 올바르지 않습니다: "${id}"`);
    if (seen.has(id)) throw new Error(`저장소 id가 겹칩니다: ${id}`);
    seen.add(id);
    const list = (name: string): string[] => {
      const value = entry[name] ?? [];
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
        throw new Error(`${id}: ${name}은(는) 문자열 배열이어야 합니다.`);
      }
      return value;
    };
    const absolute = (path: string) => {
      const expanded = expandHome(path);
      return isAbsolute(expanded) ? expanded : resolve(configDir, expanded);
    };
    if (!entry.path) throw new Error(`${id}: path가 비어 있습니다.`);
    if (!entry.trunk) throw new Error(`${id}: trunk(기준 브랜치)가 비어 있습니다. 자동으로 추측하지 않습니다.`);
    const verify = list('verify');
    if (verify.length === 0 && !entry.noVerifyReason) {
      throw new Error(`${id}: verify가 비어 있으면 noVerifyReason에 이유를 적어야 합니다.`);
    }
    const commitMode = entry.commitMode ?? 'auto';
    if (commitMode !== 'auto' && commitMode !== 'manual') {
      throw new Error(`${id}: commitMode는 auto 또는 manual이어야 합니다.`);
    }
    return {
      id,
      path: absolute(entry.path),
      trunk: String(entry.trunk),
      description: String(entry.description ?? ''),
      hints: list('hints'),
      rules: list('rules').map(absolute),
      prepare: list('prepare'),
      warmup: list('warmup'),
      verify,
      format: list('format'),
      commitMode,
      commitStyle: String(entry.commitStyle ?? ''),
      noVerifyReason: entry.noVerifyReason ? String(entry.noVerifyReason) : undefined,
      moduleVerify: entry.moduleVerify ?? {},
      modulePattern: entry.modulePattern ? String(entry.modulePattern) : undefined,
    };
  });
}

function readJson(file: string): any {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`설정 파일의 형식이 잘못됐습니다: ${file}\n${(error as Error).message}`);
  }
}

export function loadRepos(file: string): RepoConfig[] {
  const repos = parseRepos(readJson(file), dirname(file));
  for (const repo of repos) {
    const git = statSync(join(repo.path, '.git'), { throwIfNoEntry: false });
    if (!git) throw new Error(`${repo.id}: git 저장소가 없습니다 (${repo.path})`);
    if (!git.isDirectory()) throw new Error(`${repo.id}: worktree나 submodule이 아닌 원본 저장소 폴더를 적어주세요 (${repo.path})`);
  }
  return repos;
}

export function loadSettings(dataDir: string): Settings {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, 'settings.json');
  if (!existsSync(file)) {
    writeFileSync(file, JSON.stringify(DEFAULT_SETTINGS, null, 2) + '\n', { mode: 0o600 });
    return structuredClone(DEFAULT_SETTINGS);
  }
  const saved = readJson(file);
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    jira: { ...DEFAULT_SETTINGS.jira, ...saved.jira },
    models: { ...DEFAULT_SETTINGS.models, ...saved.models },
    efforts: { ...DEFAULT_SETTINGS.efforts, ...saved.efforts },
    timeouts: { ...DEFAULT_SETTINGS.timeouts, ...saved.timeouts },
    together: { ...DEFAULT_SETTINGS.together, ...saved.together },
  };
}

/** 바꾼 값만 고치고 사용자가 적어 둔 나머지 설정은 그대로 둔다. */
export function saveSettings(dataDir: string, changes: Partial<Settings>): void {
  loadSettings(dataDir);
  const file = join(dataDir, 'settings.json');
  writeFileSync(`${file}.tmp`, JSON.stringify({ ...readJson(file), ...changes }, null, 2) + '\n', { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}
