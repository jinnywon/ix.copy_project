import { NextResponse } from "next/server";
import { SESSION_COOKIE, SESSION_DAYS, createSession, passwordMatches } from "@/lib/session";
import { BASE_PATH } from "@/lib/base";

export async function POST(request: Request) {
  const form = await request.formData();
  const password = String(form.get("password") ?? "");
  const secret = process.env.SESSION_SECRET ?? "";

  if (!secret || !(await passwordMatches(password, process.env.APP_PASSWORD ?? ""))) {
    return NextResponse.redirect(new URL(`${BASE_PATH}/login?error=1`, request.url), 303);
  }

  const res = NextResponse.redirect(new URL(`${BASE_PATH}/`, request.url), 303);
  res.cookies.set(SESSION_COOKIE, await createSession(secret), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
  return res;
}
