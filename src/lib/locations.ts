/**
 * Town pages. Each one must stay specific to its town (near-identical pages get treated as
 * doorway spam), and must not claim an office, clients or results we can't show.
 */
export interface Location {
  slug: string;
  city: string;
  county: string;
  intro: string;
  local: string;
  searches: string[];
}

export const locations: Location[] = [
  {
    slug: "knoxville",
    city: "Knoxville",
    county: "Knox County",
    intro:
      "Knoxville is the biggest and busiest market in East Tennessee, so your customers usually have several businesses like yours to choose from. We run your digital marketing so that yours is the one they find and contact.",
    local:
      "In a city this size, showing up for your own neighborhood matters as much as showing up citywide. Someone in Bearden, Fountain City or Farragut searching on their phone tends to pick from what is close by, so your map listing, reviews and service area need to be accurate and current.",
    searches: ["plumber near me", "Farragut dentist", "best lunch in downtown Knoxville"],
  },
  {
    slug: "maryville",
    city: "Maryville",
    county: "Blount County",
    intro:
      "Maryville and Alcoa businesses serve people who live here, commute to Knoxville, or are passing through on the way to the Smokies. We run your digital marketing so each of them can find you.",
    local:
      "Buyers in Blount County can easily drive to Knoxville, so a local business has to make the case for staying close: clear services, current hours, recent reviews and a website that works well on a phone.",
    searches: ["HVAC repair Maryville TN", "Alcoa auto service", "restaurants on the way to Townsend"],
  },
  {
    slug: "oak-ridge",
    city: "Oak Ridge",
    county: "Anderson and Roane counties",
    intro:
      "Oak Ridge has a workforce built around the national laboratory and its contractors, and many of those customers research carefully before they call. We run your digital marketing so your business holds up to that research.",
    local:
      "Careful buyers read the details. Plain descriptions of what you do, visible pricing where you can give it, real reviews and prompt follow-up count for more here than slogans.",
    searches: ["Oak Ridge accountant", "physical therapy Oak Ridge TN", "home remodeling near Oak Ridge"],
  },
];

export const locationPath = (slug: string) => `/digital-marketing-${slug}-tn`;
