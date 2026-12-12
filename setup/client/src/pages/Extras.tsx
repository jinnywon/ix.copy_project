import { useState, useCallback, useEffect } from "react";
import { apiFetch } from "@/lib/apiFetch";
import { Header } from "@/components/layout/Header";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { getAppConfig, getXeroStatus, getAllXeroStatuses, getXeroConnectUrl, disconnectXero, getSelectedMode, setSelectedMode } from "@/lib/api";
import { useDropzone } from "react-dropzone";
import { Upload, ExternalLink, ChevronDown, ChevronUp, AlertCircle, Loader2, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { AccountPickerDialog } from "@/components/AccountPickerDialog";

interface ExtraItem {
  date: string;
  type: string;
  description: string;
  amount: number;
}

interface SiteGroup {
  key: string;
  planType: string;
  spNumber: string;
  address: string;
  subName: string;
  items: ExtraItem[];
  total: number;
  customerName?: string;
}

interface XeroInvoice {
  id: string;
  contactName: string;
  contactId: string;
  reference: string;
  editUrl: string;
}

function siteKey(site: SiteGroup): string {
  return site.key || (site.spNumber ? `${site.planType || "SP"}${site.spNumber}` : site.address || "unknown");
}

// 0으로 시작하는 SP/DP번호는 유효하지 않음 (예: 0000, 0123)
function hasValidSpNumber(n: string) { return !!n && !/^0/.test(n); }

// 항상 "번지 + 도로명첫단어" 형식으로 검색: e.g. "600 Railway Pde Hurstville" → "600 Railway"
// TCCS/TPM: customerName이 있으면 고객명으로 검색
function buildSearchUrl(_planType: string, _spNumber: string, address: string, customerName?: string): string {
  if (customerName) {
    return `https://go.xero.com/AccountsReceivable/SearchRepeating.aspx?ref=${encodeURIComponent(customerName)}&dateWithin=any&pageSize=200&orderby=Name&direction=ASC`;
  }
  // 괄호 안 주소 추출 (있으면)
  const parenMatch = address.match(/\(([^)]+)\)/);
  const rawAddr = (parenMatch ? parenMatch[1] : address).trim();
  // 앞 두 단어만: "번지 도로명"
  const words = rawAddr.split(/\s+/);
  const ref = words.slice(0, 2).join(" ");
  return `https://go.xero.com/AccountsReceivable/SearchRepeating.aspx?ref=${encodeURIComponent(ref)}&dateWithin=any&pageSize=200&orderby=Name&direction=ASC`;
}

