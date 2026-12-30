import { cn } from "@hetal/ui";
import { LOGO_MARK } from "./logoMark";

export function Mark({ size = 32 }: { size?: number }) {
  return <img src={LOGO_MARK} width={size} height={size} alt="" className="shrink-0" />;
}

/** The mark with the shop's lettering: brown capitals, "HOMEMADE" spread beneath. */
export function Logo({ className, large, subtitle = "We serve joy · Order desk" }: { className?: string; large?: boolean; subtitle?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <Mark size={large ? 56 : 38} />
      <span className="leading-none">
        <span className={cn("block font-semibold tracking-wide text-[#6b4319]", large ? "text-3xl" : "text-xl")}>HETALS</span>
        <span className={cn("block tracking-[0.34em] text-[#6b4319]", large ? "text-[13px]" : "text-[9px]")}>HOMEMADE</span>
        <span className="mt-1 block text-[11px] text-slate-500">{subtitle}</span>
      </span>
    </span>
  );
}
