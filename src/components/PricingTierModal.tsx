import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ArrowRight, Check, Zap, Star, Crown } from "lucide-react";
import { pricingData } from "@/lib/pricingData";


interface FeatureDetail {
  title: string;
  description: string;
}

interface PlanDetails {
  name: string;
  level: string;
  price: number;
  priceSuffix?: string;
  description: string;
  scoreRange: string;
  icon: typeof Zap;
  features: FeatureDetail[];
  popular: boolean;
}

const planDetails: Record<string, PlanDetails> = {
  "SYSTEM Foundation": {
    name: "SYSTEM Foundation",
    level: "Level I",
    price: pricingData.foundation.price,
    description: "For businesses with light-to-moderate gaps that need structure and optimization.",
    scoreRange: "65-100",
    icon: Zap,
    popular: false,
    features: [
      {
        title: "Monthly Google Business Profile Posts",
        description: "We publish regular posts to your Google Business Profile to keep it active and help nearby customers find you."
      },
      {
        title: "SEO Work",
        description: "We do ongoing SEO work on your site and listings to help you show up in search."
      },
      {
        title: "Google Analytics Setup",
        description: "We set up Google Analytics so you can see where your leads come from."
      },
      {
        title: "Website Conversion Tune-Up",
        description: "We improve your existing website so more visitors turn into leads."
      }
    ]
  },
  "SYSTEM Growth": {
    name: "SYSTEM Growth",
    level: "Level II",
    price: pricingData.growth.price,
    priceSuffix: pricingData.growth.priceSuffix,
    description: "For SMBs with moderate gaps who need activation across multiple channels.",
    scoreRange: "40-64",
    icon: Star,
    popular: true,
    features: [
      {
        title: "Everything in Foundation",
        description: "Monthly Google Business Profile posts, SEO work, Google Analytics setup and the website conversion tune-up."
      },
      {
        title: "Landing Page Pack (3-5 pages)",
        description: "We design and build 3-5 landing pages for your key services, offers or audiences."
      },
      {
        title: "Lead Outreach",
        description: "We reach out to prospective customers on your behalf."
      },
      {
        title: "Email Follow-Up",
        description: "We follow up with your leads by email so they don't go cold."
      },
      {
        title: "Social Posting",
        description: "We post for you to Instagram, Facebook, LinkedIn and X."
      }
    ]
  },
  "SYSTEM Transformation": {
    name: "SYSTEM Transformation",
    level: "Level III",
    price: pricingData.transformation.price,
    priceSuffix: pricingData.transformation.priceSuffix,
    description: "For businesses requiring a full rebuild of their digital infrastructure.",
    scoreRange: "0-39",
    icon: Crown,
    popular: false,
    features: [
      {
        title: "Everything in Growth",
        description: "All Growth features except the website tune-up and landing page pack, which the rebuild replaces."
      },
      {
        title: "Full Website Rebuild",
        description: "We rebuild your website from the ground up."
      },
      {
        title: "Ongoing Website Management",
        description: "After the rebuild, we keep managing your site month to month."
      }
    ]
  }
};

interface PricingTierModalProps {
  planName: string | null;
  onClose: () => void;
  onGetStarted?: (planName: string) => void;
}

export function PricingTierModal({ planName, onClose, onGetStarted }: PricingTierModalProps) {
  const plan = planName ? planDetails[planName] : null;

  if (!plan) return null;

  const IconComponent = plan.icon;

  return (
    <Dialog open={!!planName} onOpenChange={() => onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] p-0 flex flex-col overflow-hidden">
        <DialogHeader className="p-6 pb-4 border-b border-border bg-background z-10 shrink-0">
          <div className="flex items-center gap-4">
            <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${
              plan.popular ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary"
            }`}>
              <IconComponent size={24} />
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-1">
                <Badge variant="outline" className="text-xs">{plan.level}</Badge>
                {plan.popular && (
                  <Badge className="bg-primary text-primary-foreground text-xs">Most Popular</Badge>
                )}
              </div>
              <DialogTitle className="text-xl font-display">{plan.name}</DialogTitle>
            </div>
            <div className="text-right">
              <div className="flex items-baseline gap-1">
                <span className="text-2xl font-bold text-foreground">${plan.price}</span>
                {plan.priceSuffix && (
                  <span className="text-lg text-muted-foreground">{plan.priceSuffix}</span>
                )}
                <span className="text-sm text-muted-foreground">/mo</span>
              </div>
              <p className="text-xs text-muted-foreground">Score: {plan.scoreRange}</p>
            </div>
          </div>
          <DialogDescription className="mt-2">{plan.description}</DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="p-6 space-y-4">
            <h4 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
              What's Included
            </h4>
            {plan.features.map((feature, index) => (
              <div 
                key={index} 
                className="p-4 rounded-lg bg-secondary/50 hover:bg-secondary transition-colors"
              >
                <div className="flex items-start gap-3">
                  <Check className="h-5 w-5 text-primary shrink-0 mt-0.5" />
                  <div>
                    <h5 className="font-medium text-foreground mb-1">{feature.title}</h5>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      {feature.description}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="p-6 pt-4 border-t border-border bg-background shrink-0">
          <Button 
            size="lg" 
            className="w-full" 
            onClick={() => onGetStarted ? onGetStarted(plan.name) : null}
          >
            Get Started with {plan.name}
            <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
