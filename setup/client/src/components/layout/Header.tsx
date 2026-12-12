import { Link, useLocation } from "wouter";
import { cn } from "@/lib/utils";

// 같은 주소의 /compare 는 서버(server/index.ts)가 비교 앱(Streamlit)으로 넘긴다.
const COMPARE_URL = (import.meta.env.VITE_COMPARE_URL as string | undefined) || "/compare/";

interface ModeStatus {
  id: string;
  title: string;
  fullTitle?: string;
  color: string;
  connected: boolean;
  orgName?: string;
}

interface HeaderProps {
  isConnected: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  orgName?: string;
  appTitle?: string;
  selectedMode?: string;
  modes?: ModeStatus[];
  onModeChange?: (mode: string) => void;
}

const MODE_COLORS: Record<string, { badge: string; ring: string; btn: string; btnActive: string }> = {
  TCCS: {
    badge: "bg-green-100 text-green-700",
    ring: "ring-green-400",
    btn: "hover:bg-green-50 hover:text-green-700 border-transparent",
    btnActive: "bg-green-100 text-green-700 border-green-300",
  },
  TPM: {
    badge: "bg-purple-100 text-purple-700",
    ring: "ring-purple-400",
    btn: "hover:bg-purple-50 hover:text-purple-700 border-transparent",
    btnActive: "bg-purple-100 text-purple-700 border-purple-300",
  },
  SOR: {
    badge: "bg-blue-100 text-blue-700",
    ring: "ring-blue-400",
    btn: "hover:bg-blue-50 hover:text-blue-700 border-transparent",
    btnActive: "bg-blue-100 text-blue-700 border-blue-300",
  },
  TF: {
    badge: "bg-orange-100 text-orange-700",
    ring: "ring-orange-400",
    btn: "hover:bg-orange-50 hover:text-orange-700 border-transparent",
    btnActive: "bg-orange-100 text-orange-700 border-orange-300",
  },
};

export function Header({
  isConnected,
  onConnect,
  onDisconnect,
  orgName,
  selectedMode = "TCCS",
  modes = [],
  onModeChange,
}: HeaderProps) {
  const [location] = useLocation();

  const nav = (href: string, label: string, on: boolean, testId: string, spa = false) => {
    const cls = cn(
      "px-3 py-[5px] rounded-lg border text-[13px] font-semibold no-underline",
      on ? "bg-[#e8f6fd] text-[#0a7ab8] border-[#bfe6f8]" : "text-[#555] border-border hover:bg-secondary hover:text-[#111]",
    );
    return spa ? (
      <Link href={href} className={cls} data-testid={testId}>{label}</Link>
    ) : (
      <a href={href} className={cls} data-testid={testId}>{label}</a>
    );
  };

  // Same header as the Accounts app (xero-accounts/app/page.tsx): no blur, no sticky glass.
  return (
    <header className="max-w-[1200px] mx-auto w-full px-4 pt-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-4 flex-wrap min-w-0">
          <h1 className="text-[20px] font-bold m-0">Timeless</h1>
          <nav className="flex gap-1.5 min-w-0 overflow-x-auto whitespace-nowrap">
            {nav(COMPARE_URL, "Invoice Review", false, "nav-compare")}
            {nav("/setup", "Xero-Setup", location === "/setup", "nav-home", true)}
            {nav("/extra", "Extra-Xero", location === "/extra", "nav-extras", true)}
            <a href="/accounts/skills" className="px-3 py-[5px] rounded-lg border text-[13px] font-semibold no-underline text-[#555] skills-link" data-testid="nav-skills"><span className="sk-star">★</span><span className="sk-txt">Skills</span><span className="sk-star2">✦</span></a>
            {nav("/accounts", "Accounts", false, "nav-accounts")}
            {nav("/accounts/outstanding", "Outstanding payments", false, "nav-outstanding")}
            {nav("/xero-app", "Apps", false, "nav-xero-app")}
            {nav("/accounts/info", "Information", false, "nav-info")}
          </nav>
        </div>
        <a href="/.auth/logout" className="px-2.5 py-1.5 rounded-md border border-border bg-white text-[14px] no-underline text-foreground">Sign out</a>
      </div>
      {modes.length > 0 && (
        <div className="flex items-center gap-2 mt-4 flex-wrap">
          {modes.map((m) => {
            const on = m.id === selectedMode;
            return (
              <button
                key={m.id}
                onClick={() => onModeChange?.(m.id)}
                className={cn(
                  "text-left rounded-lg border bg-white px-3.5 py-2.5 min-w-[120px]",
                  on ? "border-primary ring-2 ring-primary/25" : "border-border hover:border-primary/50",
                )}
                title={m.connected ? `Connected to ${m.orgName}` : "Not connected"}
              >
                <strong className="block text-[16px]">{m.id}</strong>
                <small className="text-muted-foreground text-[12px]">
                  {m.connected ? (m.orgName ?? "Connected") : "Not connected"}
                </small>
              </button>
            );
          })}
        </div>
      )}
    </header>
  );
}
