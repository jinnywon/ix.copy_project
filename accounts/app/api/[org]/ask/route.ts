import { NextResponse } from "next/server";
import { headers } from "next/headers";
import Anthropic from "@anthropic-ai/sdk";
import { parseOrg } from "@/lib/orgs";
import { currentUser } from "@/lib/identity";
import { ask, type ChatTurn } from "@/lib/assistant";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_QUESTION = 2000;
const MAX_HISTORY = 12; // last 6 exchanges
const LIMIT = 30; // questions per person per 10 minutes
const recent = new Map<string, number[]>();

function rateLimited(email: string): boolean {
  const now = Date.now();
  const times = (recent.get(email) ?? []).filter((t) => now - t < 600_000);
  times.push(now);
  recent.set(email, times);
  return times.length > LIMIT;
}

// POST /api/[org]/ask { question, history: [{role, text}] } -> { answer, proposals }
// Read-only for everyone; Accounts staff additionally get payroll totals and bulk-rename *proposals*.
export async function POST(request: Request, ctx: RouteContext<"/api/[org]/ask">) {
  const user = currentUser(await headers());
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const org = parseOrg((await ctx.params).org);
  if (!org) return NextResponse.json({ error: "Unknown org" }, { status: 404 });
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: "Ask AI is not set up yet (ANTHROPIC_API_KEY missing)" }, { status: 503 });
  }

  const body = (await request.json().catch(() => ({}))) as { question?: unknown; history?: unknown };
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) return NextResponse.json({ error: "Type a question" }, { status: 400 });
  if (question.length > MAX_QUESTION) return NextResponse.json({ error: "Question is too long" }, { status: 400 });

  const history: ChatTurn[] = (Array.isArray(body.history) ? body.history : [])
    .filter((t): t is ChatTurn =>
      !!t && typeof t === "object" && (t.role === "user" || t.role === "assistant") && typeof t.text === "string" && t.text.length > 0)
    .slice(-MAX_HISTORY)
    .map((t) => ({ role: t.role, text: t.text.slice(0, 8000) }));
  // Conversation must start with the user.
  while (history.length && history[0].role !== "user") history.shift();

  if (rateLimited(user.email)) {
    return NextResponse.json({ error: "Too many questions — wait a few minutes" }, { status: 429 });
  }

  try {
    const result = await ask(org, user, history, question);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "The AI service is busy — try again in a minute" }, { status: 429 });
    }
    if (err instanceof Anthropic.AuthenticationError) {
      console.error("Anthropic auth failed — check ANTHROPIC_API_KEY");
      return NextResponse.json({ error: "Ask AI is misconfigured (API key rejected)" }, { status: 503 });
    }
    if (err instanceof Anthropic.APIError) {
      console.error("Anthropic API error", err.status, err.message);
      return NextResponse.json({ error: `AI service error (${err.status ?? "network"})` }, { status: 502 });
    }
    console.error(err);
    return NextResponse.json({ error: "Unexpected server error" }, { status: 500 });
  }
}
