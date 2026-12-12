import { ParsedQuote, ServiceItem } from "@shared/types";

// Mock content of a PDF file as described in the prompt
const MOCK_PDF_TEXT = `
Cleaning and Gardening Services Proposal for
SP 7421 (34 Morwick St Strathfield) Conti Strata
Quote No: 26-S30649 | Quoted on 07/02/2026
Email: manager@contistrata.com.au

Services proposed:
Cost of Weekly Cleaning Service: $79.74+gst per service
Cost of Fortnightly Cleaning Service: $93.74+gst per service
Cost of Weekly Bins Service: $46.55+gst per service
Bins out/in- Thur/Fri (R-Weekly,Y-W2,G-W1), Fortnightly
Bins wash & disinfect clean
Cost of 18 visits per annum Garden Maintenance: $106.34+gst per service
Apr to Sep – Monthly (6 visits)
Oct to Mar - 2 visits per month (12 visits)
`;

export async function parsePdfDocument(file: File): Promise<ParsedQuote> {
  // In a real app, we would upload the file to the server and parse it.
  // Here we simulate the parsing with the mock text above to demonstrate the regex logic.
  
  // Simulate network delay
  await new Promise(resolve => setTimeout(resolve, 1500));
  
  const text = MOCK_PDF_TEXT;
  
  // 1. Extract Header Fields
  const spMatch = text.match(/SP\s*(\d+)/);
  const spNumber = spMatch ? spMatch[1] : "";
  
  // Address is inside parentheses after SP number line
  const addressMatch = text.match(/\(([^)]+)\)/);
  const address = addressMatch ? addressMatch[1] : "";
  
  // Strata Manager is after the closing parenthesis
  const smMatch = text.match(/\)[ \t]*([^\n\r]+)/);
  const strataManager = smMatch ? smMatch[1].trim() : "";
  
  const quoteMatch = text.match(/Quote No:\s*(\d{2})-([A-Z]\d)(\d+)/);
  const quoteNumber = quoteMatch ? quoteMatch[0].replace("Quote No:", "").trim() : "";
  const teamCode = quoteMatch ? quoteMatch[2] : ""; // e.g. S3
  
  const dateMatch = text.match(/Quoted on\s*(\d{2}\/\d{2}\/\d{4})/);
  const quoteDate = dateMatch ? dateMatch[1] : "";

  // Email extraction
  // Look for email pattern, prioritizing "Email:" prefix if present
  let email = "";
  const emailPrefixMatch = text.match(/Email:\s*([a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,6})/);
  if (emailPrefixMatch) {
    email = emailPrefixMatch[1];
  } else {
    // Fallback to finding any email
    const anyEmailMatch = text.match(/([a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,6})/);
    if (anyEmailMatch) {
      email = anyEmailMatch[1];
    }
  }

  // 2. Extract Line Items
  let lineItems: ServiceItem[] = [];
  
  // Weekly Cleaning
  const weeklyCleaning = text.match(/Cost of Weekly Cleaning Service:\s*\$([\d.]+)/);
  if (weeklyCleaning) {
    const amount = parseFloat(weeklyCleaning[1]);
    const monthly = (amount * 52) / 12;
    lineItems.push({
      id: "1",
      itemCode: "Cleaning",
      description: `Weekly Cleaning\n${amount.toFixed(2)}/${monthly.toFixed(2)}`,
      quantity: 1,
      unitAmount: parseFloat(monthly.toFixed(2)),
      accountCode: "200",
      taxType: "OUTPUT",
      frequency: "Weekly",
      perServiceAmount: amount
    });
  }

  // Fortnightly Cleaning
  const fortnightlyCleaning = text.match(/Cost of Fortnightly Cleaning Service:\s*\$([\d.]+)/);
  if (fortnightlyCleaning) {
    const amount = parseFloat(fortnightlyCleaning[1]);
    const monthly = (amount * 26) / 12;
    lineItems.push({
      id: "2",
      itemCode: "Cleaning",
      description: `Fortnightly Cleaning\nW1, W2\n${amount.toFixed(2)}/${monthly.toFixed(2)}`,
      quantity: 1,
      unitAmount: parseFloat(monthly.toFixed(2)),
      accountCode: "200",
      taxType: "OUTPUT",
      frequency: "Fortnightly",
      perServiceAmount: amount
    });
  }
  
  // Bins
  const bins = text.match(/Cost of Weekly Bins Service:\s*\$([\d.]+)/);
  if (bins) {
    const amount = parseFloat(bins[1]);
    const monthly = (amount * 52) / 12;
    
    lineItems.push({
      id: "3",
      itemCode: "bm",
      description: `Bin management\nBins out/in- Thur/Fri (R-Weekly,Y-W2,G-W1), Fortnightly\nBins wash & disinfect clean\n${amount.toFixed(2)}/${monthly.toFixed(2)}`,
      quantity: 1,
      unitAmount: parseFloat(monthly.toFixed(2)),
      accountCode: "200",
      taxType: "OUTPUT",
      frequency: "Weekly",
      perServiceAmount: amount
    });
  }

  // Garden
  const garden = text.match(/Cost of (\d+) visits per annum Garden Maintenance:\s*\$([\d.]+)/);
  if (garden) {
    const visits = parseInt(garden[1]);
    const amount = parseFloat(garden[2]);
    const monthly = (amount * visits) / 12;
    
    lineItems.push({
      id: "4",
      itemCode: "Gardening",
      description: `Garden Maintenance\n${visits} visits per annum\nApr to Sep – Monthly (6 visits)\nOct to Mar - 2 visits per month (12 visits)\n${amount.toFixed(2)}/service\n${monthly.toFixed(2)}/month`,
      quantity: 1,
      unitAmount: parseFloat(monthly.toFixed(2)),
      accountCode: "212",
      taxType: "OUTPUT",
      frequency: "Custom",
      perServiceAmount: amount
    });
  }

  // 3. Add Extra Line Items
  
  // Start date code (MMYY from StartDate/QuoteDate)
  // Logic: "Start Date" usually refers to the contract start. 
  // The prompt says: "Description: "MMYY" format (2-digit month + 2-digit year of the StartDate)"
  // And "StartDate: Always 30th of current month".
  // Let's assume the StartDate logic mentioned in the prompt (30th of current month of parsing).
  
  const today = new Date();
  let startMonth = today.getMonth() + 1; // 1-12
  let startYear = today.getFullYear();
  
  // If today > 30th, use next month (per prompt rules)
  if (today.getDate() > 30) {
    startMonth++;
    if (startMonth > 12) {
      startMonth = 1;
      startYear++;
    }
  }
  
  const mmyy = `${startMonth.toString().padStart(2, '0')}${startYear.toString().slice(-2)}`;
  
  lineItems.push({
    id: "date-code",
    itemCode: "",
    description: mmyy,
    quantity: 0,
    unitAmount: 0,
    accountCode: "",
    taxType: "NONE",
    frequency: "Custom",
    perServiceAmount: 0
  });

  // Separator line
  lineItems.push({
    id: "separator",
    itemCode: ".",
    description: "----------------------------------------",
    quantity: 0,
    unitAmount: 0,
    accountCode: "",
    taxType: "NONE",
    frequency: "Custom",
    perServiceAmount: 0
  });

  return {
    spNumber,
    address,
    strataManager,
    companyName: strataManager,
    quoteNumber,
    teamCode,
    quoteDate,
    email,
    lineItems
  };
}
