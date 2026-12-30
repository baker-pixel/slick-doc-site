import { BOOKING_URL } from "@/lib/booking";
import { track } from "@/lib/analytics";
import { useSeo } from "@/hooks/useSeo";
import { describeError } from "@/lib/edge-error";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { BackButton } from "@/components/BackButton";
import { motion } from "framer-motion";
import { Globe, Zap, Search, MousePointer, Gauge, Loader2, CheckCircle, Download, Calendar, Mail, User, Building2, ArrowRight } from "lucide-react";
import { downloadReportPdf } from "@/lib/downloadReportPdf";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import type { ReportData } from "@/components/report/ReportConfig";
import {
  type AnalysisResult,
  buildCategoryScores,
  buildReportData,
  computeOverallScore,
  getTier,
  getTierColor,
  getTierLabel,
} from "@/lib/quickAnalysisReport";
import { READINESS_COLUMNS, type ReadinessRow } from "../../../supabase/functions/_shared/seo/reportEvidence";
import { ReportView } from "@/components/report/ReportView";
import { FollowUpCard } from "@/components/quick-analysis/FollowUpCard";
import type { FollowUpScores } from "@/lib/followUp";

const BUSINESS_TYPES = [
  "Restaurant",
  "Retail",
  "Professional Services",
  "Healthcare",
  "Other",
];

