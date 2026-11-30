import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { Header } from "@/components/Header";
import { Hero } from "@/components/Hero";
import { Stats } from "@/components/Stats";
import { About } from "@/components/About";
import { WhyUs } from "@/components/WhyUs";
import { SystemSection } from "@/components/SystemSection";
import { Pricing } from "@/components/Pricing";
import { Faq } from "@/components/Faq";
import { StickyCta } from "@/components/StickyCta";
import { useSeo } from "@/hooks/useSeo";
import { Contact } from "@/components/Contact";
import { ClientLoginCTA } from "@/components/ClientLoginCTA";
import { Footer } from "@/components/Footer";

const Index = () => {
  useSeo({
    title: "Orange Door Marketing | Done-For-You Digital Marketing for East Tennessee SMBs",
    description:
      "Orange Door runs your entire digital marketing with our done-for-you 6-Step SYSTEM. Start with a free Gap Analysis. Built for East Tennessee small businesses.",
    path: "/",
  });
  // Arriving from another page via "/#pricing" etc.: the sections mount after the
  // lazy chunk loads, so the browser's own hash scroll misses them.
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const t = setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView(), 100);
    return () => clearTimeout(t);
  }, [hash]);

  return (
    <div className="min-h-screen">
      <Header />
      <main>
        <Hero />
        <Stats />
        <About />
        <WhyUs />
        <SystemSection />
        <Pricing />
        <Faq />
        <ClientLoginCTA />
        <Contact />
      </main>
      <Footer />
      <StickyCta />
    </div>
  );
};

export default Index;
