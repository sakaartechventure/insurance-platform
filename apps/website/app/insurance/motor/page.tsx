import Link from "next/link";
import { ArrowDown, ArrowRight, CarFront, ShieldCheck } from "lucide-react";
import { Breadcrumb } from "../../components";
import { JourneyHeading, JourneyProducts } from "../journey";
import {
  catalog,
  categories,
  categoryHref,
  categoryIcon,
  motorCode,
  matchesCategory,
  motorAvailability,
} from "../../marketplace";
import { MotorEntryForm, MotorEntryOptions } from "./entry";

export const metadata = {
  title: "Motor insurance",
  description: "Explore sample cover for cars, bikes and commercial vehicles.",
};

const covers = [
  [
    "Third-party liability",
    "Generally covers liabilities to others arising from use of the insured vehicle. Your own vehicle damage is outside this cover.",
  ],
  [
    "Own damage",
    "Generally covers specified loss or damage to your vehicle, such as accidental damage or theft. Terms apply.",
  ],
  [
    "Comprehensive cover",
    "Typically combines third-party liability with own-damage cover. Check the plan for exclusions and any optional benefits.",
  ],
];

export default async function Motor() {
  const [result, availability] = await Promise.all([
    catalog(),
    motorAvailability(),
  ]);
  const available = availability.state === "ready" ? availability.data : [];
  const products =
    result.state === "ready"
      ? result.data.products.filter((product) =>
          matchesCategory(product, motorCode),
        )
      : null;
  const vehicles = new Map<string, string>(
    categories.slice(0, 3).map(({ code, name }) => [code, name]),
  );
  for (const { category } of products ?? [])
    if (category.code !== motorCode) vehicles.set(category.code, category.name);
  return (
    <div className="wrap page">
      <Breadcrumb
        items={[
          { label: "Insurance", href: "/insurance" },
          { label: "Motor insurance" },
        ]}
      />
      <JourneyHeading
        stage="discover"
        title="Motor insurance"
        description="Tell us about your vehicle, review your previous insurance and save your cover preferences in a private draft."
        actions={
          <>
            <a
              href={available.length ? "#motor-start" : "#vehicle-types"}
              className="button primary"
            >
              Choose your vehicle <ArrowDown size={17} aria-hidden />
            </a>
            <Link href={categoryHref(motorCode)} className="button secondary">
              Browse motor plans <ArrowRight size={17} aria-hidden />
            </Link>
          </>
        }
        aside={
          <>
            <span className="icon-tile mint">
              <CarFront size={26} aria-hidden />
            </span>
            <h2>Start with your registration</h2>
            {available.length ? (
              <MotorEntryForm available={available} />
            ) : (
              <p>
                The guided Motor preview is currently unavailable. You can
                browse published sample plans below.
              </p>
            )}
          </>
        }
      />
      {available.length > 0 && (
        <section className="section" id="motor-start">
          <div className="section-heading">
            <h2>Choose how to start</h2>
          </div>
          <MotorEntryOptions available={available} />
        </section>
      )}
      <section className="section" id="vehicle-types">
        <div className="section-heading">
          <h2>Choose your vehicle</h2>
        </div>
        <div className="vehicle-grid">
          {[...vehicles].map(([code, name]) => {
            const Icon = categoryIcon(code);
            return (
              <Link
                href={categoryHref(code)}
                className="vehicle-card"
                key={code}
              >
                <span className="icon-tile blue">
                  <Icon size={24} />
                </span>
                <strong>{name}</strong>
                {products && (
                  <small>
                    {products.some((product) => matchesCategory(product, code))
                      ? "Sample plans"
                      : "Coming later"}
                  </small>
                )}
                <ArrowRight size={19} />
              </Link>
            );
          })}
        </div>
      </section>
      <JourneyProducts
        title="Sample motor products"
        products={products}
        retry="/insurance/motor"
      />
      <section className="section">
        <div className="section-heading">
          <h2>Understand the types of cover</h2>
        </div>
        <div className="step-grid">
          {covers.map(([title, text]) => (
            <article key={title}>
              <ShieldCheck size={22} aria-hidden />
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
