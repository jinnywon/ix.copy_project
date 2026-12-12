import { useState, useEffect } from "react";
import { Header } from "@/components/layout/Header";
import { SuvInvoice } from "@/components/SuvInvoice";
import { HomeWeek } from "@/components/HomeWeek";
import { PdfUploader } from "@/components/upload/PdfUploader";
import { ParsedDataForm } from "@/components/forms/ParsedDataForm";
import { LineItemsTable } from "@/components/preview/LineItemsTable";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import {
  getAppConfig,
  getXeroStatus,
  getAllXeroStatuses,
  getXeroConnectUrl,
  disconnectXero,
  parsePdfFile,
  parseTextInput,
  createXeroContact,
  createRepeatingInvoice,
  createSalesInvoice,
  searchXeroContacts,
  DuplicateContactsError,
  getSelectedMode,
  setSelectedMode,
} from "@/lib/api";
import { ParsedQuote } from "@shared/types";
import { normalizeName, validateSalesLineItems, type DuplicateMatch } from "@shared/contactMatching";
import { ArrowRight, ArrowLeft, CheckCircle2, RotateCcw, AlertCircle, FileSpreadsheet } from "lucide-react";
import { Link } from "wouter";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export default function Home() {
  const [isConnected, setIsConnected] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [parsedData, setParsedData] = useState<ParsedQuote | null>(null);
  const [formMethods, setFormMethods] = useState<any>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionResult, setSubmissionResult] = useState<"success" | "error" | null>(null);
  const [isCheckingStatus, setIsCheckingStatus] = useState(true);
  const [invoiceType, setInvoiceType] = useState<"repeating" | "sales">("repeating");
  const [currentTeamCode, setCurrentTeamCode] = useState("");
  const [selectedMode, setSelectedModeState] = useState(getSelectedMode);
  const [modeStatuses, setModeStatuses] = useState<Array<{ id: string; title: string; fullTitle?: string; color: string; connected: boolean; orgName?: string }>>([]);
  const [showConfirm, setShowConfirm] = useState(false);
  const [pendingValues, setPendingValues] = useState<any>(null);
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  // Duplicate-warning state: candidates flagged by SP-number/street match, and
  // the exact name the user explicitly approved for "create new anyway".
  const [duplicateMatches, setDuplicateMatches] = useState<DuplicateMatch[]>([]);
  const [newContactApprovedFor, setNewContactApprovedFor] = useState<string | null>(null);
  const [contactApprovalToken, setContactApprovalToken] = useState<string | null>(null);

  const { toast } = useToast();

  const refreshAllStatuses = async () => {
    const [cfg, allStatus] = await Promise.all([getAppConfig(), getAllXeroStatuses()]);
    const updated = cfg.modes.map(m => ({
      ...m,
      connected: allStatus[m.id]?.connected ?? false,
      orgName: allStatus[m.id]?.tenantName,
    }));
    setModeStatuses(updated);
    const cur = allStatus[selectedMode];
    setIsConnected(cur?.connected ?? false);
    setOrgName(cur?.tenantName ?? "");

  };

  useEffect(() => {
    refreshAllStatuses().finally(() => setIsCheckingStatus(false));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("connected") === "true") {
      const m = params.get("mode");
      if (m) { setSelectedModeState(m); setSelectedMode(m); }
      refreshAllStatuses();
      window.history.replaceState({}, "", "/setup");
    }
    if (params.get("error")) {
      const err = params.get("error");
      const expected = params.get("expected");
      let description = `Xero connection error: ${err}`;
      if (err === "wrong_tenant") {
        description = `This is not the ${expected || selectedMode} organisation. Connect the right Xero organisation.`;
      }
      toast({ variant: "destructive", title: "Connection Failed", description });
      window.history.replaceState({}, "", "/setup");
    }
  }, []);

  // Duplicate warnings and "create new anyway" approval are per-attempt:
  // leaving/changing the invoice type must discard them.
  useEffect(() => {
    setDuplicateMatches([]);
    setNewContactApprovedFor(null);
    setContactApprovalToken(null);
  }, [invoiceType]);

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
  };

  const handleConnect = async () => {
    try {
      const url = await getXeroConnectUrl(selectedMode);
      window.location.href = url;
    } catch {
      toast({ variant: "destructive", title: "Connection Failed", description: "Could not initiate Xero connection." });
    }
  };

  const handleDisconnect = async () => {
    try {
      await disconnectXero(selectedMode);
      await refreshAllStatuses();
      setFile(null);
      setParsedData(null);
      setSubmissionResult(null);
    } catch {
      toast({ variant: "destructive", title: "Error", description: "Failed to disconnect from Xero." });
    }
  };

  const handleFileSelect = async (selectedFile: File) => {
    setFile(selectedFile);
    setIsProcessing(true);

    try {
      const data = await parsePdfFile(selectedFile);
      setSelectedContactId(null);
      setDuplicateMatches([]);
      setNewContactApprovedFor(null);
      setParsedData(data);
      toast({
        title: "PDF Parsed Successfully",
        description: "Review the extracted details below.",
      });
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Parsing Failed",
        description: error.message || "Could not extract data from this PDF.",
      });
      setFile(null);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleTextPaste = async (text: string) => {
    setIsProcessing(true);
    try {
      const data = await parseTextInput(text);
      setSelectedContactId(null);
      setDuplicateMatches([]);
      setNewContactApprovedFor(null);
      setParsedData(data);
      setFile(new File([text], "pasted-text.txt", { type: "text/plain" }));
      toast({
        title: "Text Parsed Successfully",
        description: "Review the extracted details below.",
      });
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "Parsing Failed",
        description: error.message || "Could not extract data from text.",
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleClear = () => {
    setFile(null);
    setParsedData(null);
    setSelectedContactId(null);
    setDuplicateMatches([]);
    setNewContactApprovedFor(null);
    setContactApprovalToken(null);
    setSubmissionResult(null);
    setInvoiceType("repeating");
  };

  const handleSubmit = async () => {
    if (!formMethods || !parsedData) return;

    const isValid = await formMethods.trigger();
    if (!isValid) return;

    const values = formMethods.getValues();
    setPendingValues(values);
    setShowConfirm(true);
  };

  const handleConfirmSubmit = async () => {
    if (!parsedData || !pendingValues) return;

    setShowConfirm(false);
    setIsSubmitting(true);

    try {
      const values = pendingValues;
      const validation = invoiceType === "sales"
        ? validateSalesLineItems(parsedData.lineItems)
        : null;
      if (validation && !validation.ok) {
        setIsSubmitting(false);
        toast({
          variant: "destructive",
          title: "Cannot create Sales Invoice",
          description:
            validation.reason === "no-items"
              ? "No billable line items were found in the quote. Add items with amounts before submitting."
              : "The invoice total is $0.00. Check the parsed line items and amounts before submitting — nothing was sent to Xero.",
        });
        return;
      }

      const address = parsedData.address?.trim() || "";
      if (!address && !selectedContactId) {
        setIsSubmitting(false);
        toast({
          variant: "destructive",
          title: "Cannot search Xero",
          description: "No parsed job or billing address is available. Contact Name is not used as a fallback.",
        });
        return;
      }

      const approvalKey = `${values.contactName}|${address}`;
      const forceCreateNew =
        newContactApprovedFor !== null &&
        normalizeName(newContactApprovedFor) === normalizeName(approvalKey);
      let contactId = selectedContactId || "";

      if (!contactId) {
        const searchResult = await searchXeroContacts(address);
        if (searchResult.incomplete) {
          setIsSubmitting(false);
          toast({
            variant: "destructive",
            title: "Xero contact search incomplete",
            description: searchResult.warning || "The full contact directory could not be searched, so a new contact was not created.",
          });
          return;
        }
        if (searchResult.contacts.length > 0 && !forceCreateNew) {
          setIsSubmitting(false);
          setDuplicateMatches(searchResult.contacts.map((candidate) => ({
            ...candidate,
            reasons: ["street"] as DuplicateMatch["reasons"],
          })));
          setContactApprovalToken(searchResult.createApprovalToken || null);
          toast({
            variant: "destructive",
            title: "Existing Xero address found",
            description: `${searchResult.contacts.length} existing contact(s) match ${searchResult.searchTerm}. Select one, or explicitly confirm “Create a new contact anyway?” Nothing was created.`,
          });
          return;
        }

        try {
          const created = await createXeroContact({
            name: values.contactName,
            email: values.email,
            dueDate: values.dueDate,
            address,
            spNumber: parsedData.spNumber,
            isStantonHillierParkerWorkOrder: parsedData.isStantonHillierParkerWorkOrder === true,
            checkDuplicates: true,
            force: forceCreateNew,
            approvalToken: forceCreateNew ? contactApprovalToken || undefined : undefined,
          });
          contactId = created.contactId;
        } catch (err) {
          if (err instanceof DuplicateContactsError) {
            setIsSubmitting(false);
            setDuplicateMatches(err.duplicates as DuplicateMatch[]);
            setContactApprovalToken(err.createApprovalToken || null);
            toast({
              variant: "destructive",
              title: "Possible duplicate contacts in Xero",
              description: `${err.duplicates.length} existing contact(s) share the same SP number or street address. Select one, or explicitly confirm a new contact. Nothing was created.`,
            });
            return;
          }
          throw err;
        }
      }

      setDuplicateMatches([]);
      if (invoiceType === "repeating") {
        await createRepeatingInvoice({
          contactId,
          teamCode: values.teamCode,
          lineItems: parsedData.lineItems,
          dueDate: values.dueDate,
        });
      } else {
        await createSalesInvoice({
          contactId,
          teamCode: values.teamCode,
          lineItems: validation!.items,
          dueDate: values.dueDate,
        });
      }

      setSubmissionResult("success");
      toast({
        title: "Setup Complete",
        description: invoiceType === "repeating"
          ? "Contact and Repeating Invoice created in Xero."
          : "Contact and Sales Invoice (Draft) created in Xero.",
      });
    } catch (error: any) {
      setSubmissionResult("error");
      toast({
        variant: "destructive",
        title: "Submission Failed",
        description: error.message || "Could not create contact or invoice in Xero.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isCheckingStatus) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!isConnected) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Header
          isConnected={false}
          onConnect={handleConnect}
          onDisconnect={handleDisconnect}
          orgName={orgName}
          selectedMode={selectedMode}
          modes={modeStatuses.map(m => ({ ...m, connected: m.id === selectedMode ? m.connected : false }))}
          onModeChange={handleModeChange}
        />
        <div className="flex-1 flex items-center justify-center p-4">
          <div className="text-center space-y-6 max-w-md">
            <div className="h-20 w-20 bg-primary/10 rounded-2xl flex items-center justify-center mx-auto mb-6">
              <img src="https://upload.wikimedia.org/wikipedia/en/9/9f/Xero_software_logo.svg" alt="Xero" className="h-10 w-10 opacity-80" />
            </div>
            <h1 className="text-3xl font-bold tracking-tight">{selectedMode} Setup</h1>
            <p className="text-muted-foreground">Connect your {selectedMode} Xero organization to start automating your quoting and invoicing workflow.</p>
            <Button onClick={handleConnect} size="lg" className="w-full gap-2 text-lg h-12" data-testid="button-connect-xero">
              Connect to Xero <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background font-sans">
      <Header
        isConnected={isConnected}
        onConnect={handleConnect}
        onDisconnect={handleDisconnect}
        orgName={orgName}
        selectedMode={selectedMode}
        modes={modeStatuses.map(m => ({ ...m, connected: m.id === selectedMode ? m.connected : false }))}
        onModeChange={handleModeChange}
      />

      <main className="max-w-[1200px] mx-auto px-4 py-6 w-full">
        <div className="space-y-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Xero Contact Setup</h1>
              <p className="text-muted-foreground">Upload a quote PDF or Word file to create a contact and repeating invoice.</p>
            </div>
            <div className="flex gap-2">
              {parsedData && !submissionResult && (
                <Button onClick={handleClear} variant="outline" className="gap-2" data-testid="button-cancel">
                  <ArrowLeft className="h-4 w-4" /> Cancel
                </Button>
              )}
              {submissionResult === "success" && (
                <Button onClick={handleClear} variant="outline" className="gap-2" data-testid="button-start-new">
                  <RotateCcw className="h-4 w-4" /> Start New Setup
                </Button>
              )}
            </div>
          </div>

          {submissionResult === "success" ? (
            <div
              className="bg-green-50 dark:bg-green-950/20 border border-green-200 dark:border-green-900 rounded-xl p-8 text-center space-y-6"
            >
              <div className="h-16 w-16 bg-green-100 dark:bg-green-900/40 text-green-600 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-green-800 dark:text-green-300" data-testid="text-success-title">Setup Successful!</h2>
                <p className="text-green-700 dark:text-green-400 mt-2">
                  Contact <strong>{formMethods?.getValues().contactName}</strong> created.
                </p>
                <p className="text-green-700 dark:text-green-400">
                  Repeating Invoice <strong>{formMethods?.getValues().teamCode} [Month Year]</strong> scheduled.
                </p>
              </div>
            </div>
          ) : (
            <>
              <section>
                <PdfUploader
                  onFileSelect={handleFileSelect}
                  onTextPaste={handleTextPaste}
                  isProcessing={isProcessing}
                  selectedFile={file}
                  onClearFile={handleClear}
                />
              </section>

              {parsedData && (
                <div
                  className="grid grid-cols-1 lg:grid-cols-3 gap-8"
                >
                  <div className="lg:col-span-2 space-y-6">
                    <ParsedDataForm
                      data={parsedData}
                      onSubmit={handleSubmit}
                      registerRef={setFormMethods}
                      onTeamCodeChange={setCurrentTeamCode}
                      onAddressChange={(address) => setParsedData((prev) => (prev ? { ...prev, address } : prev))}
                      onSelectContact={(id) => {
                  setSelectedContactId(id);
                  if (id) setDuplicateMatches([]);
                }}
                duplicateMatches={duplicateMatches}
                onCreateNewAnyway={(approvalToken) => {
                  const name = formMethods?.getValues?.("contactName") || "";
                  const address = parsedData.address?.trim() || "";
                  const token = approvalToken || contactApprovalToken;
                  if (!token) {
                    toast({
                      variant: "destructive",
                      title: "Search required",
                      description: "Search this address again before approving a new contact.",
                    });
                    return;
                  }
                  setContactApprovalToken(token);
                  setNewContactApprovedFor(`${name}|${address}`);
                  setDuplicateMatches([]);
                  toast({
                    title: "New contact approved",
                    description: "Submit again to create a brand-new Xero contact for this exact name and address.",
                  });
                }}
              />

                    {formMethods && (
                      <LineItemsTable
                        items={invoiceType === "sales"
                          ? parsedData.lineItems.filter(item => item.id !== "date-code" && item.id !== "separator")
                          : parsedData.lineItems}
                        teamCode={currentTeamCode}
                      />
                    )}
                  </div>

                  <div className="lg:col-span-1 space-y-6">
                    <div className="sticky top-24 space-y-4">
                      <div className="bg-card border rounded-xl p-6 shadow-sm">
                        <h3 className="font-semibold mb-4">Summary</h3>
                        <div className="space-y-3 text-sm">
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Status</span>
                            <span className="font-medium text-green-600" data-testid="text-status">Ready to Review</span>
                          </div>

                          <div className="pt-2 pb-1">
                            <span className="text-muted-foreground text-xs uppercase tracking-wide">Invoice Type</span>
                            <div className="flex gap-2 mt-2">
                              <button
                                type="button"
                                onClick={() => setInvoiceType("repeating")}
                                className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium border transition-all ${
                                  invoiceType === "repeating"
                                    ? "bg-primary text-primary-foreground border-primary shadow-sm"
                                    : "bg-secondary/50 text-muted-foreground border-border hover:border-primary/50"
                                }`}
                                data-testid="button-type-repeating"
                              >
                                Repeating Invoice
                              </button>
                              <button
                                type="button"
                                onClick={() => setInvoiceType("sales")}
                                className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium border transition-all ${
                                  invoiceType === "sales"
                                    ? "bg-primary text-primary-foreground border-primary shadow-sm"
                                    : "bg-secondary/50 text-muted-foreground border-border hover:border-primary/50"
                                }`}
                                data-testid="button-type-sales"
                              >
                                Sales Invoice
                              </button>
                            </div>
                          </div>

                          {invoiceType === "repeating" && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Frequency</span>
                              <span className="font-medium">Monthly</span>
                            </div>
                          )}
                          {invoiceType === "sales" && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Status</span>
                              <span className="font-medium text-amber-600">Draft</span>
                            </div>
                          )}
                          <div className="pt-3 border-t flex justify-between items-center">
                            <span className="font-semibold">Total {invoiceType === "repeating" ? "Monthly" : ""}</span>
                            <span className="text-lg font-bold text-primary" data-testid="text-total-monthly">
                              {new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(
                                parsedData.lineItems.reduce((acc, item) => acc + item.unitAmount, 0)
                              )}
                            </span>
                          </div>
                        </div>

                        <Button
                          className="w-full mt-6 h-12 text-base font-semibold shadow-md shadow-primary/20 hover:shadow-primary/30 transition-all"
                          onClick={handleSubmit}
                          disabled={isSubmitting}
                          data-testid="button-submit"
                        >
                          {isSubmitting ? (
                            <>Processing...</>
                          ) : invoiceType === "repeating" ? (
                            <>Create Contact & Repeating Invoice</>
                          ) : (
                            <>Create Contact & Sales Invoice</>
                          )}
                        </Button>
                      </div>

                      <Alert className="bg-blue-50/50 border-blue-100 text-blue-800">
                        <AlertCircle className="h-4 w-4 text-blue-600" />
                        <AlertTitle>Review Needed</AlertTitle>
                        <AlertDescription className="text-blue-700 text-xs mt-1">
                          Please verify the email address and team code before submitting. These cannot be undone easily.
                        </AlertDescription>
                      </Alert>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        <SuvInvoice mode={selectedMode} connected={isConnected} />
        <HomeWeek />
      </main>

      <AlertDialog open={showConfirm} onOpenChange={setShowConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Create in Xero?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm">
                <p className="text-muted-foreground">This will be created in Xero. It is hard to delete once created. Continue?</p>
                {pendingValues && (
                  <div className="bg-secondary/40 rounded-md p-3 space-y-2 text-foreground">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Contact name</span>
                      <span className="font-medium text-right max-w-[60%]">{pendingValues.contactName}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Email</span>
                      <span className="font-medium">{pendingValues.email || "—"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Team code</span>
                      <span className="font-medium">{pendingValues.teamCode}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Invoice type</span>
                      <span className="font-medium">{invoiceType === "repeating" ? "Repeating Invoice" : "Sales Invoice"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Due Date</span>
                      <span className="font-medium">{pendingValues.dueDate} days after bill date</span>
                    </div>
                  </div>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-confirm-cancel">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmSubmit} data-testid="button-confirm-ok">
              Yes, create
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
