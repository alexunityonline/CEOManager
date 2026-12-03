import { LABELS, type LabelId } from "@/lib/board";
import { cn } from "@/lib/utils";

const byId = Object.fromEntries(LABELS.map((l) => [l.id, l]));

export function LabelChip({ id, className }: { id: LabelId; className?: string }) {
  const label = byId[id];
  if (!label) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-sm px-1.5 py-px text-[11px] leading-4 font-medium whitespace-nowrap",
        label.className,
        className,
      )}
    >
      {label.name}
    </span>
  );
}
