import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  HeartPulse,
  Layers,
  Repeat2,
  Shield,
  UserRound,
  Users,
  Waypoints,
} from "lucide-react";
import { Breadcrumb } from "../../components";
import { healthStartHref } from "../../account/customer-client";
import {
  catalog,
  categoryHref,
  healthAvailability,
  healthCode,
  matchesCategory,
} from "../../marketplace";
import { JourneyHeading, JourneyProducts } from "../journey";

export const metadata = {
  title: "Health insurance",
  description:
    "Explore individual and family health insurance in the Coverlane preview.",
};

const journeys = [
  {
    entry: "individual",
    title: "Individual health insurance",
    copy: "Explore cover for one person.",
    icon: UserRound,
  },
  {
    entry: "family",
    title: "Family floater",
    copy: "Explore one shared sum insured for your family.",
    icon: Users,
  },
  {
    entry: "parents",
    title: "Parents and senior citizens",
    copy: "Explore cover for parents or older family members.",
    icon: HeartPulse,
  },
  {
    entry: "renewal",
    title: "Existing policy renewal",
    copy: "Review the cover you’d prefer at renewal.",
    icon: Repeat2,
  },
  {
    entry: "portability",
    title: "Policy portability",
    copy: "Record an interest in switching insurers.",
    icon: Waypoints,
  },
  {
    entry: "top_up",
    title: "Top-up",
    copy: "Explore additional cover above a deductible.",
    icon: Shield,
  },
  {
    entry: "super_top_up",
    title: "Super top-up",
    copy: "Explore extra cover above a deductible across eligible claims.",
    icon: Layers,
  },
] as const;

export default async function Health() {
  const [result, availability] = await Promise.all([
    catalog(),
    healthAvailability(),
  ]);
  const products =
    result.state === "ready"
      ? result.data.products.filter((product) =>
          matchesCategory(product, healthCode),
        )
      : null;
  const available = new Set(
    availability.state === "ready" ? availability.data : [],
  );
  return (
    <div className="wrap page">
      <Breadcrumb
        items={[
          { label: "Insurance", href: "/insurance" },
          { label: "Health insurance" },
        ]}
      />
      <JourneyHeading
        stage="discover"
        title="Health insurance"
        description="Explore health cover for yourself or your family. Build a private draft with fictional details and pick up where you left off."
        actions={
          <>
            {available.size > 0 && (
              <a className="button primary" href="#health-journeys">
                Explore health cover <ArrowDown size={17} aria-hidden />
              </a>
            )}
            <Link
              className={available.size ? "button outline" : "button primary"}
              href={categoryHref(healthCode)}
            >
              Browse health plans <ArrowRight size={17} aria-hidden />
            </Link>
          </>
        }
        aside={
          <>
            <span className="icon-tile rose">
              <HeartPulse size={26} aria-hidden />
            </span>
            <h2>A private preview</h2>
            <p>
              Use fictional member details only. Quotes, eligibility checks and
              policy changes are unavailable in this preview.
            </p>
          </>
        }
      />
      <section
        className="section"
        id="health-journeys"
        aria-labelledby="health-paths"
      >
        <div className="section-heading">
          <h2 id="health-paths">Choose your starting point</h2>
        </div>
        {availability.state === "error" && (
          <p role="status">
            Health journeys are temporarily unavailable.{" "}
            <a href="/insurance/health">Try again</a>.
          </p>
        )}
        <ul className="health-paths">
          {journeys.map(({ entry, title, copy, icon: Icon }) => (
            <li key={entry}>
              {available.has(entry) ? (
                <Link className="health-path" href={healthStartHref(entry)}>
                  <span className="icon-tile rose">
                    <Icon size={21} aria-hidden />
                  </span>
                  <span>
                    <strong>{title}</strong>
                    <span>{copy}</span>
                  </span>
                  <ArrowRight size={17} aria-hidden />
                </Link>
              ) : (
                <div className="health-path" aria-disabled="true">
                  <span className="icon-tile">
                    <Icon size={21} aria-hidden />
                  </span>
                  <span>
                    <strong>{title}</strong>
                    <span>Unavailable in this preview</span>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
      <JourneyProducts
        title="Sample health products"
        products={products}
        retry="/insurance/health"
      />
    </div>
  );
}
