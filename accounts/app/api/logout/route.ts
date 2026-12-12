import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/session";
import { BASE_PATH } from "@/lib/base";

export async function POST(request: Request) {
  const res = NextResponse.redirect(new URL(`${BASE_PATH}/login`, request.url), 303);
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
