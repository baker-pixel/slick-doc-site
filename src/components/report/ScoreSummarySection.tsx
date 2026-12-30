import { motion } from "framer-motion";
import { CheckCircle2, XCircle } from "lucide-react";
import { usePrintMode } from "./PrintModeContext";
import { scoreToStatus, type ReportData } from "./ReportConfig";

interface Props {
  currentScore: number;
  aiReadinessScore?: number;
  readinessChecks?: ReportData["readinessChecks"];
  weakestPillar?: { label: string; score: number };
}

export function ScoreSummarySection({ currentScore, aiReadinessScore, readinessChecks, weakestPillar }: Props) {
  const printMode = usePrintMode();
  const reveal = printMode
    ? { animate: { opacity: 1, y: 0 } }
    : { initial: { opacity: 0, y: 20 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true } };

  const stats: { label: string; value: string; sub: string }[] = [
    { label: "Composite score", value: `${currentScore}/100`, sub: `${scoreToStatus(currentScore)} on our 0-100 scale` },
  ];
  if (typeof aiReadinessScore === "number") {
    stats.push({
      label: "AI readiness · you control",
      value: `${aiReadinessScore}/100`,
      sub: aiReadinessScore >= 60 ? "AI can read your site" : aiReadinessScore >= 30 ? "AI can partly read your site" : "AI struggles to read your site",
    });
    // No mention test is run for this report, so say so instead of inventing a number.
    stats.push({ label: "AI visibility · you influence", value: "—", sub: "Not measured in this report" });
  }
  if (weakestPillar) {
    stats.push({ label: "Weakest area", value: `${weakestPillar.score}/100`, sub: weakestPillar.label });
  }

  return (
    <section className="bg-white px-5 py-10 sm:px-10 sm:py-12 md:px-14 border-b border-[rgba(0,0,0,0.06)]">
      <div className="max-w-3xl">
        <motion.div {...reveal}>
          {/* Tailwind needs full class names in the source, so no template-literal grid-cols */}
          <div data-pdf-keep className={`grid grid-cols-1 gap-3 ${stats.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
            {stats.map((s) => (
              <div key={s.label} className="border border-[rgba(0,0,0,0.08)] rounded-lg px-4 py-3">
                <p className="text-[11px] text-[#8A8F9B] mb-1">{s.label}</p>
                <p style={{ fontFamily: "'DM Serif Display', serif" }} className="text-[22px] text-[#1A1D23] leading-none mb-1">{s.value}</p>
                <p className="text-[11px] font-medium text-[#4A4F5C]">{s.sub}</p>
              </div>
            ))}
          </div>
          {readinessChecks && (
            <ul data-pdf-keep className="mt-4 space-y-1.5">
              {readinessChecks.map((c) => (
                <li key={c.label} className="flex items-center gap-2 text-[12.5px] text-[#4A4F5C]">
                  {c.ok ? <CheckCircle2 size={15} className="text-[#1D9E75] shrink-0" /> : <XCircle size={15} className="text-[#E24B4A] shrink-0" />}
                  {c.label}: <span className="font-semibold">{c.ok ? "Yes" : "Not yet"}</span>
                </li>
              ))}
            </ul>
          )}
        </motion.div>
      </div>
    </section>
  );
}
