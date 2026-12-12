/**
 * shared/schema.ts
 *
 * Xero 토큰 타입. Replit 시절에는 Drizzle(PostgreSQL) 테이블 정의였지만, 지금은
 * 파일 저장소(server/storage.ts)라 순수 타입만 남겼다. 은퇴한 기능(issues, map_pins)의
 * 테이블 정의는 함께 제거했다 — 옛 Replit DB 의 데이터는 건드리지 않는다.
 */
export interface XeroToken {
  id: number;
  /** 조직 모드 키: "SOR" | "TF" | "TCCS" | "TPM" (조직별로 토큰을 따로 둔다) */
  xeroUserId: string;
  xeroUserEmail: string | null;
  accessToken: string;
  refreshToken: string;
  tenantId: string;
  tenantName: string | null;
  /** epoch seconds */
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
}

export type InsertXeroToken = {
  xeroUserId: string;
  xeroUserEmail?: string | null;
  accessToken: string;
  refreshToken: string;
  tenantId: string;
  tenantName?: string | null;
  expiresAt: number;
};
