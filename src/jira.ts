import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Settings, TicketMaterial, TicketRef } from './types.ts';

export const TICKET_KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const MAX_IMAGES = 10;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** 티켓을 읽는 곳. 실제 Jira와 연습용 티켓이 같은 모양을 쓴다. 쓰기 기능은 일부러 두지 않는다. */
export interface TicketSource {
  list(): Promise<TicketRef[]>;
  /** 티켓 번호 앞에 붙는 프로젝트 이름 */
  projects(): Promise<string[]>;
  updated(key: string): Promise<string>;
  load(key: string, imageDir: string): Promise<TicketMaterial>;
}

export class JiraError extends Error {}

/** Atlassian 문서 형식을 줄글로 바꾼다. 모르는 요소는 안쪽 글자만 남긴다. */
export function adfToText(node: any): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  const inside = () => (node.content ?? []).map(adfToText).join('');
  switch (node.type) {
    case 'text': {
      const link = node.marks?.find((mark: any) => mark.type === 'link')?.attrs?.href;
      return link && link !== node.text ? `${node.text} (${link})` : node.text;
    }
    case 'hardBreak':
      return '\n';
    case 'mention':
    case 'emoji':
      return node.attrs?.text ?? node.attrs?.shortName ?? '';
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard':
      return node.attrs?.url ?? '';
    case 'media':
      return `[첨부: ${node.attrs?.alt ?? node.attrs?.id ?? '파일'}]`;
    case 'listItem':
      return `- ${inside().trim()}\n`;
    case 'tableCell':
    case 'tableHeader':
      return `${inside().trim()} | `;
    case 'tableRow':
    case 'heading':
    case 'paragraph':
    case 'codeBlock':
    case 'mediaSingle':
    case 'mediaGroup':
      return `${inside()}\n`;
    default:
      return inside();
  }
}

export class Jira implements TicketSource {
  private readonly settings: Settings['jira'];
  private readonly token: () => Promise<string>;

  constructor(settings: Settings['jira'], token: () => Promise<string>) {
    this.settings = settings;
    this.token = token;
  }

