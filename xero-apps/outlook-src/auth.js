// Microsoft ID 플랫폼 — 디바이스 코드 로그인 + 토큰 자동 갱신 (외부 라이브러리 없음)
// config.json의 tenant: 개인 계정은 "consumers", 회사 계정은 테넌트 도메인(예: "timelesscommercial.com.au")
const fs = require('fs');
const path = require('path');

const TOKEN_FILE = path.join(__dirname, '..', 'tokens.json');
const SCOPE = 'offline_access User.Read Mail.ReadWrite Mail.ReadWrite.Shared';

let AUTH_TENANT = 'consumers';
function setTenant(tenant) {
  if (tenant) AUTH_TENANT = tenant;
}
function authBase(tenant) { return `https://login.microsoftonline.com/${tenant}/oauth2/v2.0`; }
// Staff on another Microsoft 365 (TeamForce, 2026-10-19) could not log in: the device-code login went to
// the Timeless tenant and their account "does not exist in tenant". A work account logs in through the
// shared "organizations" authority first; if the app registration turns out to be single-tenant
// (AADSTS50194) the configured tenant is used as before. The authority that worked is kept in
// tokens.json so the refresh goes to the same place.
function loginAuthorities() {
  if (AUTH_TENANT === 'consumers' || AUTH_TENANT === 'common' || AUTH_TENANT === 'organizations') return [AUTH_TENANT];
  return ['organizations', AUTH_TENANT];
}

function loadTokens() {
  try { return JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')); } catch (e) { return null; }
}
function saveTokens(t) {
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(t, null, 2));
}

async function tokenRequest(params, tenant) {
  const res = await fetch(authBase(tenant || AUTH_TENANT) + '/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  return { ok: res.ok, data: await res.json() };
}

// 최초 1회: 디바이스 코드 로그인 (화면의 코드를 microsoft.com/devicelogin 에 입력)
async function login(clientId) {
  let dc = null, authority = AUTH_TENANT;
  for (const tenant of loginAuthorities()) {
    const res = await fetch(authBase(tenant) + '/devicecode', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, scope: SCOPE }).toString(),
    });
    const d = await res.json();
    if (d.device_code) { dc = d; authority = tenant; break; }
    // AADSTS50194: the app is single-tenant, so the shared authority is refused -> try the configured tenant
    if (!/50194/.test(String(d.error_description || d.error || ''))) throw new Error('디바이스 코드 발급 실패: ' + JSON.stringify(d));
  }
  if (!dc) throw new Error('디바이스 코드 발급 실패');
  console.log('\n════════════════════════════════════════════════');
  console.log(dc.message); // "To sign in, use a web browser to open ... and enter the code ..."
  console.log('════════════════════════════════════════════════\n');
  const interval = (dc.interval || 5) * 1000;
  while (true) {
    await new Promise(r => setTimeout(r, interval));
    const { data } = await tokenRequest({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      client_id: clientId,
      device_code: dc.device_code,
    }, authority);
    if (data.access_token) {
      saveTokens({
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_at: Date.now() + (data.expires_in - 120) * 1000,
        authority,
      });
      console.log('✅ 로그인 성공 — 토큰이 tokens.json에 저장되었습니다.');
      return;
    }
    if (data.error === 'authorization_pending') continue;
    if (data.error === 'slow_down') { await new Promise(r => setTimeout(r, 5000)); continue; }
    throw new Error('로그인 실패: ' + (data.error_description || data.error));
  }
}

// 유효한 액세스 토큰 반환 (만료되면 refresh_token으로 자동 갱신)
async function getAccessToken(clientId) {
  let t = loadTokens();
  if (!t) throw new Error('로그인이 필요합니다. 먼저 실행하세요:  npm run login');
  if (Date.now() < t.expires_at) return t.access_token;
  const { ok, data } = await tokenRequest({
    grant_type: 'refresh_token',
    client_id: clientId,
    refresh_token: t.refresh_token,
    scope: SCOPE,
  }, t.authority);
  if (!ok || !data.access_token) {
    throw new Error('토큰 갱신 실패 — 다시 로그인하세요 (npm run login): ' + (data.error_description || JSON.stringify(data)));
  }
  saveTokens({
    access_token: data.access_token,
    refresh_token: data.refresh_token || t.refresh_token,
    expires_at: Date.now() + (data.expires_in - 120) * 1000,
    authority: t.authority,
  });
  return data.access_token;
}

module.exports = { login, getAccessToken, setTenant, loginAuthorities };