const QuickAnalysis = () => {
  useSeo({
    title: "Free Gap Analysis | Orange Door Marketing",
    description:
      "Enter your website and get a free, plain-English score of what is working, what is not, and what to fix first.",
    path: "/quick-analysis",
  });
  const navigate = useNavigate();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [url, setUrl] = useState("");
  const [validatedUrl, setValidatedUrl] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [businessType, setBusinessType] = useState("");
  // Honeypot: hidden from people, tempting to bots. Must stay empty.
  const [honeypot, setHoneypot] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [prospectId, setProspectId] = useState<string | null>(null);
  const [reportToken, setReportToken] = useState<string | null>(null);
  // Set once the visitor answers the optional follow-up questions; unlocks the last two categories.
  const [followUp, setFollowUp] = useState<FollowUpScores | null>(null);
  const [aiReadiness, setAiReadiness] = useState<ReadinessRow | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const { toast } = useToast();

  // Step 1: URL submission
  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!url) {
      toast({ title: "URL Required", description: "Please enter a website URL to analyze.", variant: "destructive" });
      return;
    }
    let vUrl = url;
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      vUrl = "https://" + url;
    }
    try { new URL(vUrl); } catch {
      toast({ title: "Invalid URL", description: "Please enter a valid website URL.", variant: "destructive" });
      return;
    }
    setValidatedUrl(vUrl);
    setStep(2);
  };

  // Step 2: Email gate submission
  const handleEmailGate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !email) {
      toast({ title: "Required Fields", description: "Please enter your name and email.", variant: "destructive" });
      return;
    }

    setIsAnalyzing(true);

    try {
      const { data, error } = await supabase.functions.invoke("analyze-website", {
        body: {
          url: validatedUrl,
          industry: businessType || undefined,
          prospect: {
            name,
            email,
            businessType: businessType || null,
          },
          hp: honeypot,
        },
      });

      if (error) {
        // supabase-js hides the function's JSON body behind a generic
        // "non-2xx" message; our edge function sends a plain-language reason.
        let message: string | undefined;
        try {
          const body = await (error as { context?: Response }).context?.json();
          if (typeof body?.error === "string") message = body.error;
        } catch { /* fall through to the generic message */ }
        throw new Error(message ?? "We couldn't analyze that website. Please check the address and try again.");
      }
      if (!data?.analysis) throw new Error("No analysis data returned");

      const analysis: AnalysisResult = data.analysis;
      const pId = data?.prospectId ?? null;
      setProspectId(pId);
      setReportToken(data?.reportToken ?? null);
      setResult(analysis);
      setStep(3);
      track("quick_analysis");

      if (pId) {
        // The report email is sent server-side by analyze-website.
        supabase
          .from("ai_readiness_scores")
          .select(READINESS_COLUMNS)
          .eq("prospect_id", pId)
          .maybeSingle()
          .then(({ data: readiness }) => {
            if (readiness) setAiReadiness(readiness as unknown as ReadinessRow);
          });
      }

      toast({ title: "Analysis Complete", description: "Your website analysis is ready!" });
    } catch (error) {
      console.error("Analysis error:", error);
      toast({
        title: "Analysis Failed",
        description: describeError(error),
        variant: "destructive",
      });
    } finally {
      setIsAnalyzing(false);
    }
  };

  const categoryScores = result ? buildCategoryScores(result, followUp) : null;
  const displayOverallScore = categoryScores ? computeOverallScore(categoryScores.scored) : 0;

  const reportViewData: ReportData | null = result
    ? buildReportData(result, {
        // The visitor's own name is not the business name ("Yash has clear opportunities").
        businessName: validatedUrl.replace(/^https?:\/\//, "").replace(/\/$/, ""),
        domain: validatedUrl.replace(/^https?:\/\//, "").replace(/\/$/, ""),
        reportDate: new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
        aiReadiness,
        followUp,
      })
    : null;

  const downloadPDF = async () => {
    if (!reportViewData || isDownloading) return;
    setIsDownloading(true);
    try {
      await downloadReportPdf(reportViewData);
    } catch (err) {
      console.error("Failed to download PDF:", err);
      toast({ title: "PDF download failed", description: "Please try again.", variant: "destructive" });
    } finally {
      setIsDownloading(false);
    }
  };

  // Mark prospect as converted
  const handleConvert = async (action: "call" | "signup") => {
    if (prospectId) {
      await supabase
        .from("prospects" as any)
        .update({ status: "converted", converted_at: new Date().toISOString() } as any)
        .eq("id", prospectId);
    }
    if (action === "call") {
      track("booking_click");
      window.location.href = BOOKING_URL;
    } else {
      navigate("/pricing");
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Header />

      <main className="pt-20">
        {/* Hero */}
        <section className="section-padding pt-6 sm:pt-8 md:pt-10 bg-gradient-to-b from-cream to-background">
          <div className="container-wide mx-auto">
            <div className="mb-4">
              <BackButton />
            </div>
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="max-w-3xl mx-auto text-center">
              <span className="eyebrow mb-4">
                Free, about a minute
              </span>
              <h1 className="section-title mb-4">
                Your Free Gap Analysis
              </h1>
              <p className="text-muted-foreground text-lg mb-8">
                Scored from what we measure on your site, then explained in plain English: what&apos;s working, what&apos;s not, and what to fix first.
              </p>

              {/* Progress indicator */}
              <div className="flex items-center justify-center gap-2 mb-8">
                {[1, 2, 3].map((s) => (
                  <div key={s} className="flex items-center gap-2">
                    <div className={`h-8 w-8 rounded-full flex items-center justify-center text-sm font-bold transition-colors ${
                      step >= s ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                    }`}>
                      {step > s ? <CheckCircle className="h-4 w-4" /> : s}
                    </div>
                    {s < 3 && <div className={`w-8 h-0.5 ${step > s ? "bg-primary" : "bg-muted"}`} />}
                  </div>
                ))}
              </div>
            </motion.div>
          </div>
        </section>

        {/* Step Content */}
        <section className="section-padding pb-24">
          <div className="container-wide mx-auto max-w-2xl">

            {/* STEP 1 — URL Input */}
            {step === 1 && (
              <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
                <Card className="border-border shadow-lg">
                  <CardContent className="p-6 sm:p-10">
                    <div className="text-center mb-6">
                      <Globe className="h-12 w-12 text-primary mx-auto mb-3" />
                      <h2 className="text-xl font-semibold mb-1">Enter Your Website</h2>
                      <p className="text-muted-foreground text-sm">We&apos;ll analyze it and show you exactly where you&apos;re leaving customers on the table.</p>
                    </div>
                    <form onSubmit={handleUrlSubmit} className="space-y-4">
                      <div className="relative">
                        <Globe className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
                        <Input
                          type="text"
                          placeholder="yourbusiness.com"
                          value={url}
                          onChange={(e) => setUrl(e.target.value)}
                          className="pl-10 h-12 text-base"
                        />
                      </div>
                      <Button type="submit" size="lg" className="w-full h-12 bg-cta hover:bg-cta-hover text-white">
                        <Zap className="mr-2 h-4 w-4" />
                        Analyze My Website
                        <ArrowRight className="ml-2 h-4 w-4" />
                      </Button>
                    </form>
                    <p className="text-xs text-muted-foreground text-center mt-4">Free • No credit card • Results in under 60 seconds</p>
                  </CardContent>
                </Card>
              </motion.div>
            )}

            {/* STEP 2 — Email Gate */}
            {step === 2 && (
              <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
                <Card className="border-border shadow-lg">
                  <CardContent className="p-6 sm:p-10">
                    {!isAnalyzing ? (
                      <>
                        <div className="text-center mb-6">
                          <Mail className="h-12 w-12 text-primary mx-auto mb-3" />
                          <h2 className="text-xl font-semibold mb-1">Almost There!</h2>
                          <p className="text-muted-foreground text-sm">
                            Tell us where to send your free report so you can reference it later.
                          </p>
                        </div>
                        <form onSubmit={handleEmailGate} className="space-y-4">
                          <input
                            type="text"
                            name="company_website"
                            tabIndex={-1}
                            autoComplete="off"
                            aria-hidden="true"
                            value={honeypot}
                            onChange={(e) => setHoneypot(e.target.value)}
                            style={{ position: "absolute", left: "-9999px", width: 1, height: 1, opacity: 0 }}
                          />
                          <div className="relative">
                            <User className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
                            <Input
                              type="text"
                              placeholder="Your full name"
                              value={name}
                              onChange={(e) => setName(e.target.value)}
                              className="pl-10 h-12 text-base"
                              required
                            />
                          </div>
                          <div className="relative">
                            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
                            <Input
                              type="email"
                              placeholder="you@yourbusiness.com"
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              className="pl-10 h-12 text-base"
                              required
                            />
                          </div>
                          <Select value={businessType} onValueChange={setBusinessType}>
                            <SelectTrigger className="h-12">
                              <Building2 className="h-5 w-5 text-muted-foreground mr-2" />
                              <SelectValue placeholder="What type of business?" />
                            </SelectTrigger>
                            <SelectContent>
                              {BUSINESS_TYPES.map((bt) => (
                                <SelectItem key={bt} value={bt}>{bt}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Button type="submit" size="lg" className="w-full h-12 bg-cta hover:bg-cta-hover text-white">
                            Generate My Free Report
                            <ArrowRight className="ml-2 h-4 w-4" />
                          </Button>
                        </form>
                        <p className="text-xs text-muted-foreground text-center mt-4">
                          We&apos;ll email you a copy. No spam, just your report.
                        </p>
                      </>
                    ) : (
                      <div className="text-center py-12">
                        <Loader2 className="h-12 w-12 animate-spin text-primary mx-auto mb-4" />
                        <h2 className="text-xl font-semibold mb-2">Generating Your Report...</h2>
                        <p className="text-muted-foreground">Our AI is analyzing {validatedUrl}. This usually takes 30-60 seconds.</p>
                        <div className="mt-6 flex flex-col gap-2 text-sm text-muted-foreground max-w-xs mx-auto">
                          <div className="flex items-center gap-2"><Search className="h-4 w-4 text-primary" /> Checking how easy you are to find on Google...</div>
                          <div className="flex items-center gap-2"><MousePointer className="h-4 w-4 text-primary" /> Looking at how well your site turns visitors into customers...</div>
                          <div className="flex items-center gap-2"><Gauge className="h-4 w-4 text-primary" /> Testing how fast and smooth your website runs...</div>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </motion.div>
            )}

            {/* STEP 3 — Report */}
            {step === 3 && result && (
              <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="space-y-8 max-w-4xl mx-auto">
                {/* Download + Tier Badge */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div className={`inline-flex items-center gap-2 px-4 py-2 rounded-full border text-sm font-medium ${getTierColor(getTier(displayOverallScore))}`}>
                    Recommended: {getTierLabel(getTier(displayOverallScore))} Tier
                  </div>
                  <Button onClick={downloadPDF} disabled={isDownloading} variant="outline" className="gap-2">
                    {isDownloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    Download PDF
                  </Button>
                </div>

                {/* Report -- same component tree the full 11-step form's report
                    uses, so a quick scan and a deep-dive form never show a
                    differently-shaped report for what's conceptually the same thing. */}
                {reportViewData && (
                  <div className="rounded-2xl border border-border overflow-hidden text-left">
                    <ReportView data={reportViewData} hideFooterCta />
                  </div>
                )}

                {/* Optional step 2: unlocks Sequence & Nurture and Transaction Activation. */}
                {reportToken && !followUp && (
                  <FollowUpCard
                    token={reportToken}
                    onComplete={({ scores }) => {
                      setFollowUp(scores);
                      toast({ title: "Full score unlocked", description: "Your report now covers all six areas." });
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  />
                )}

                {/* CTA -- the only "book a call" ask on this page; ReportView's
                    own footer CTA is suppressed above so it isn't asked twice in a row. */}
                <Card className="border-primary/30 bg-primary/5">
                  <CardContent className="p-8 text-center">
                    <h3 className="text-xl font-semibold mb-2">Want us to fix all of this for you?</h3>
                    <p className="text-muted-foreground mb-6 max-w-lg mx-auto">
                      Orange Door handles your entire marketing — SEO, content, social media, email campaigns, and monthly reports. You don&apos;t need to lift a finger.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-3 justify-center">
                      <Button size="lg" className="bg-cta hover:bg-cta-hover text-white" onClick={() => handleConvert("call")}>
                        <Calendar className="mr-2 h-4 w-4" />
                        Book a Free Strategy Call
                      </Button>
                      <Button size="lg" variant="outline" onClick={() => handleConvert("signup")}>
                        Sign Up Now
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            )}
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
};

export default QuickAnalysis;