  private async request(path: string): Promise<Response> {
    const { email, cloudId } = this.settings;
    const token = await this.token();
    if (!email || !cloudId || !token) throw new JiraError('Jira 연결 정보가 없습니다. 위쪽 메뉴의 "Jira 연결"을 눌러 연결해 주세요.');
    let response: Response;
    try {
      response = await fetch(`https://api.atlassian.com/ex/jira/${encodeURIComponent(cloudId)}${path}`, {
        headers: { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new JiraError(`Jira에 연결하지 못했습니다. (${(error as Error).message})`);
    }
    if (response.status === 401) throw new JiraError('Jira 토큰이 만료됐거나 올바르지 않습니다. 새로 발급해 주세요.');
    if (response.status === 403) throw new JiraError('Jira 토큰에 읽기 권한이 없습니다. read:jira-work 범위가 필요합니다.');
    if (response.status === 404) throw new JiraError('티켓을 찾을 수 없습니다.');
    if (!response.ok) throw new JiraError(`Jira가 오류를 돌려줬습니다. (HTTP ${response.status})`);
    return response;
  }

  private async json(path: string): Promise<any> {
    return (await this.request(path)).json();
  }

  private reference(issue: any): TicketRef {
    return {
      key: issue.key,
      summary: issue.fields.summary ?? '',
      status: issue.fields.status?.name ?? '',
      type: issue.fields.issuetype?.name ?? '',
      priority: issue.fields.priority?.name ?? '',
      updated: issue.fields.updated ?? '',
      url: this.settings.siteUrl ? `${this.settings.siteUrl.replace(/\/$/, '')}/browse/${issue.key}` : '',
    };
  }

  async list(): Promise<TicketRef[]> {
    const query = new URLSearchParams({
      jql: this.settings.jql,
      maxResults: '50',
      fields: 'summary,status,issuetype,priority,updated',
    });
    const data = await this.json(`/rest/api/3/search/jql?${query}`);
    return (data.issues ?? []).map((issue: any) => this.reference(issue));
  }

  async projects(): Promise<string[]> {
    const found: string[] = [];
    for (;;) {
      const page = await this.json(`/rest/api/3/project/search?startAt=${found.length}&maxResults=50`);
      found.push(...(page.values ?? []).map((project: any) => project.key));
      if (page.isLast !== false || !page.values?.length) return found;
    }
  }

  async updated(key: string): Promise<string> {
    return (await this.json(`/rest/api/3/issue/${key}?fields=updated`)).fields.updated;
  }

  async load(key: string, imageDir: string): Promise<TicketMaterial> {
    if (!TICKET_KEY.test(key)) throw new JiraError('티켓 번호 형식이 올바르지 않습니다.');
    const fields = 'summary,status,issuetype,priority,updated,description,reporter,parent,subtasks,issuelinks,attachment';
    const issue = await this.json(`/rest/api/3/issue/${key}?fields=${fields}`);
    const unreadable: string[] = [];

    const comments: TicketMaterial['comments'] = [];
    for (let startAt = 0; ; ) {
      const page = await this.json(`/rest/api/3/issue/${key}/comment?startAt=${startAt}&maxResults=100&orderBy=created`);
      for (const comment of page.comments ?? []) {
        comments.push({
          author: comment.author?.displayName ?? '',
          created: String(comment.created ?? '').slice(0, 16),
          body: adfToText(comment.body).trim(),
        });
      }
      startAt += page.comments?.length ?? 0;
      if (!page.comments?.length || startAt >= (page.total ?? 0)) break;
    }

    const links: { relation: string; key: string }[] = [];
    if (issue.fields.parent) links.push({ relation: '상위 이슈', key: issue.fields.parent.key });
    for (const item of issue.fields.subtasks ?? []) links.push({ relation: '하위 작업', key: item.key });
    for (const link of issue.fields.issuelinks ?? []) {
      const other = link.outwardIssue ?? link.inwardIssue;
      if (other) links.push({ relation: `연결 이슈(${link.outwardIssue ? link.type?.outward : link.type?.inward})`, key: other.key });
    }
    const related = (
      await Promise.all(
        links.slice(0, 10).map(async (link) => {
          try {
            const other = await this.json(`/rest/api/3/issue/${link.key}?fields=summary,description`);
            return { ...link, summary: other.fields.summary ?? '', description: adfToText(other.fields.description).trim().slice(0, 6000) };
          } catch (error) {
            unreadable.push(`${link.relation} ${link.key}: ${(error as Error).message}`);
            return undefined;
          }
        }),
      )
    ).filter((item) => item !== undefined);
    for (const link of links.slice(10)) unreadable.push(`${link.relation} ${link.key}: 연결 이슈가 많아 읽지 않았습니다`);

    const attachments: TicketMaterial['attachments'] = [];
    for (const file of issue.fields.attachment ?? []) {
      const entry: TicketMaterial['attachments'][number] = {
        id: String(file.id),
        name: String(file.filename),
        mimeType: String(file.mimeType),
        size: Number(file.size),
      };
      attachments.push(entry);
      const extension = IMAGE_TYPES[entry.mimeType];
      const images = attachments.filter((item) => item.localPath).length;
      if (!extension || entry.size > MAX_IMAGE_BYTES || images >= MAX_IMAGES || !/^\d+$/.test(entry.id)) {
        unreadable.push(`첨부 ${entry.name}`);
        continue;
      }
      try {
        const content = Buffer.from(await (await this.request(`/rest/api/3/attachment/content/${entry.id}`)).arrayBuffer());
        // 첨부 이름은 외부 입력이라 파일 이름으로 쓰지 않는다.
        const name = `image-${entry.id}.${extension}`;
        writeFileSync(join(imageDir, name), content, { mode: 0o600 });
        entry.localPath = `_ticket/${name}`;
      } catch (error) {
        unreadable.push(`첨부 ${entry.name}: ${(error as Error).message}`);
      }
    }

    try {
      for (const link of await this.json(`/rest/api/3/issue/${key}/remotelink`)) {
        unreadable.push(`연결된 문서 ${link.object?.title ?? ''} ${link.object?.url ?? ''}`.trim());
      }
    } catch (error) {
      unreadable.push(`연결된 문서 목록: ${(error as Error).message}`);
    }
    const description = adfToText(issue.fields.description).trim();
    const bodies = [description, ...comments.map((comment) => comment.body)].join('\n');
    for (const url of new Set(bodies.match(/https?:\/\/[^\s)>\]]+/g) ?? [])) {
      if (/figma\.com|\/wiki\/|docs\.google\.com|drive\.google\.com|youtu/.test(url)) unreadable.push(`본문의 링크 ${url}`);
    }
    return {
      ...this.reference(issue),
      description,
      reporter: issue.fields.reporter?.displayName ?? '',
      comments,
      related,
      attachments,
      unreadable,
    };
  }
}
