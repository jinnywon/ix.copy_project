// Mock data types to match the expected structure
export interface ServiceItem {
  id: string;
  itemCode: string; // 'Cleaning', 'bm', 'Gardening'
  description: string;
  quantity: number;
  unitAmount: number;
  accountCode: string; // '200', '212'
  taxType: string; // 'OUTPUT'
  frequency: 'Weekly' | 'Fortnightly' | 'Monthly' | 'Custom';
  perServiceAmount: number;
}

export interface ParsedQuote {
  spNumber: string;
  address: string;
  strataManager: string;
  companyName: string;
  email?: string;
  quoteNumber: string;
  teamCode: string;
  quoteDate: string;
  lineItems: ServiceItem[];
  isTeamForce?: boolean;
  isStantonHillierParkerWorkOrder?: boolean;
}

export interface ContactData {
  name: string;
  email: string;
  dueDate: number;
}

export const TEAM_CODES = ['TF', 'G2', 'G4', 'S1', 'S2', 'S3', 'S4', 'S5', 'WWW', 'C1', 'C2', 'C3', 'C4'];   // 2026-10-01 W1, W2 -> WWW (사용자 요청)
