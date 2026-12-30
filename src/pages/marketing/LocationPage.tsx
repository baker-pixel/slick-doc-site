import { Link, useLocation } from "react-router-dom";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { useSeo } from "@/hooks/useSeo";
import { BOOKING_URL } from "@/lib/booking";
import { locationPath, locations } from "@/lib/locations";
import { pricingData } from "@/lib/pricingData";

const services = [
  ["Search & Visibility", "getting you found on Google and maps"],
  ["Yield Optimization", "turning website visitors into enquiries"],
  ["Sequence & Nurture", "following up with leads until they are ready"],
  ["Transaction Activation", "helping you close the sale"],
  ["Engagement & Retention", "bringing customers back"],
  ["Metrics & Improvement", "reporting what worked and what to change"],
];

export default function LocationPage() {
  const path = useLocation().pathname.replace(/\/$/, "");
  const place = locations.find((l) => locationPath(l.slug) === path) ?? locations[0];
  useSeo({
    title: `Digital Marketing in ${place.city}, TN | Orange Door Marketing`,
    description: `Done-for-you digital marketing for small businesses in ${place.city} and ${place.county}. Plans from $${pricingData.foundation.price} a month. Free Gap Analysis.`,
    path: locationPath(place.slug),
  });

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="pt-24 sm:pt-28 pb-20">
        <article className="container-wide mx-auto section-padding max-w-3xl space-y-6 text-muted-foreground leading-relaxed">
          <h1 className="text-3xl sm:text-4xl font-display font-semibold text-foreground">
            Digital Marketing for {place.city}, TN Small Businesses
          </h1>
          <p className="text-lg">{place.intro}</p>
          <h2 className="text-2xl font-display font-semibold text-foreground">Being found in {place.city}</h2>
          <p>{place.local}</p>
          <p>Your customers type searches like these: {place.searches.map((s) => `“${s}”`).join(", ")}.</p>
          <h2 className="text-2xl font-display font-semibold text-foreground">What we do for you</h2>
          <ul className="list-disc pl-6 space-y-1">
            {services.map(([name, what]) => (
              <li key={name}>
                <strong className="text-foreground">{name}:</strong> {what}
              </li>
            ))}
          </ul>
          <h2 className="text-2xl font-display font-semibold text-foreground">What it costs</h2>
          <p>
            SYSTEM Foundation is ${pricingData.foundation.price} a month, Growth is ${pricingData.growth.price} and
            Transformation is ${pricingData.transformation.price}. All plans include a 12-month commitment with $0
            upfront cost. <Link to="/pricing" className="underline text-foreground">Compare the plans</Link>.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <Button asChild size="lg" className="bg-cta hover:bg-cta-hover text-white">
              <Link to="/quick-analysis">Get Your Free Gap Analysis</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <a href={BOOKING_URL} target="_blank" rel="noopener noreferrer">Schedule a Call</a>
            </Button>
          </div>
          <p className="text-sm pt-4">
            We also work with businesses in{" "}
            {locations.filter((l) => l !== place).map((l, i) => (
              <span key={l.slug}>
                {i > 0 && " and "}
                <Link to={locationPath(l.slug)} className="underline">{l.city}</Link>
              </span>
            ))}
            .
          </p>
        </article>
      </main>
      <Footer />
    </div>
  );
}
