import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

interface AccountOption {
  id: string;
  title: string;
  fullTitle?: string;
  color: string;
}

interface AccountPickerDialogProps {
  open: boolean;
  options: AccountOption[];
  onSelect: (id: string) => void;
  title?: string;
  description?: string;
}

const colorClasses: Record<string, string> = {
  blue: "border-blue-300 hover:bg-blue-50 text-blue-700",
  green: "border-green-300 hover:bg-green-50 text-green-700",
  purple: "border-purple-300 hover:bg-purple-50 text-purple-700",
  orange: "border-orange-300 hover:bg-orange-50 text-orange-700",
};

export function AccountPickerDialog({
  open,
  options,
  onSelect,
  title = "More than one account is connected",
  description = "Which Xero account should this use? Pick one.",
}: AccountPickerDialogProps) {
  return (
    <Dialog open={open}>
      <DialogContent
        className="sm:max-w-md [&>button]:hidden"
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle data-testid="text-account-picker-title">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-2 pt-2">
          {options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onSelect(opt.id)}
              className={`w-full text-left px-4 py-3 rounded-lg border font-medium transition-colors ${colorClasses[opt.color] || "border-border hover:bg-secondary/50"}`}
              data-testid={`button-pick-account-${opt.id}`}
            >
              {opt.fullTitle || opt.title}
              <span className="block text-xs opacity-70 mt-0.5">{opt.id}</span>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
