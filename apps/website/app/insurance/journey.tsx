import type { ReactNode } from "react";
import type { MarketplaceProduct } from "@insurance/contracts";
import { CatalogError, EmptyProducts, ProductCard } from "../components";

const stages = [
  { id: "discover", label: "Discover cover" },
  { id: "plans", label: "Explore plans" },
  { id: "prepare", label: "Check requirements" },
] as const;

export function JourneyHeading({
  title,
  description,
  stage,
  eyebrow,
  actions,
  aside,
}: {
  title: string;
  description: string;
  stage: (typeof stages)[number]["id"];
  eyebrow?: string;
  actions?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <header className="journey">
      <ol className="journey-progress" aria-label="Insurance discovery steps">
        {stages.map(({ id, label }) => (
          <li key={id} aria-current={stage === id ? "step" : undefined}>
            {label}
          </li>
        ))}
      </ol>
      <div className={aside ? "journey-stage with-aside" : "journey-stage"}>
        <div className="journey-intro">
          {eyebrow && (
            <p className="eyebrow">
              <span /> {eyebrow}
            </p>
          )}
          <h1>{title}</h1>
          <p>{description}</p>
          {actions && <div className="actions">{actions}</div>}
        </div>
        {aside && <div className="journey-aside">{aside}</div>}
      </div>
    </header>
  );
}

export function JourneyProducts({
  title,
  products,
  retry,
}: {
  title: string;
  products: MarketplaceProduct[] | null;
  retry: string;
}) {
  return (
    <section
      className="section"
      id="sample-products"
      aria-labelledby="sample-products-title"
    >
      <div className="section-heading">
        <h2 id="sample-products-title">{title}</h2>
      </div>
      {products === null ? (
        <CatalogError retry={retry} />
      ) : products.length ? (
        <div className="product-grid">
          {products.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      ) : (
        <EmptyProducts />
      )}
    </section>
  );
}
