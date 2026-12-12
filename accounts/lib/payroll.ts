// Xero Payroll AU (payroll.xro/1.0) shaping. Only names, status, dates and pay totals leave the server —
// never tax file numbers, bank accounts, addresses or birth dates.
import { xeroDate } from "./reports";

export interface XeroPayRun {
  PayRunID: string;
  PayrollCalendarID?: string;
  PayRunPeriodStartDate?: string;
  PayRunPeriodEndDate?: string;
  PaymentDate?: string;
  PayRunStatus?: string;
  Wages?: number;
  Deductions?: number;
  Tax?: number;
  Super?: number;
  Reimbursement?: number;
  NetPay?: number;
  Payslips?: XeroPayslip[];
}

export interface XeroPayslip {
  PayslipID?: string;
  EmployeeID?: string;
  FirstName?: string;
  LastName?: string;
  Wages?: number;
  Deductions?: number;
  Tax?: number;
  Super?: number;
  Reimbursements?: number;
  NetPay?: number;
}

export interface XeroEmployee {
  EmployeeID: string;
  FirstName?: string;
  LastName?: string;
  Status?: string;
  StartDate?: string;
  TerminationDate?: string;
  PayrollCalendarID?: string;
}

const n = (v?: number) => v ?? 0;

export function toPayRun(r: XeroPayRun, calendars: Map<string, string>) {
  return {
    id: r.PayRunID,
    calendar: calendars.get(r.PayrollCalendarID ?? "") ?? "",
    periodStart: xeroDate(r.PayRunPeriodStartDate),
    periodEnd: xeroDate(r.PayRunPeriodEndDate),
    paymentDate: xeroDate(r.PaymentDate),
    status: r.PayRunStatus ?? "",
    wages: n(r.Wages),
    deductions: n(r.Deductions),
    tax: n(r.Tax),
    super: n(r.Super),
    reimbursement: n(r.Reimbursement),
    netPay: n(r.NetPay),
  };
}

export function toPayslip(p: XeroPayslip) {
  return {
    id: p.PayslipID ?? "",
    employee: [p.FirstName, p.LastName].filter(Boolean).join(" "),
    wages: n(p.Wages),
    deductions: n(p.Deductions),
    tax: n(p.Tax),
    super: n(p.Super),
    reimbursements: n(p.Reimbursements),
    netPay: n(p.NetPay),
  };
}

export function toEmployee(e: XeroEmployee, calendars: Map<string, string>) {
  return {
    id: e.EmployeeID,
    name: [e.FirstName, e.LastName].filter(Boolean).join(" "),
    status: e.Status ?? "",
    startDate: xeroDate(e.StartDate),
    terminationDate: xeroDate(e.TerminationDate),
    calendar: calendars.get(e.PayrollCalendarID ?? "") ?? "",
  };
}
