import { useForm } from "react-hook-form";
import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ParsedQuote, TEAM_CODES } from "@shared/types";
import { searchXeroContacts } from "@/lib/api";
import { ChevronDown, Search, CheckCircle2, AlertCircle, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  buildGeneratedContactName,
  resolveBillingEmailAfterXeroSelection,
} from "@shared/xeroSetupRules";

interface ContactOption {
  name: string;
  email: string;
  contactId: string;
  addresses?: string[];
}

interface ParsedDataFormProps {
  data: ParsedQuote | null;
  onSubmit: (data: any) => void;
  registerRef: (methods: any) => void;
  onTeamCodeChange?: (code: string) => void;
  onSelectContact?: (contactId: string | null) => void;
  duplicateMatches?: Array<{ contactId: string; name: string; email?: string; addresses?: string[]; reasons: string[] }>;
  onCreateNewAnyway?: (approvalToken?: string) => void;
  onAddressChange?: (address: string) => void;
}

export function ParsedDataForm({ data, onSubmit, registerRef, onTeamCodeChange, onSelectContact, duplicateMatches, onCreateNewAnyway, onAddressChange }: ParsedDataFormProps) {
  const [isSearching, setIsSearching] = useState(false);
  const [emailOptions, setEmailOptions] = useState<ContactOption[]>([]);
  const [showEmailDropdown, setShowEmailDropdown] = useState(false);
  const [isContactSearching, setIsContactSearching] = useState(false);
  const [contactResults, setContactResults] = useState<ContactOption[]>([]);
  const [contactSearchStatus, setContactSearchStatus] = useState<"idle" | "found" | "not-found" | "no-address">("idle");
  const [addressSearchTerm, setAddressSearchTerm] = useState("");
  const [contactSearchWarning, setContactSearchWarning] = useState("");
  const [createApprovalToken, setCreateApprovalToken] = useState<string | undefined>();
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [selectedContactName, setSelectedContactName] = useState<string | null>(null);
  const autoSearchVersionRef = useRef(0);
  
  const methods = useForm({
    defaultValues: {
      spNumber: "",
      contactName: "",
      email: "",
      dueDate: "15",
      teamCode: "",
      quoteNumber: "",
    }
  });

  const { register, handleSubmit, setValue, watch, reset } = methods;
  
  useEffect(() => {
    registerRef(methods);
  }, [methods, registerRef]);

  useEffect(() => {
    const searchVersion = ++autoSearchVersionRef.current;
    if (data) {
      const contactName = buildGeneratedContactName(data);
      
      const tc = data.teamCode || "";
      reset({
        spNumber: data.spNumber,
        contactName: contactName,
        email: data.email || "",
        dueDate: "15",
        teamCode: tc,
        quoteNumber: data.quoteNumber,
      });
      onTeamCodeChange?.(tc);

      if (data.address) {
        handleAutoSearch(
          data.address,
          data.isStantonHillierParkerWorkOrder === true,
          searchVersion,
        );
      }
    }
  }, [data, reset]);

  const handleAutoSearch = async (
    searchTerm: string,
    preserveDocumentBillingEmail = false,
    searchVersion = autoSearchVersionRef.current,
  ) => {
    const query = searchTerm.trim();

    setIsSearching(true);
    setEmailOptions([]);
    try {
      const result = await searchXeroContacts(query);
      if (result.contacts && result.contacts.length > 0) {
        const options = result.contacts.map((c) => ({
          name: c.name,
          email: c.email,
          contactId: c.contactId,
          addresses: c.addresses,
        })).filter((c) => c.email);

        setEmailOptions(options);

        if (options.length > 0) {
          const emailCounts: Record<string, number> = {};
          options.forEach((c) => {
            emailCounts[c.email] = (emailCounts[c.email] || 0) + 1;
          });

          const accountsEmails = options.filter((c) =>
            /accounts|invoice|billing|finance/i.test(c.email)
          );

          let bestEmail: string;
          if (accountsEmails.length > 0) {
            bestEmail = accountsEmails.sort((a, b) =>
              (emailCounts[b.email] || 0) - (emailCounts[a.email] || 0)
            )[0].email;
          } else {
            bestEmail = Object.entries(emailCounts).sort((a, b) => b[1] - a[1])[0][0];
          }

          if (
            !preserveDocumentBillingEmail
            && searchVersion === autoSearchVersionRef.current
          ) {
            setValue("email", bestEmail, { shouldDirty: true });
          }
        }
      }
    } catch (error) {
      console.error("Failed to search Xero contacts", error);
    } finally {
      setIsSearching(false);
    }
  };

  const handleContactSearch = async () => {
    // 검색은 항상 주소로 한다. 화면의 Job/Billing Address 가 비어 있으면(견적 글에 주소가 없을 때)
    // 직원이 Contact Name 에 적은 "sp (694-696 Old South Head Rd Rose Bay) NetStrata" 의 괄호 안 주소를 쓰고, 그 값을 주소 칸에도 채운다.
    let address = (data?.address || "").trim();
    if (!address) {
      const fromName = ((watch("contactName") || "").match(/\(([^)]{4,})\)/) || [])[1]?.trim() || "";
      if (fromName) {
        address = fromName;
        onAddressChange?.(fromName);
      }
    }
    if (!address) {
      setContactResults([]);
      setContactSearchStatus("no-address");
      return;
    }

    setIsContactSearching(true);
    setContactResults([]);
    setContactSearchStatus("idle");
    try {
      const result = await searchXeroContacts(address);
      setAddressSearchTerm(result.searchTerm || "");
      setContactSearchWarning(result.warning || "");
      setCreateApprovalToken(result.createApprovalToken);
      if (result.contacts && result.contacts.length > 0) {
        const options = result.contacts.map((c) => ({
          name: c.name,
          email: c.email,
          contactId: c.contactId,
          addresses: c.addresses,
        }));
        setContactResults(options);
        setContactSearchStatus("found");
      } else {
        setContactResults([]);
        setContactSearchStatus("not-found");
      }
    } catch (error) {
      console.error("Contact search failed", error);
      setContactSearchStatus("not-found");
    } finally {
      setIsContactSearching(false);
    }
  };

  // If the user edits the contact name after picking a candidate, the pick
  // is stale — clear it so submission follows the CURRENT name, never a
  // previously selected contact.
  const watchedContactName = watch("contactName");
  useEffect(() => {
    if (selectedContactId && selectedContactName !== null &&
        (watchedContactName || "").trim() !== selectedContactName.trim()) {
      setSelectedContactId(null);
      setSelectedContactName(null);
      onSelectContact?.(null);
    }
  }, [watchedContactName, selectedContactId, selectedContactName, onSelectContact]);

  const handleSelectContact = (contact: ContactOption) => {
    setValue("contactName", contact.name, { shouldDirty: true });
    if (contact.email) {
      const nextEmail = resolveBillingEmailAfterXeroSelection(
        watch("email") || data?.email || "",
        contact.email,
        data?.isStantonHillierParkerWorkOrder === true,
      );
      setValue("email", nextEmail, { shouldDirty: true });
    }
    setSelectedContactId(contact.contactId || null);
    setSelectedContactName(contact.name || null);
    onSelectContact?.(contact.contactId || null);
    setContactResults([]);
    setContactSearchStatus("found");
  };

  const handleSelectEmail = (email: string) => {
    setValue("email", email, { shouldDirty: true });
    setShowEmailDropdown(false);
  };

  if (!data) return null;

  return (
    <Card className="border shadow-sm">
      <CardHeader className="pb-4 border-b bg-secondary/10">
        <CardTitle className="text-lg font-medium flex items-center gap-2">
          <span className="h-6 w-1 bg-primary rounded-full inline-block" />
          Contact Details
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-6 grid grid-cols-1 md:grid-cols-3 gap-6">
        {duplicateMatches && duplicateMatches.length > 0 && (
          <div className="md:col-span-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 space-y-2"
               data-testid="duplicate-contact-warning">
            <div className="flex items-center gap-2 text-sm font-medium text-destructive">
              <AlertCircle className="h-4 w-4" />
              This may already be a Xero contact — pick one below, or confirm that you want a new contact.
            </div>
            <ul className="space-y-1">
              {duplicateMatches.map((m) => (
                <li key={m.contactId} className="flex flex-wrap items-center gap-2 text-sm">
                  <button type="button"
                    className="underline underline-offset-2 hover:text-primary text-left"
                    onClick={() => handleSelectContact({ name: m.name, email: m.email || "", contactId: m.contactId, addresses: m.addresses })}
                    data-testid={`duplicate-candidate-${m.contactId}`}>
                    {m.name}
                  </button>
                  {m.reasons.includes("sp") && (
                    <span className="text-xs rounded bg-destructive/15 text-destructive px-1.5 py-0.5">Same SP number</span>
                  )}
                  {m.reasons.includes("street") && (
                    <span className="text-xs rounded bg-destructive/15 text-destructive px-1.5 py-0.5">Same street address</span>
                  )}
                  {m.addresses?.[0] && <span className="text-xs text-muted-foreground">{m.addresses[0]}</span>}
                </li>
              ))}
            </ul>
            <Button type="button" variant="outline" size="sm" onClick={() => onCreateNewAnyway?.()}
              data-testid="btn-create-new-anyway">
              Create a new contact anyway?
            </Button>
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="spNumber" className="text-muted-foreground">SP Number</Label>
          <Input id="spNumber" {...register("spNumber")} readOnly className="bg-secondary/30" />
        </div>
        
        <div className="space-y-2">
          <Label htmlFor="quoteNumber" className="text-muted-foreground">Quote Number</Label>
          <Input id="quoteNumber" {...register("quoteNumber")} readOnly className="bg-secondary/30 font-mono text-sm" />
        </div>

        <div className="space-y-2">
          <Label htmlFor="teamCode" className="text-primary font-medium">Team Code</Label>
          <Select 
            onValueChange={(val) => { setValue("teamCode", val); onTeamCodeChange?.(val); }}
            defaultValue={watch("teamCode")}
            value={watch("teamCode")}
          >
            <SelectTrigger id="teamCode">
              <SelectValue placeholder="Select Team" />
            </SelectTrigger>
            <SelectContent>
              {TEAM_CODES.map(code => (
                <SelectItem key={code} value={code}>{code}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2 md:col-span-3">
          <Label htmlFor="address" className="font-semibold text-foreground">Job / Billing Address</Label>
          <Input
            id="address"
            value={data.address || ""}
            onChange={(e) => onAddressChange?.(e.target.value)}
            placeholder="No address on the quote? Type it here, e.g. 694-696 Old South Head Rd Rose Bay"
            className="bg-secondary/30"
            data-testid="input-address"
          />
        </div>

        <div className="space-y-2 md:col-span-3">
          <Label htmlFor="contactName" className="font-semibold text-foreground">Contact Name (Generated)</Label>
          <div className="flex gap-2">
            <Input id="contactName" {...register("contactName")} className="font-medium bg-primary/5 border-primary/20 flex-1" data-testid="input-contact-name" />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleContactSearch}
              disabled={isContactSearching}
              className="shrink-0 gap-1.5"
              data-testid="button-search-contact"
            >
              <Search className="h-4 w-4" />
              {isContactSearching ? "Searching..." : "Search Xero"}
            </Button>
          </div>
          {contactSearchStatus === "found" && contactResults.length === 0 && (
            <p className="text-xs text-green-600 flex items-center gap-1 mt-1">
              <CheckCircle2 className="h-3 w-3" /> Contact selected
              {selectedContactId && (
                <a
                  href={`https://go.xero.com/Contacts/View/${selectedContactId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 ml-2 text-blue-600 hover:text-blue-800 underline"
                  data-testid="link-xero-contact"
                >
                  <ExternalLink className="h-3 w-3" /> View in Xero
                </a>
              )}
            </p>
          )}
          {contactSearchStatus === "not-found" && (
            <p className="text-xs text-amber-600 flex items-center gap-1 mt-1">
              <AlertCircle className="h-3 w-3" /> No matching street address found
              {addressSearchTerm ? ` for “${addressSearchTerm}”` : ""}
            </p>
          )}
          {contactSearchStatus === "no-address" && (
            <p className="text-xs text-destructive flex items-center gap-1 mt-1">
              <AlertCircle className="h-3 w-3" /> Search unavailable: no address. Enter it in Job / Billing Address, or put it in brackets in the Contact Name, e.g. "sp (12 Smith St Suburb)", and search again.
            </p>
          )}
          {contactSearchWarning && (
            <p className="text-xs text-amber-700 flex items-center gap-1 mt-1">
              <AlertCircle className="h-3 w-3" /> {contactSearchWarning}
            </p>
          )}
          {contactResults.length > 0 && (
            <div className="border rounded-md shadow-lg mt-1 max-h-48 overflow-y-auto bg-popover">
              <div className="px-3 py-1.5 text-xs font-medium text-muted-foreground border-b bg-secondary/30">
                {contactResults.length} address match{contactResults.length > 1 ? "es" : ""} for “{addressSearchTerm}” — select one or explicitly confirm a new contact
              </div>
              {contactResults.map((contact, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="w-full text-left px-3 py-2 hover:bg-accent text-sm border-b last:border-b-0"
                  onClick={() => handleSelectContact(contact)}
                  data-testid={`contact-result-${idx}`}
                >
                  <div className="font-medium truncate">{contact.name}</div>
                  {contact.email && <div className="text-muted-foreground text-xs">{contact.email}</div>}
                   <div className="text-destructive text-xs">Street number + name match</div>
                   {contact.addresses?.[0] && <div className="text-muted-foreground text-xs">{contact.addresses[0]}</div>}
                </button>
              ))}
              <button
                type="button"
                className="w-full text-left px-3 py-2 hover:bg-accent text-sm text-primary font-medium"
                onClick={() => {
                  setContactResults([]);
                  onCreateNewAnyway?.(createApprovalToken);
                }}
                data-testid="contact-result-create-new"
              >
                Create a new contact anyway?
              </button>
            </div>
          )}
        </div>

        <div className="space-y-2 md:col-span-1">
          <Label htmlFor="email" className="font-semibold text-foreground uppercase tracking-wide text-xs">EMAIL (ACCOUNTS) <span className="text-destructive">*</span></Label>
          <div className="relative">
            <Input 
              id="email" 
              {...register("email", { required: true })} 
              placeholder="manager@strata.com.au" 
              className={`focus-visible:ring-primary pr-10 ${isSearching ? "animate-pulse bg-primary/5" : ""}`}
              data-testid="input-email"
            />
            {emailOptions.length > 0 && (
              <Button
                size="icon"
                variant="ghost"
                className="absolute right-0 top-0 h-full w-10 text-muted-foreground hover:text-primary"
                onClick={() => setShowEmailDropdown(!showEmailDropdown)}
                title="Show other email options"
                type="button"
                data-testid="button-email-dropdown"
              >
                <ChevronDown className="h-4 w-4" />
              </Button>
            )}
            {isSearching && (
              <div className="absolute right-10 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                Checking Xero...
              </div>
            )}
            {showEmailDropdown && emailOptions.length > 0 && (
              <div className="absolute z-50 top-full mt-1 w-full bg-popover border rounded-md shadow-lg max-h-48 overflow-y-auto">
                {emailOptions.map((opt, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`w-full text-left px-3 py-2 hover:bg-accent text-sm border-b last:border-b-0 ${
                      watch("email") === opt.email ? "bg-accent font-medium" : ""
                    }`}
                    onClick={() => handleSelectEmail(opt.email)}
                    data-testid={`email-option-${idx}`}
                  >
                    <div className="font-medium truncate">{opt.name}</div>
                    <div className="text-muted-foreground text-xs">{opt.email}</div>
                  </button>
                ))}
                <button
                  type="button"
                  className="w-full text-left px-3 py-2 hover:bg-accent text-sm text-primary font-medium"
                  onClick={() => {
                    setValue("email", "", { shouldDirty: true });
                    setShowEmailDropdown(false);
                  }}
                  data-testid="email-option-manual"
                >
                  Enter manually...
                </button>
              </div>
            )}
          </div>
          {emailOptions.length > 1 && !showEmailDropdown && (
            <p className="text-xs text-muted-foreground mt-1">
              {emailOptions.length} contacts found — click ▼ for other options
            </p>
          )}
        </div>

        <div className="space-y-2 md:col-span-1">
          <Label htmlFor="dueDate" className="font-semibold text-foreground">Due Date (Days)</Label>
          <div className="flex items-center gap-2">
            <Input id="dueDate" type="number" {...register("dueDate")} className="w-20" />
            <span className="text-muted-foreground text-sm">days after bill date</span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
