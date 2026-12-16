import Link from "next/link";
import Image from "next/image";
import {
  ArrowRight,
  ArrowUpRight,
  Compass,
  FileCheck2,
  Layers3,
  ShieldCheck,
} from "lucide-react";
import { CatalogError, EmptyProducts, ProductCard } from "./components";
import {
  catalog,
  categories,
  categoryHref,
  featuredCategories,
  matchesCategory,
} from "./marketplace";

const steps = [
  {
    title: "Choose what to protect",
    text: "Start with the kind of cover you’re looking for.",
    icon: Compass,
  },
  {
    title: "Look through the options",
    text: "Read published plan summaries and see what each sample cover includes.",
    icon: Layers3,
  },
  {
    title: "Know what to prepare",
    text: "Preview the questions and documents for a plan where requirements are published.",
    icon: FileCheck2,
  },
];
const faqs = [
  [
    "Can I get a quote or buy a policy here?",
    "You can explore sample products and save a private draft. Eligible Motor and Health drafts can request simulated prices in the local simulator preview.",
  ],
  [
    "Are these real insurance products?",
    "The insurers, products and plans in this preview are fictional. The details show how insurance discovery works.",
  ],
  [
    "Do I need to share personal information?",
    "No. The requirement previews are read-only and browsing does not require an account.",
  ],
];

export default async function Home() {
  const result = await catalog();
  const products = result.state === "ready" ? result.data.products : [];
  const featured = featuredCategories.flatMap(
    ({ code }) =>
      products.find((product) => matchesCategory(product, code)) ?? [],
  );
  const topics = categories.filter(
    ({ code }) =>
      !featuredCategories.some((category) => category.code === code),
  );
  return (
    <>
      <section className="wrap home-hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <p className="eyebrow">
            <span /> Insurance discovery for India
          </p>
          <h1 id="hero-title">
            Find cover for <em>what matters.</em>
          </h1>
          <p>
            Explore motor and health insurance. See what sample plans cover and
            what information to have ready.
          </p>
          <div className="actions">
            <Link className="button primary" href="/insurance/motor">
              Explore motor cover <ArrowRight size={17} />
            </Link>
            <Link className="button secondary" href="/insurance/health">
              Explore health cover <ArrowRight size={17} />
            </Link>
          </div>
          <div className="hero-note">
            <ShieldCheck size={17} aria-hidden /> Preview with fictional
            insurers and sample plans
          </div>
        </div>
        <div className="hero-art">
          <Image
            src="/coverlane-motor-health.webp"
            alt=""
            fill
            unoptimized
            priority
          />
        </div>
      </section>
      <section
        className="wrap section categories-section"
        aria-labelledby="categories-title"
      >
        <div className="section-heading">
          <div>
            <h2 id="categories-title">What would you like to protect?</h2>
          </div>
          <Link className="text-action" href="/insurance">
            All insurance <ArrowRight size={17} />
          </Link>
        </div>
        <div className="featured-categories">
          {featuredCategories.map(
            ({ code, name, description, href, icon: Icon, tone }) => (
              <Link
                className="featured-category"
                data-tone={tone}
                href={href}
                key={code}
              >
                <span className={`icon-tile ${tone}`}>
                  <Icon size={29} aria-hidden />
                </span>
                <span>
                  <strong>{name}</strong>
                  <span className="featured-description">{description}</span>
                </span>
                <ArrowUpRight size={23} aria-hidden />
              </Link>
            ),
          )}
        </div>
        <div className="category-grid">
          {topics.map(({ code, name, icon: Icon, tone }) => (
            <Link
              className="category-card"
              key={code}
              href={categoryHref(code)}
            >
              <span className={`icon-tile ${tone}`}>
                <Icon size={20} aria-hidden />
              </span>
              <span>
                <strong>{name}</strong>
                {result.state === "ready" && (
                  <small>
                    {products.some((product) => matchesCategory(product, code))
                      ? "Sample plans"
                      : "Coming later"}
                  </small>
                )}
              </span>
            </Link>
          ))}
        </div>
      </section>
      <section className="wrap section" aria-labelledby="featured-title">
        <div className="section-heading">
          <div>
            <h2 id="featured-title">Start with a sample product</h2>
          </div>
          <Link className="text-action" href="/insurance">
            Browse the catalog <ArrowRight size={17} />
          </Link>
        </div>
        {result.state !== "ready" ? (
          <CatalogError retry="/" />
        ) : featured.length ? (
          <div className="product-grid featured-products">
            {featured.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        ) : (
          <EmptyProducts />
        )}
      </section>
      <section id="how-it-works" className="explainer section">
        <div className="wrap">
          <h2>From browsing to knowing what you need</h2>
          <div className="step-grid">
            {steps.map(({ title, text, icon: Icon }) => (
              <article key={title}>
                <span className="icon-tile mint">
                  <Icon size={23} aria-hidden />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
      <section className="wrap section faq" aria-labelledby="faq-title">
        <div>
          <h2 id="faq-title">Frequently asked questions</h2>
          <Link className="text-action" href="/help">
            Get help <ArrowRight size={17} />
          </Link>
        </div>
        <div>
          {faqs.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>
    </>
  );
}
