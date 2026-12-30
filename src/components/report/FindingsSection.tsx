import { addJargonExplanations } from "@/lib/jargonHelper";
import type { ReportData } from "./ReportConfig";

/** The measured problems behind the scores. */
export function FindingsSection({ evidence }: { evidence: NonNullable<ReportData["evidence"]> }) {
  const pages = `${evidence.pagesChecked} page${evidence.pagesChecked === 1 ? "" : "s"}`;
  return (
    <section className="bg-white px-5 py-10 sm:px-10 sm:py-12 md:px-14 border-b border-[rgba(0,0,0,0.06)]">
      <div className="max-w-3xl">
        <p className="text-[#0F6E56] text-[11px] tracking-[0.12em] uppercase font-semibold mb-2">The evidence</p>
        <h2 style={{ fontFamily: "'DM Serif Display', serif" }} className="text-[26px] text-[#1A1D23] leading-[1.2] mb-2">
          What we found on your site
        </h2>
        <p className="text-[13px] text-[#8A8F9B] mb-6">
          We checked {pages}.
          {evidence.limited && " Your site needs JavaScript to show its content, so some things could not be checked."}
        </p>
        {evidence.items.length === 0 ? (
          <p className="text-[13.5px] text-[#4A4F5C]">No problems found by the checks we run.</p>
        ) : (
          <div className="border border-[rgba(0,0,0,0.08)] rounded-xl overflow-hidden">
            {evidence.items.map((item) => (
              <div key={item.title} data-pdf-keep className="px-5 py-4 border-b border-[rgba(0,0,0,0.06)] last:border-b-0">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-[13.5px] font-medium text-[#1A1D23]">{addJargonExplanations(item.title)}</p>
                  <span className={`text-[10px] font-semibold uppercase tracking-[0.1em] px-2.5 py-1 rounded-full shrink-0 ${item.severity === "Critical" ? "bg-[#FDEAEA] text-[#A32D2D]" : "bg-[#FAEEDA] text-[#854F0B]"}`}>
                    {item.severity}
                  </span>
                </div>
                {item.detail && <p className="text-[12.5px] text-[#6B7280] leading-[1.55] mt-1">{addJargonExplanations(item.detail)}</p>}
                {item.pages !== undefined && evidence.pagesChecked > 1 && (
                  <p className="text-[11px] text-[#8A8F9B] mt-1">Found on {item.pages} of {pages}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