function SiteCard({
  site,
  invoices,
  isFinding,
  orgShortCode,
}: {
  site: SiteGroup;
  invoices: XeroInvoice[] | null;
  isFinding: boolean;
  orgShortCode: string;
}) {
  const [expanded, setExpanded] = useState(true);
  const key = siteKey(site);
  const hasMatch = invoices && invoices.length > 0;

  const openAll = () => {
    invoices!.forEach((inv, i) => {
      const w = window.open(inv.editUrl, "_blank");
      if (!w && i === 0) alert("Pop-ups blocked — allow them with the icon in the address bar.");
    });
  };

  return (
    <div className="bg-card border rounded-xl shadow-sm overflow-hidden" data-testid={`card-site-${key}`}>
      <div className="flex items-center justify-between px-4 py-1.5 bg-secondary/30">
        <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
          <span className="font-semibold text-sm" data-testid={`text-sp-${site.spNumber || site.customerName || site.address}`}>
            {site.customerName
              ? <span className="text-primary">{site.customerName}</span>
              : site.spNumber
              ? <><span className="text-primary">{site.planType || "SP"} {site.spNumber}</span>{site.address ? <span className="text-muted-foreground font-normal"> ({site.address})</span> : null}</>
              : <span className="text-muted-foreground font-normal">{site.address || "(no address)"}</span>
            }
            {site.items.length > 1 && (
              <span className="ml-2 text-xs font-normal text-primary bg-primary/10 rounded px-1.5 py-0.5">
                {site.items.length} items
              </span>
            )}
          </span>
        </div>

        <div className="flex items-center gap-2 ml-4 shrink-0">
          <span className="text-sm font-semibold">${site.total.toFixed(2)}</span>

          {isFinding ? (
            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-secondary text-muted-foreground text-xs">
              <Loader2 className="h-3 w-3 animate-spin" />
              Searching…
            </span>
          ) : hasMatch && invoices!.length === 1 ? (
            // 1개 → Edit + Contact 직접 열기
            <>
              <a
                href={invoices![0].editUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={invoices![0].contactName}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-600 text-white text-xs font-medium hover:bg-green-700 transition-colors"
                data-testid={`button-edit-${invoices![0].id}`}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Edit
              </a>
              {invoices![0].contactId && (
                <a
                  href={
                    orgShortCode
                      ? `https://go.xero.com/app/${orgShortCode}/contacts/contact/${invoices![0].contactId}/activity/invoices`
                      : `https://go.xero.com/Contacts/View/${invoices![0].contactId}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Invoices for this Xero contact"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-medium hover:bg-purple-700 transition-colors"
                  data-testid={`button-contact-${invoices![0].contactId}`}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Contact
                </a>
              )}
            </>
          ) : invoices !== null ? (
            // 2개+ 또는 0개 → 검색 페이지 (직원이 선택)
            <a
              href={buildSearchUrl(site.planType || "SP", site.spNumber, site.address, site.customerName)}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-white text-xs font-medium transition-colors",
                hasMatch ? "bg-blue-500 hover:bg-blue-600" : "bg-red-600 hover:bg-red-700"
              )}
              data-testid={`button-search-${key}`}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {hasMatch ? `Search (${invoices!.length})` : "Search"}
            </a>
          ) : null}

          <button
            onClick={() => setExpanded((v) => !v)}
            className="p-1 rounded hover:bg-secondary transition-colors text-muted-foreground"
            data-testid={`button-toggle-${key}`}
          >
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="px-4 py-1.5">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="text-left pb-1 font-medium w-20">Date</th>
                <th className="text-left pb-1 font-medium w-24">Type</th>
                <th className="text-left pb-1 font-medium">Description</th>
                <th className="text-right pb-1 font-medium w-20">Amount</th>
              </tr>
            </thead>
            <tbody>
              {site.items.map((item, idx) => (
                <tr key={idx} className="border-b last:border-0">
                  <td className="py-1 text-muted-foreground">{item.date}</td>
                  <td className="py-1">
                    <span className={cn(
                      "inline-block px-1.5 py-0.5 rounded text-xs font-medium",
                      /light\s*extra/i.test(item.type)
                        ? "bg-blue-100 text-blue-800"
                        : "bg-orange-100 text-orange-800"
                    )}>
                      {item.type}
                    </span>
                  </td>
                  <td className="py-1 text-muted-foreground">{item.description}</td>
                  <td className="py-1 text-right font-medium">${item.amount.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function Extras() {
  const [isConnected, setIsConnected] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [selectedMode, setSelectedModeState] = useState(getSelectedMode);
  const [modeStatuses, setModeStatuses] = useState<Array<{ id: string; title: string; color: string; connected: boolean; orgName?: string }>>([]);
  const [isCheckingStatus, setIsCheckingStatus] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [isFinding, setIsFinding] = useState(false);
  const [sites, setSites] = useState<SiteGroup[]>([]);
  const [xeroResults, setXeroResults] = useState<Record<string, XeroInvoice[]> | null>(null);
  const [matchStats, setMatchStats] = useState<{ matched: number; total: number } | null>(null);
  const [orgShortCode, setOrgShortCode] = useState("");
  const [fileName, setFileName] = useState("");
  const { toast } = useToast();

  useEffect(() => {
    Promise.all([getAppConfig(), getAllXeroStatuses()]).then(([cfg, allStatus]) => {
      const updated = cfg.modes.map((m: any) => ({
        ...m,
        connected: allStatus[m.id]?.connected ?? false,
        orgName: allStatus[m.id]?.tenantName,
      }));
      setModeStatuses(updated);
      const cur = allStatus[selectedMode];
      setIsConnected(cur?.connected ?? false);
      setOrgName(cur?.tenantName ?? "");

    }).finally(() => setIsCheckingStatus(false));
  }, []);

  useEffect(() => {
    const cur = modeStatuses.find(m => m.id === selectedMode);
    setIsConnected(cur?.connected ?? false);
    setOrgName(cur?.orgName ?? "");
  }, [selectedMode, modeStatuses]);

  const handleModeChange = async (mode: string) => {
    const modeStatus = modeStatuses.find(m => m.id === mode);
    if (modeStatus && !modeStatus.connected) {
      const url = await getXeroConnectUrl(mode);
      window.location.href = url;
      return;
    }
    setSelectedModeState(mode);
    setSelectedMode(mode);
    setIsConnected(modeStatus?.connected ?? false);
    setOrgName(modeStatus?.orgName ?? "");
  };
  const handleConnect = async () => { window.location.href = await getXeroConnectUrl(selectedMode); };
  const handleDisconnect = async () => {
    await disconnectXero(selectedMode);
    const allStatus = await getAllXeroStatuses();
    setModeStatuses(prev => prev.map(m => ({ ...m, connected: allStatus[m.id]?.connected ?? false, orgName: allStatus[m.id]?.tenantName })));
    setIsConnected(false); setOrgName("");
  };

  // Xero API로 사이트별 RepeatingInvoiceID 가져오기 → editUrl 직접 열기
  const findXeroInvoices = useCallback(async (parsedSites: SiteGroup[], mode: string) => {
    if (!isConnected || parsedSites.length === 0) return;
    setIsFinding(true);
    setXeroResults(null);
    setMatchStats(null);
    try {
      const res = await apiFetch("/api/extras/find-xero", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-app-mode": mode },
        body: JSON.stringify({
          sites: parsedSites.map((s) => ({ key: siteKey(s), planType: s.planType || "SP", spNumber: s.spNumber, address: s.address, customerName: s.customerName })),
        }),
      });
      if (!res.ok) throw new Error("Xero search failed");
      const data = await res.json();
      const flat: Record<string, XeroInvoice[]> = {};
      for (const [k, v] of Object.entries(data.results as Record<string, { invoices: XeroInvoice[] }>)) {
        flat[k] = v.invoices || [];
      }
      setXeroResults(flat);
      setMatchStats({ matched: data.matchedSites, total: parsedSites.length });
      if (data.orgShortCode) setOrgShortCode(data.orgShortCode);
    } catch (err: any) {
      toast({ variant: "destructive", title: "Xero search failed", description: err.message });
      setXeroResults({});
    } finally {
      setIsFinding(false);
    }
  }, [isConnected, toast]);

  const handleFile = useCallback(async (file: File, mode: string) => {
    setIsUploading(true);
    setFileName(file.name);
    setSites([]);
    setXeroResults(null);
    setMatchStats(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await apiFetch("/api/extras/parse", { method: "POST", body: formData, headers: { "x-app-mode": mode } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Could not read the file");
      const data = await res.json();
      const parsed: SiteGroup[] = data.sites || [];
      setSites(parsed);
      if (parsed.length === 0) {
        toast({ title: "File read", description: "No sites found." });
      } else {
        toast({ title: `${parsed.length} sites read`, description: "Finding the Xero edit pages…" });
        findXeroInvoices(parsed, mode);
      }
    } catch (err: any) {
      toast({ variant: "destructive", title: "Upload failed", description: err.message });
    } finally {
      setIsUploading(false);
    }
  }, [toast, findXeroInvoices]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: useCallback((f: File[]) => { if (f[0]) handleFile(f[0], selectedMode); }, [handleFile, selectedMode]),
    accept: {
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
      "application/vnd.ms-excel": [".xls"],
    },
    maxFiles: 1,
    multiple: false,
    disabled: isUploading || isFinding,
  });

  const BATCH_SIZE = 20;

  const openBatch = (startIdx: number) => {
    const batchSites = sites.slice(startIdx, startIdx + BATCH_SIZE);
    const urls = batchSites.map((site) => {
      const key = siteKey(site);
      const invs = xeroResults?.[key];
      if (invs && invs.length === 1) return invs[0].editUrl;
      return buildSearchUrl(site.planType || "SP", site.spNumber, site.address);
    });
    let blocked = false;
    urls.forEach((url, bi) => { const w = window.open(url, "_blank"); if (!w && bi === 0) blocked = true; });
    if (blocked) {
      toast({ variant: "destructive", title: "Pop-ups blocked", description: "Click the pop-up icon in the address bar to allow them." });
    } else {
      toast({ title: "Tabs opened", description: `Opened ${urls.length} tabs.` });
    }
  };

  // 전체 탭 열기 — 20개 이하: 한 번에, 21개+: 20개씩 분할
  const handleOpenAll = () => openBatch(0);

  if (isCheckingStatus) {
    return <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
    </div>;
  }

  return (
    <div className="min-h-screen bg-background font-sans">
      <Header isConnected={isConnected} onConnect={handleConnect} onDisconnect={handleDisconnect}
        orgName={orgName} selectedMode={selectedMode}
        modes={modeStatuses.map(m => ({ ...m, connected: m.id === selectedMode ? m.connected : false }))}
        onModeChange={handleModeChange} />

      <main className="max-w-[1200px] mx-auto px-4 py-6 w-full">
        <div className="space-y-6">
          <h1 className="text-2xl font-bold tracking-tight">Extra → Repeating Xero Open</h1>

          {/* 드롭존 */}
          <div {...getRootProps()} className={cn(
            "border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-all duration-300 group",
            isDragActive ? "border-primary bg-primary/5 scale-[1.01]" : "border-border hover:border-primary/50 hover:bg-secondary/30",
            (isUploading || isFinding) && "opacity-60 pointer-events-none"
          )} data-testid="dropzone-excel">
            <input {...getInputProps()} data-testid="input-excel-file" />
            <div className="flex flex-col items-center gap-4">
              <div className={cn(
                "h-16 w-16 rounded-full flex items-center justify-center transition-colors",
                isDragActive ? "bg-primary/20 text-primary" : "bg-secondary text-muted-foreground group-hover:text-primary group-hover:bg-primary/10"
              )}>
                {isUploading ? <Loader2 className="h-8 w-8 animate-spin text-primary" /> : <Upload className="h-8 w-8" />}
              </div>
              <div className="space-y-1">
                <p className="text-lg font-medium">
                  {isUploading ? "Reading…" : isDragActive ? "Drop it here" : "Drag an Excel file here or click"}
                </p>
                <p className="text-sm text-muted-foreground">.xlsx / .xls files</p>
                {fileName && !isUploading && <p className="text-xs text-primary font-medium">{fileName}</p>}
              </div>
            </div>
          </div>

          {/* 검색 진행 중 */}
          {isFinding && (
            <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-center gap-3 text-sm text-blue-800">
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              <span>Finding the repeating invoices in Xero… please wait.</span>
            </div>
          )}

          {/* 매칭 결과 요약 */}
          {matchStats && !isFinding && (
            <div className={cn(
              "border rounded-lg px-4 py-3 flex items-center gap-3 text-sm",
              matchStats.matched === matchStats.total
                ? "bg-green-50 border-green-200 text-green-800"
                : matchStats.matched > 0
                ? "bg-amber-50 border-amber-200 text-amber-800"
                : "bg-red-50 border-red-200 text-red-800"
            )}>
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                <strong>{matchStats.matched}/{matchStats.total}</strong> ready — Edit Repeating Invoice opens directly
                {matchStats.matched < matchStats.total &&
                  ` (the other ${matchStats.total - matchStats.matched} open the search page)`}
              </span>
            </div>
          )}

          {/* 확인 필요: Xero 매칭 실패한 extra 주소 목록 */}
          {xeroResults && !isFinding && (() => {
            const unmatched = sites.filter(s => {
              const k = siteKey(s);
              return (xeroResults[k]?.length ?? 0) === 0;
            });
            if (unmatched.length === 0) return null;
            return (
              <div className="border border-red-200 rounded-lg bg-red-50 px-4 py-3 space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-red-800">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  Check — extra addresses not found in Xero ({unmatched.length})
                </div>
                <ul className="text-sm text-red-700 space-y-1 pl-6 list-disc">
                  {unmatched.map(s => (
                    <li key={siteKey(s)}>
                      {s.spNumber
                        ? `${s.planType || "SP"} ${s.spNumber}${s.address ? ` (${s.address})` : ""}`
                        : s.address ? `(${s.address})` : "(no address)"}
                      {s.total > 0 && <span className="ml-2 text-red-500 font-medium">${s.total.toFixed(2)}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}

          {/* 결과 목록 */}
          {sites.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold">
                    {sites.length} addresses · {sites.reduce((s, g) => s + g.items.length, 0)} items
                  </h2>
                  <p className="text-sm text-muted-foreground">Total: ${sites.reduce((s, g) => s + g.total, 0).toFixed(2)}</p>
                </div>
                {sites.length <= BATCH_SIZE ? (
                  <Button onClick={handleOpenAll} disabled={isFinding} className="gap-2" data-testid="button-open-all">
                    <ExternalLink className="h-4 w-4" />
                    {isFinding ? "Searching…" : `Open all tabs (${sites.length})`}
                  </Button>
                ) : (
                  <div className="flex flex-wrap gap-2 justify-end">
                    {Array.from({ length: Math.ceil(sites.length / BATCH_SIZE) }, (_, bi) => {
                      const start = bi * BATCH_SIZE;
                      const end = Math.min(start + BATCH_SIZE, sites.length);
                      return (
                        <Button key={bi} onClick={() => openBatch(start)} disabled={isFinding} className="gap-2" data-testid={`button-open-batch-${bi}`}>
                          <ExternalLink className="h-4 w-4" />
                          {`Open ${start + 1}–${end}`}
                        </Button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 flex items-start gap-2 text-sm text-amber-800">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>If pop-ups are blocked, click the icon in the address bar to allow them.</span>
              </div>

              <div className="space-y-3">
                {sites.map((site) => {
                  const key = siteKey(site);
                  return (
                    <SiteCard
                      key={key}
                      site={site}
                      invoices={xeroResults ? (xeroResults[key] ?? []) : null}
                      isFinding={isFinding}
                      orgShortCode={orgShortCode}
                    />
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
