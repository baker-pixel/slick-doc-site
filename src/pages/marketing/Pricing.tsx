import { useSeo } from "@/hooks/useSeo";
import { useState } from "react";
import { motion } from "framer-motion";
import { Check, ArrowRight, Zap, Star, Crown, Info, X } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { BackButton } from "@/components/BackButton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PricingTierModal } from "@/components/PricingTierModal";
import { pricingData, formatPriceRange } from "@/lib/pricingData";

// Plan names are "SYSTEM Foundation" / "SYSTEM Growth" / "SYSTEM Transformation" --
// the second word lowercased is exactly the tier slug /signup expects.
const tierSlug = (planName: string) => planName.split(" ")[1].toLowerCase();
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const comparisonFeatures = [
  { category: "Website & Conversion", features: [
    { name: "Website Conversion Tune-Up", foundation: true, growth: true, transformation: true },
    { name: "Landing Page Pack (3-5 pages)", foundation: false, growth: true, transformation: true },
    { name: "Full Website Rebuild", foundation: false, growth: false, transformation: true },
  ]},
  { category: "SEO & Visibility", features: [
    { name: "Local Visibility Upgrade", foundation: true, growth: true, transformation: true },
    { name: "Basic SEO Cleanup", foundation: true, growth: true, transformation: true },
    { name: "Monthly SEO Optimization", foundation: false, growth: true, transformation: true },
    { name: "Advanced SEO Program", foundation: false, growth: false, transformation: true },
    { name: "Quarterly SEO Tuning", foundation: true, growth: true, transformation: true },
  ]},
  { category: "Content & Marketing", features: [
    { name: "Monthly GBP Posts", foundation: true, growth: true, transformation: true },
    { name: "Blog Articles", foundation: "1/month", growth: "2/month", transformation: "4/month" },
    { name: "Lead Magnet Development", foundation: false, growth: false, transformation: true },
  ]},
  { category: "Automation & CRM", features: [
    { name: "Review Generation Setup", foundation: true, growth: true, transformation: true },
    { name: "Email & SMS Automation", foundation: false, growth: true, transformation: true },
    { name: "CRM Pipeline Optimization", foundation: false, growth: true, transformation: true },
    { name: "Full Funnel Buildout", foundation: false, growth: false, transformation: true },
  ]},
  { category: "Advertising & Retargeting", features: [
    { name: "Retargeting Ads Setup", foundation: false, growth: true, transformation: true },
    { name: "Sales Enablement System", foundation: false, growth: false, transformation: true },
  ]},
  { category: "Analytics & Support", features: [
    { name: "Analytics & KPI Setup", foundation: true, growth: true, transformation: true },
    { name: "Full Analytics Suite", foundation: false, growth: false, transformation: true },
    { name: "Monthly Strategy Call", foundation: false, growth: true, transformation: true },
    { name: "Retention Engine Setup", foundation: false, growth: false, transformation: true },
  ]},
];
const plans = [
  {
    name: "SYSTEM Foundation",
    level: "Level I",
    description: "For businesses with light-to-moderate gaps that need structure and optimization.",
    price: pricingData.foundation.price,
    priceSuffix: pricingData.foundation.priceSuffix,
    period: "/month",
    scoreRange: "65-100",
    icon: Zap,
    features: [
      "Website Conversion Tune-Up",
      "Local Visibility Upgrade",
      "Basic SEO Cleanup",
      "Review Generation Setup",
      "Analytics & KPI Setup",
      "Monthly Google Business Profile Posts",
      "1 Blog Article/Month",
      "Quarterly SEO Tuning",
    ],
    cta: "Get Started",
    popular: false,
  },
  {
    name: "SYSTEM Growth",
    level: "Level II",
    description: "For SMBs with moderate gaps who need activation across multiple channels.",
    price: pricingData.growth.price,
    priceSuffix: pricingData.growth.priceSuffix,
    period: "/month",
    scoreRange: "40-64",
    icon: Star,
    features: [
      "Everything in Level I",
      "Landing Page Pack (3-5 pages)",
      "Email & SMS Automation",
      "Retargeting Ads Setup",
      "CRM Pipeline Optimization",
      "2 Blogs/Month",
      "Monthly SEO Optimization",
      "Monthly Strategy Call",
    ],
    cta: "Get Started",
    popular: true,
  },
  {
    name: "SYSTEM Transformation",
    level: "Level III",
    description: "For businesses requiring a full rebuild of their digital infrastructure.",
    price: pricingData.transformation.price,
    priceSuffix: pricingData.transformation.priceSuffix,
    period: "/month",
    scoreRange: "0-39",
    icon: Crown,
    features: [
      "Everything in Level II",
      "Full Website Rebuild",
      "Advanced SEO Program",
      "Lead Magnet Development",
      "Full Funnel Buildout",
      "Sales Enablement System",
      "Retention Engine Setup",
      "Full Analytics Suite",
    ],
    cta: "Get Started",
    popular: false,
  },
];

