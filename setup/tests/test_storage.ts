/**
 * 파일 기반 토큰 저장소 테스트. 임시 폴더만 쓰고 네트워크/실제 토큰은 건드리지 않는다.
 * Run: npx tsx tests/test_storage.ts
 */
import fs from "fs";
import os from "os";
import path from "path";
import { FileStorage } from "../server/storage";

let passed = 0;
function ok(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
  passed++;
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xero-setup-storage-"));
  const file = path.join(dir, "sub", "xero_tokens.json");
  const s = new FileStorage(file);

  ok((await s.getTokenByUserId("SOR")) === undefined, "empty store returns undefined");

  const sor = await s.upsertToken({ xeroUserId: "SOR", accessToken: "a1", refreshToken: "r1", tenantId: "t-sor", tenantName: "SOR Services Pty Ltd", expiresAt: 100 });
  const tf = await s.upsertToken({ xeroUserId: "TF", accessToken: "a2", refreshToken: "r2", tenantId: "t-tf", tenantName: "TeamForce Sydney Pty Ltd", expiresAt: 200 });
  ok(sor.id === 1 && tf.id === 2, "ids increment");
  ok(fs.existsSync(file), "file created (nested dir)");

  // 조직별 토큰은 서로 독립: TF 를 갱신/삭제해도 SOR 은 그대로
  await s.updateToken("TF", { accessToken: "a2b", refreshToken: "r2b", expiresAt: 300 });
  const sor2 = await s.getTokenByUserId("SOR");
  const tf2 = await s.getTokenByUserId("TF");
  ok(sor2?.refreshToken === "r1" && tf2?.refreshToken === "r2b" && tf2?.expiresAt === 300, "update touches only its own mode");
  ok(tf2?.tenantId === "t-tf", "partial update keeps other fields");

  // upsert 는 같은 모드를 덮어쓰고 id 는 유지
  const sor3 = await s.upsertToken({ xeroUserId: "SOR", accessToken: "a9", refreshToken: "r9", tenantId: "t-sor", tenantName: "SOR Services Pty Ltd", expiresAt: 900 });
  ok(sor3.id === 1 && sor3.refreshToken === "r9", "upsert overwrites same mode, keeps id");

  // 동시 갱신이 서로 덮어쓰지 않는다 (직렬화)
  await Promise.all([
    s.updateToken("SOR", { accessToken: "p1" }),
    s.updateToken("TF", { accessToken: "p2" }),
    s.upsertToken({ xeroUserId: "TPM", accessToken: "a3", refreshToken: "r3", tenantId: "t-tpm", expiresAt: 1 }),
  ]);
  const again = new FileStorage(file);       // 새 인스턴스 = 재시작 후
  ok((await again.getTokenByUserId("SOR"))?.accessToken === "p1", "concurrent write 1 persisted");
  ok((await again.getTokenByUserId("TF"))?.accessToken === "p2", "concurrent write 2 persisted");
  ok((await again.getTokenByUserId("TPM"))?.refreshToken === "r3", "concurrent insert persisted across restart");

  await again.deleteToken("TF");
  ok((await again.getTokenByUserId("TF")) === undefined && (await again.getTokenByUserId("SOR")) !== undefined, "delete removes only that mode");

  // 깨진 파일이어도 서버가 죽지 않는다
  fs.writeFileSync(file, "{not json");
  ok((await new FileStorage(file).getFirstToken()) === undefined, "corrupt file is treated as empty");

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`storage: ${passed} assertions passed`);
})();
