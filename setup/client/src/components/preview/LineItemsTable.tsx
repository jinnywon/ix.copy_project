import { ServiceItem } from "@shared/types";
import { teamReferenceCode } from "@shared/xeroSetupRules";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface LineItemsTableProps {
  items: ServiceItem[];
  teamCode: string;
}

export function LineItemsTable({ items, teamCode }: LineItemsTableProps) {
  const totalMonthly = items.reduce((sum, item) => sum + item.unitAmount, 0);

  // Helper to format currency
  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(amount);
  };

  if (!items.length) return null;

  return (
    <Card className="border shadow-sm mt-6">
      <CardHeader className="pb-4 border-b bg-secondary/10 flex flex-row items-center justify-between">
        <CardTitle className="text-lg font-medium flex items-center gap-2">
          <span className="h-6 w-1 bg-chart-1 rounded-full inline-block" />
          Line Items Preview
        </CardTitle>
        <Badge variant="outline" className="text-xs font-normal">
          Ref: {teamCode ? `${teamReferenceCode(teamCode, items)} [Month Year]` : "[Month Year]"}
        </Badge>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-[100px]">Item Code</TableHead>
              <TableHead>Description</TableHead>
              {/* Per Service column removed */}
              <TableHead className="text-right">Monthly</TableHead>
              <TableHead className="text-right w-[80px]">Account</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.id} className="group">
                <TableCell className="font-medium text-xs text-muted-foreground">{item.itemCode}</TableCell>
                <TableCell className="whitespace-pre-line text-sm py-3 leading-snug">
                  {item.id === "separator" ? "----------------------------------------" : item.description}
                </TableCell>
                {/* Per Service column removed */}
                <TableCell className="text-right font-medium font-mono">
                  {/* Don't show amount for zero-value items like separators */}
                  {item.unitAmount > 0 ? formatCurrency(item.unitAmount) : ''}
                </TableCell>
                <TableCell className="text-right text-xs text-muted-foreground">
                  {item.accountCode}
                </TableCell>
              </TableRow>
            ))}
            
            <TableRow className="bg-secondary/20 hover:bg-secondary/30 font-medium">
              <TableCell colSpan={2} className="text-right text-muted-foreground">Total (Ex GST)</TableCell>
              <TableCell className="text-right text-lg text-primary font-bold">
                {formatCurrency(totalMonthly)}
              </TableCell>
              <TableCell></TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
