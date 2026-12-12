import { headers } from "next/headers";
import { authMode, currentUser } from "@/lib/identity";
import { signBarKey } from "@/lib/bar-key";

export const dynamic = "force-dynamic";

// GET /accounts/bar-key — the XERO bar's "Connect ix" window (owner, 25 Oct 2026). Signed-in staff get a key for the
// bar (lib/bar-key.ts); the page passes it to the Xero tab that opened it and closes. Personal Microsoft sign-in only.
export async function GET(request: Request) {
  const user = currentUser(await headers());
  const key = user && authMode() === "azure" ? signBarKey(user.email) : null;
  // ?json=1 — the XERO bar loader on ix pages fetches the key itself and keeps it (no window needed)
  if (new URL(request.url).searchParams.get("json") === "1")
    return Response.json(key ? { key } : { error: "Not signed in" }, { status: key ? 200 : 401, headers: { "Cache-Control": "no-store" } });
  const page = (body: string, status = 200) =>
    new Response(
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Connect XERO bar</title><meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<style>body{font-family:Arial,sans-serif;padding:24px;color:#222}code{word-break:break-all;background:#f3f3f3;padding:6px;display:block;margin:8px 0}button{padding:6px 14px}</style></head><body>${body}</body></html>`,
      { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
    );
  if (!key) return page("<h3>Sign in with your company Microsoft account first.</h3>", 401);
  const k = JSON.stringify(key);
  return page(
    `<h3 id="h">Connecting the XERO bar…</h3><p id="p"></p>` +
      `<script>var k=${k};var sent=false;try{if(window.opener){window.opener.postMessage({xbarKey:k},"https://go.xero.com");sent=true;}}catch(e){}` +
      `if(sent){document.getElementById("h").textContent="Connected. You can close this window.";setTimeout(function(){window.close();},400);}` +
      `else{document.getElementById("h").textContent="Copy this key into the XERO bar (Rec Auto OK → Paste key):";` +
      `var c=document.createElement("code");c.textContent=k;document.body.appendChild(c);var b=document.createElement("button");b.textContent="Copy";` +
      `b.onclick=function(){navigator.clipboard.writeText(k);b.textContent="Copied";};document.body.appendChild(b);}</script>`,
  );
}
