/**
 * server/storage.ts
 *
 * Xero 토큰 저장소 (파일 기반). Replit 에서는 PostgreSQL 이었지만 저장하는 것이
 * 조직(mode)별 토큰 한 줄뿐이라 JSON 파일 하나로 바꿨다.
 *
 *  - 위치: DATA_DIR 환경변수, 없으면 Azure App Service 의 /home/data/xero-setup
 *    (재배포·재시작 후에도 남음), 로컬은 ./data (git 제외)
 *  - 토큰은 조직(mode: SOR/TF/TCCS/TPM)별로 따로 저장되고 서로 지우지 않는다.
 *    (예전 서버 시작 코드의 "가장 최근 토큰 하나만 남기고 삭제" 는 제거됨)
 *  - 쓰기는 임시 파일 → rename 으로 원자적으로 하고, 한 번에 하나씩 직렬화한다.
 *  - 토큰 값은 절대 로그로 내보내지 않는다.
 */
import fs from "fs";
import path from "path";
import type { XeroToken, InsertXeroToken } from "@shared/schema";

export interface IStorage {
  getTokenByUserId(xeroUserId: string): Promise<XeroToken | undefined>;
  getFirstToken(): Promise<XeroToken | undefined>;
  listTokens(): Promise<XeroToken[]>;
  upsertToken(token: InsertXeroToken): Promise<XeroToken>;
  updateToken(xeroUserId: string, updates: Partial<InsertXeroToken>): Promise<XeroToken | undefined>;
  deleteToken(xeroUserId: string): Promise<void>;
  deleteAllTokens(): Promise<void>;
}

export function dataDir(): string {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  if (process.env.WEBSITE_SITE_NAME && fs.existsSync("/home")) return "/home/data/xero-setup";
  return path.resolve(process.cwd(), "data");
}

type TokenFile = { nextId: number; tokens: XeroToken[] };

const nowSec = () => Math.floor(Date.now() / 1000);

export class FileStorage implements IStorage {
  private file: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(file?: string) {
    this.file = file || path.join(dataDir(), "xero_tokens.json");
  }

  private read(): TokenFile {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return { nextId: Number(parsed.nextId) || 1, tokens: Array.isArray(parsed.tokens) ? parsed.tokens : [] };
    } catch {
      return { nextId: 1, tokens: [] };
    }
  }

  private write(data: TokenFile): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  /** 읽기-수정-쓰기를 직렬화 (동시 refresh 가 서로 덮어쓰지 않게). */
  private mutate<T>(fn: (data: TokenFile) => T): Promise<T> {
    const run = this.queue.then(() => {
      const data = this.read();
      const result = fn(data);
      this.write(data);
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  async getTokenByUserId(xeroUserId: string): Promise<XeroToken | undefined> {
    await this.queue;
    return this.read().tokens.find((t) => t.xeroUserId === xeroUserId);
  }

  async getFirstToken(): Promise<XeroToken | undefined> {
    await this.queue;
    return this.read().tokens[0];
  }

  async listTokens(): Promise<XeroToken[]> {
    await this.queue;
    return this.read().tokens;
  }

  upsertToken(token: InsertXeroToken): Promise<XeroToken> {
    return this.mutate((data) => {
      const existing = data.tokens.find((t) => t.xeroUserId === token.xeroUserId);
      if (existing) {
        existing.accessToken = token.accessToken;
        existing.refreshToken = token.refreshToken;
        existing.expiresAt = token.expiresAt;
        existing.tenantId = token.tenantId;
        existing.tenantName = token.tenantName ?? null;
        if (token.xeroUserEmail !== undefined) existing.xeroUserEmail = token.xeroUserEmail ?? null;
        existing.updatedAt = nowSec();
        return existing;
      }
      const created: XeroToken = {
        id: data.nextId++,
        xeroUserId: token.xeroUserId,
        xeroUserEmail: token.xeroUserEmail ?? null,
        accessToken: token.accessToken,
        refreshToken: token.refreshToken,
        tenantId: token.tenantId,
        tenantName: token.tenantName ?? null,
        expiresAt: token.expiresAt,
        createdAt: nowSec(),
        updatedAt: nowSec(),
      };
      data.tokens.push(created);
      return created;
    });
  }

  updateToken(xeroUserId: string, updates: Partial<InsertXeroToken>): Promise<XeroToken | undefined> {
    return this.mutate((data) => {
      const existing = data.tokens.find((t) => t.xeroUserId === xeroUserId);
      if (!existing) return undefined;
      Object.assign(existing, updates, { updatedAt: nowSec() });
      return existing;
    });
  }

  async deleteToken(xeroUserId: string): Promise<void> {
    await this.mutate((data) => {
      data.tokens = data.tokens.filter((t) => t.xeroUserId !== xeroUserId);
    });
  }

  async deleteAllTokens(): Promise<void> {
    await this.mutate((data) => {
      data.tokens = [];
    });
  }
}

export const storage: IStorage = new FileStorage();
