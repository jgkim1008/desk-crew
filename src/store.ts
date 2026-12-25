import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import type { Activity, Run } from './types.ts';

/** 실행 기록을 디스크에 남긴다. 'run'과 'activity' 이벤트로 화면에 알린다. */
export class Store extends EventEmitter {
  readonly dir: string;
  private readonly runs = new Map<string, Run>();

  constructor(dataDir: string) {
    super();
    this.setMaxListeners(0);
    this.dir = join(dataDir, 'runs');
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    for (const id of readdirSync(this.dir)) {
      const file = join(this.dir, id, 'run.json');
      if (!existsSync(file)) continue;
      try {
        this.runs.set(id, JSON.parse(readFileSync(file, 'utf8')));
      } catch (error) {
        console.error(`실행 기록을 읽지 못해 건너뜁니다: ${file} (${(error as Error).message})`);
      }
    }
  }

  all(): Run[] {
    return [...this.runs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id: string): Run | undefined {
    return this.runs.get(id);
  }

  runDir(id: string): string {
    return join(this.dir, id);
  }

  save(run: Run): void {
    run.updatedAt = new Date().toISOString();
    this.runs.set(run.id, run);
    const dir = this.runDir(run.id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // 쓰는 도중 꺼져도 이전 기록이 깨지지 않도록 임시 파일을 거친다.
    const temporary = join(dir, 'run.json.tmp');
    writeFileSync(temporary, JSON.stringify(run, null, 2), { mode: 0o600 });
    renameSync(temporary, join(dir, 'run.json'));
    this.emit('run', run);
  }

  log(run: Run, kind: Activity['kind'], text: string): void {
    const activity: Activity = {
      at: new Date().toISOString(),
      runId: run.id,
      stage: run.stage,
      kind,
      text: text.slice(0, 500),
    };
    mkdirSync(this.runDir(run.id), { recursive: true, mode: 0o700 });
    appendFileSync(join(this.runDir(run.id), 'events.jsonl'), JSON.stringify(activity) + '\n', { mode: 0o600 });
    this.emit('activity', activity);
  }

  activities(id: string, limit = 400): Activity[] {
    const file = join(this.runDir(id), 'events.jsonl');
    if (!existsSync(file)) return [];
    const lines = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-limit).flatMap((line) => {
      try {
        return [JSON.parse(line) as Activity];
      } catch {
        return [];
      }
    });
  }
}