const faqs = [
  {
    question: "What's included in the SYSTEM Gap Analysis?",
    answer: "Our comprehensive analysis evaluates your business across all six SYSTEM areas: Search & Visibility, Yield Optimization, Sequence & Nurture, Transaction Activation, Engagement & Retention, and Metrics & Improvement.",
  },
  {
    question: "Can I change plans later?",
    answer: "Absolutely! You can upgrade or downgrade your plan at any time. Changes take effect at the start of your next billing cycle.",
  },
  {
    question: "Is there a contract or commitment?",
    answer: "All plans include a 12-month commitment with $0 upfront cost. This allows us to properly implement and optimize your SYSTEM for lasting results. We're confident you'll see the value within the first few months.",
  },
  {
    question: "What if I need something custom?",
    answer: "We're happy to create custom packages for businesses with unique needs. Schedule a strategy call to discuss your requirements.",
  },
];

export default function Pricing() {
  useSeo({
    title: "Pricing | Orange Door Marketing",
    description:
      "One monthly fee, three SYSTEM levels. Start with a free Gap Analysis to find the right fit for your business.",
    path: "/pricing",
  });
  const navigate = useNavigate();
  const [selectedPlan, setSelectedPlan] = useState<string | null>(null);

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <PricingTierModal
        planName={selectedPlan}
        onClose={() => setSelectedPlan(null)}
        onGetStarted={(plan) => navigate(`/signup?tier=${tierSlug(plan)}`)}
      />

      <main className="pt-32 pb-20">
        <div className="container-wide mx-auto px-4">
          <div className="mb-6">
            <BackButton />
          </div>

          {/* Sign-up gating banner */}
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="max-w-4xl mx-auto mb-10"
          >
            <div className="rounded-2xl border-2 border-primary/30 bg-primary/5 p-6 md:p-8 flex flex-col md:flex-row items-start md:items-center gap-5 md:gap-6">
              <div className="shrink-0 w-12 h-12 rounded-full bg-primary/15 flex items-center justify-center">
                <Zap className="text-primary" size={22} />
              </div>
              <div className="flex-1">
                <h2 className="text-xl md:text-2xl font-display font-semibold text-foreground mb-1">
                  Start with a free Gap Analysis first
                </h2>
                <p className="text-muted-foreground">
                  Before signing up for a plan, take our free Gap Analysis. It only takes a few minutes,
                  and the results help us recommend the right tier for your business.
                </p>
              </div>
              <Link to="/quick-analysis" className="shrink-0">
                <Button size="lg" className="bg-cta hover:bg-cta-hover text-white">
                  Take Gap Analysis
                  <ArrowRight className="ml-2" size={18} />
                </Button>
              </Link>
            </div>
          </motion.div>

          {/* Hero */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-center max-w-3xl mx-auto mb-16"
          >
            <Badge className="mb-4 bg-primary/10 text-primary border-0">
              Simple, Transparent Pricing
            </Badge>
            <h1 className="text-4xl sm:text-5xl font-display font-semibold text-foreground mb-4">
              Invest in Growth That <span className="text-gradient">Pays for Itself</span>
            </h1>
            <p className="text-lg text-muted-foreground">
              Choose the plan that fits your business. All plans include our proven SYSTEM methodology 
              and dedicated support to help you grow.
            </p>
          </motion.div>

          {/* Pricing Cards */}
          <div className="grid md:grid-cols-3 gap-8 max-w-6xl mx-auto mb-20">
            {plans.map((plan, index) => (
              <motion.div
                key={plan.name}
                initial={{ opacity: 0, y: 30 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.1 }}
                className="relative"
              >
                {plan.popular && (
                  <div className="absolute -top-4 left-1/2 -translate-x-1/2 z-10">
                    <Badge className="bg-primary text-primary-foreground shadow-lg">
                      Most Popular
                    </Badge>
                  </div>
                )}
                <Link
                  to={`/pricing/${plan.name.split(" ")[1].toLowerCase()}`}
                  className="block h-full"
                >
                <Card 
                  className={`h-full flex flex-col transition-all duration-300 hover:shadow-xl cursor-pointer group ${
                    plan.popular 
                      ? "border-primary shadow-lg" 
                      : "border-border hover:border-primary/50"
                  }`}
                >
                  <CardHeader className="text-center pb-4">
                    <Badge variant="outline" className="w-fit mx-auto mb-3">
                      {plan.level}
                    </Badge>
                    <div className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-4 ${
                      plan.popular ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary"
                    }`}>
                      <plan.icon size={28} />
                    </div>
                    <CardTitle className="text-2xl font-display">{plan.name}</CardTitle>
                    <CardDescription className="min-h-[48px]">{plan.description}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex-1 flex flex-col">
                    <div className="text-center mb-2">
                      <span className="text-4xl font-bold text-foreground">${plan.price}</span>
                      {plan.priceSuffix && (
                        <span className="text-2xl font-display text-muted-foreground">{plan.priceSuffix}</span>
                      )}
                      <span className="text-muted-foreground">{plan.period}</span>
                    </div>
                    <p className="text-xs text-muted-foreground text-center mb-6">
                      SYSTEM Score: {plan.scoreRange}
                    </p>
                    
                    <ul className="space-y-3 mb-4 flex-1">
                      {plan.features.map((feature, i) => (
                        <li key={i} className="flex items-start gap-3">
                          <Check className="h-5 w-5 text-primary shrink-0 mt-0.5" />
                          <span className="text-sm text-muted-foreground">{feature}</span>
                        </li>
                      ))}
                    </ul>

                    <button 
                      className="flex items-center justify-center gap-2 text-sm text-primary font-medium mb-4 group-hover:underline"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedPlan(plan.name);
                      }}
                    >
                      <Info className="h-4 w-4" />
                      See detailed breakdown
                    </button>
                    
                    <Button 
                      size="lg" 
                      className={`w-full ${
                        plan.popular 
                          ? "bg-primary hover:bg-primary/90" 
                          : "bg-secondary text-foreground hover:bg-secondary/80"
                      }`}
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/signup?tier=${tierSlug(plan.name)}`);
                      }}
                    >
                      {plan.cta}
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Button>
                  </CardContent>
                </Card>
                </Link>
              </motion.div>
            ))}
          </div>

          {/* Trust Section */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4 }}
            className="text-center mb-20"
          >
            <p className="text-muted-foreground">
              All plans include a 12-month commitment. $0 upfront cost.
            </p>
          </motion.div>

          {/* Feature Comparison Table */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5 }}
            className="mb-20"
          >
            <h2 className="text-3xl font-display font-semibold text-foreground text-center mb-4">
              Compare All Features
            </h2>
            <p className="text-muted-foreground text-center mb-10 max-w-2xl mx-auto">
              See exactly what's included in each tier to find the perfect fit for your business.
            </p>
            
            <div className="overflow-x-auto">
              <Table className="w-full text-xs sm:text-sm [&_th]:px-1 [&_td]:px-1 sm:[&_th]:px-4 sm:[&_td]:px-4">
                <TableHeader>
                  <TableRow className="border-border">
                    <TableHead className="sm:w-[300px] text-foreground font-semibold">Features</TableHead>
                    <TableHead className="text-center sm:min-w-[140px]">
                      <div className="flex flex-col items-center gap-2">
                        <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                          <Zap className="h-5 w-5 text-primary" />
                        </div>
                        <span className="text-foreground font-semibold">Foundation</span>
                        <span className="text-xs text-muted-foreground">{formatPriceRange("foundation")}/mo</span>
                      </div>
                    </TableHead>
                    <TableHead className="text-center sm:min-w-[140px] bg-primary/5">
                      <div className="flex flex-col items-center gap-2">
                        <Badge className="bg-primary text-primary-foreground text-xs mb-1">Popular</Badge>
                        <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center">
                          <Star className="h-5 w-5 text-primary-foreground" />
                        </div>
                        <span className="text-foreground font-semibold">Growth</span>
                        <span className="text-xs text-muted-foreground">{formatPriceRange("growth")}/mo</span>
                      </div>
                    </TableHead>
                    <TableHead className="text-center sm:min-w-[140px]">
                      <div className="flex flex-col items-center gap-2">
                        <Badge className="bg-gradient-to-r from-amber-500 to-orange-500 text-white text-xs border-0 mb-1">Premium</Badge>
                        <div className="w-10 h-10 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 flex items-center justify-center">
                          <Crown className="h-5 w-5 text-white" />
                        </div>
                        <span className="text-foreground font-semibold">Transformation</span>
                        <span className="text-xs text-muted-foreground">{formatPriceRange("transformation")}/mo</span>
                      </div>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {comparisonFeatures.map((section, sectionIndex) => (
                    <>
                      <TableRow key={`category-${sectionIndex}`} className="bg-muted/30 border-border">
                        <TableCell colSpan={4} className="font-semibold text-foreground py-3">
                          {section.category}
                        </TableCell>
                      </TableRow>
                      {section.features.map((feature, featureIndex) => (
                        <TableRow key={`${sectionIndex}-${featureIndex}`} className="border-border hover:bg-muted/20 transition-colors">
                          <TableCell className="text-muted-foreground">{feature.name}</TableCell>
                          <TableCell className="text-center">
                            {typeof feature.foundation === 'string' ? (
                              <span className="text-sm text-foreground font-medium">{feature.foundation}</span>
                            ) : feature.foundation ? (
                              <motion.div
                                initial={{ scale: 0 }}
                                whileInView={{ scale: 1 }}
                                viewport={{ once: true }}
                                transition={{ delay: featureIndex * 0.05, type: "spring", stiffness: 400 }}
                                className="inline-flex"
                              >
                                <div className="w-6 h-6 rounded-full bg-primary/20 flex items-center justify-center">
                                  <Check className="h-4 w-4 text-primary" />
                                </div>
                              </motion.div>
                            ) : (
                              <X className="h-4 w-4 text-muted-foreground/40 mx-auto" />
                            )}
                          </TableCell>
                          <TableCell className="text-center bg-primary/5">
                            {typeof feature.growth === 'string' ? (
                              <span className="text-sm text-foreground font-medium">{feature.growth}</span>
                            ) : feature.growth ? (
                              <motion.div
                                initial={{ scale: 0 }}
                                whileInView={{ scale: 1 }}
                                viewport={{ once: true }}
                                transition={{ delay: featureIndex * 0.05, type: "spring", stiffness: 400 }}
                                className="inline-flex"
                              >
                                <div className="w-6 h-6 rounded-full bg-primary flex items-center justify-center">
                                  <Check className="h-4 w-4 text-primary-foreground" />
                                </div>
                              </motion.div>
                            ) : (
                              <X className="h-4 w-4 text-muted-foreground/40 mx-auto" />
                            )}
                          </TableCell>
                          <TableCell className="text-center">
                            {typeof feature.transformation === 'string' ? (
                              <span className="text-sm text-foreground font-medium">{feature.transformation}</span>
                            ) : feature.transformation ? (
                              <motion.div
                                initial={{ scale: 0 }}
                                whileInView={{ scale: 1 }}
                                viewport={{ once: true }}
                                transition={{ delay: featureIndex * 0.05, type: "spring", stiffness: 400 }}
                                className="inline-flex"
                              >
                                <div className="w-6 h-6 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 flex items-center justify-center">
                                  <Check className="h-4 w-4 text-white" />
                                </div>
                              </motion.div>
                            ) : (
                              <X className="h-4 w-4 text-muted-foreground/40 mx-auto" />
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </>
                  ))}
                </TableBody>
              </Table>
            </div>
          </motion.div>

          {/* FAQs */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.6 }}
            className="max-w-3xl mx-auto"
          >
            <h2 className="text-3xl font-display font-semibold text-foreground text-center mb-10">
              Frequently Asked Questions
            </h2>
            <div className="space-y-4">
              {faqs.map((faq, index) => (
                <Card key={index} className="border-border">
                  <CardContent className="pt-6">
                    <h3 className="font-semibold text-foreground mb-2">{faq.question}</h3>
                    <p className="text-muted-foreground text-sm">{faq.answer}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </motion.div>

          {/* CTA */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.7 }}
            className="text-center mt-20"
          >
            <Card className="bg-gradient-to-br from-primary/10 to-primary/5 border-primary/20 max-w-2xl mx-auto">
              <CardContent className="pt-8 pb-8">
                <h3 className="text-2xl font-display font-semibold text-foreground mb-3">
                  Not Sure Which Plan is Right?
                </h3>
                <p className="text-muted-foreground mb-6">
                  Take our free Gap Analysis to get personalized recommendations based on your business needs.
                </p>
                <div className="flex flex-col sm:flex-row gap-4 justify-center">
                  <Button size="lg" asChild>
                    <Link to="/quick-analysis">
                      Get Free Gap Analysis
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Link>
                  </Button>
                  <Button size="lg" variant="outline" asChild>
                    <Link to="/schedule">
                      Schedule a Call
                    </Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          </motion.div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
