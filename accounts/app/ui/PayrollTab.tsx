"use client";

import { useState } from "react";
import { ErrorBox, Loading, SortTh, byField, fmt, sortRows, useApi, useSort } from "./shared";

interface PayRun {
  id: string; calendar: string; periodStart: string; periodEnd: string; paymentDate: string; status: string;
  wages: number; deductions: number; tax: number; super: number; reimbursement: number; netPay: number;
}
interface Payslip { id: string; employee: string; wages: number; deductions: number; tax: number; super: number; reimbursements: number; netPay: number }
interface Employee { id: string; name: string; status: string; startDate: string; terminationDate: string; calendar: string }

export function PayrollTab({ org }: { org: string }) {
  const [view, setView] = useState<"runs" | "employees">("runs");
  return (
    <>
      <div className="filters">
        <div className="seg">
          <button className={view === "runs" ? "on" : ""} onClick={() => setView("runs")}>Pay runs</button>
          <button className={view === "employees" ? "on" : ""} onClick={() => setView("employees")}>Employees</button>
        </div>
        <span className="lock">🔒 Accounts only</span>
      </div>
      {view === "runs" ? <PayRuns org={org} /> : <Employees org={org} />}
    </>
  );
}

function PayRuns({ org }: { org: string }) {
  const [open, setOpen] = useState<PayRun | null>(null);
  const { data, error, loading } = useApi<{ payRuns: PayRun[] }>(`/api/${org}/payroll/payruns`);
  const { sort, toggle } = useSort();
  const th = (label: string, k: string, className?: string) => (
    <SortTh label={label} k={k} sort={sort} onSort={toggle} className={className} />
  );

  if (open) return <PayRunDetail org={org} run={open} onBack={() => setOpen(null)} />;

  return (
    <>
      <ErrorBox error={error} />
      <Loading on={loading} />
      {data && (
        <div className="table-scroll">
          <p className="hint">Click a pay run for payslips</p>
          <table>
            <thead>
              <tr>
                {th("Payment date", "paymentDate")}
                {th("Period", "periodStart")}
                {th("Calendar", "calendar")}
                {th("Status", "status")}
                {th("Wages", "wages", "num")}
                {th("Tax", "tax", "num")}
                {th("Super", "super", "num")}
                {th("Deductions", "deductions", "num")}
                {th("Net pay", "netPay", "num")}
              </tr>
            </thead>
            <tbody>
              {sortRows(data.payRuns, sort, byField).map((r) => (
                <tr key={r.id} className="click" onClick={() => setOpen(r)}>
                  <td className="link">{r.paymentDate}</td>
                  <td>{r.periodStart} ~ {r.periodEnd}</td>
                  <td>{r.calendar}</td>
                  <td>{r.status === "POSTED" ? "Posted" : r.status === "DRAFT" ? "Draft" : r.status}</td>
                  <td className="num">{fmt(r.wages)}</td>
                  <td className="num">{fmt(r.tax)}</td>
                  <td className="num">{fmt(r.super)}</td>
                  <td className="num">{fmt(r.deductions)}</td>
                  <td className="num strong">{fmt(r.netPay)}</td>
                </tr>
              ))}
              {data.payRuns.length === 0 && <tr><td colSpan={9} className="muted">No pay runs</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function PayRunDetail({ org, run, onBack }: { org: string; run: PayRun; onBack: () => void }) {
  const { data, error, loading } = useApi<{ payslips: Payslip[] }>(`/api/${org}/payroll/payruns/${run.id}`);
  const { sort, toggle } = useSort();
  const th = (label: string, k: string, className?: string) => (
    <SortTh label={label} k={k} sort={sort} onSort={toggle} className={className} />
  );
  return (
    <>
      <div className="filters">
        <button className="btn" onClick={onBack}>← Back</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>{run.paymentDate} · {run.calendar}</h2>
      </div>
      <div className="aging-cards">
        <div className="card"><span className="muted">Wages</span><b>{fmt(run.wages)}</b></div>
        <div className="card"><span className="muted">Tax</span><b>{fmt(run.tax)}</b></div>
        <div className="card"><span className="muted">Super</span><b>{fmt(run.super)}</b></div>
        <div className="card total"><span className="muted">Net pay</span><b>{fmt(run.netPay)}</b></div>
      </div>
      <ErrorBox error={error} />
      <Loading on={loading} />
      {data && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {th("Employee", "employee")}
                {th("Wages", "wages", "num")}
                {th("Tax", "tax", "num")}
                {th("Super", "super", "num")}
                {th("Deductions", "deductions", "num")}
                {th("Reimb.", "reimbursements", "num")}
                {th("Net pay", "netPay", "num")}
              </tr>
            </thead>
            <tbody>
              {sortRows(data.payslips, sort, byField).map((p) => (
                <tr key={p.id}>
                  <td>{p.employee}</td>
                  <td className="num">{fmt(p.wages)}</td>
                  <td className="num">{fmt(p.tax)}</td>
                  <td className="num">{fmt(p.super)}</td>
                  <td className="num">{fmt(p.deductions)}</td>
                  <td className="num">{p.reimbursements ? fmt(p.reimbursements) : ""}</td>
                  <td className="num strong">{fmt(p.netPay)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Employees({ org }: { org: string }) {
  const [showAll, setShowAll] = useState(false);
  const { data, error, loading } = useApi<{ employees: Employee[] }>(`/api/${org}/payroll/employees`);
  const { sort, toggle } = useSort();
  const th = (label: string, k: string, className?: string) => (
    <SortTh label={label} k={k} sort={sort} onSort={toggle} className={className} />
  );
  const rows = sortRows((data?.employees ?? []).filter((e) => showAll || e.status === "ACTIVE"), sort, byField);
  return (
    <>
      <label className="check" style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
        Include terminated
      </label>
      <ErrorBox error={error} />
      <Loading on={loading} />
      {data && (
        <div className="table-scroll">
          <table>
            <thead><tr>{th("Name", "name")}{th("Status", "status")}{th("Start", "startDate")}{th("End", "terminationDate")}{th("Calendar", "calendar")}</tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td>{e.name}</td>
                  <td>{e.status === "ACTIVE" ? "Active" : e.status === "TERMINATED" ? "Terminated" : e.status}</td>
                  <td>{e.startDate}</td>
                  <td>{e.terminationDate}</td>
                  <td className="muted">{e.calendar}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={5} className="muted">None</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
