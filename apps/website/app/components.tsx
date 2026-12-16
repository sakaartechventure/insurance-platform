import type { ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Compass,
  ShieldCheck,
} from "lucide-react";
import type { MarketplaceProduct } from "@insurance/contracts";
import {
  catalog,
  categoryIcon,
  fallbackBrand,
  categories,
  featuredCategories,
  categoryHref,
  matchesCategory,
  productHref,
} from "./marketplace";
import { SiteNav } from "./site-nav";

export async function SiteChrome({ children }: { children: ReactNode }) {
  const result = await catalog();
  const brand = result.state === "ready" ? result.data.brand : null;
  const products = result.state === "ready" ? result.data.products : null;
  const label = brand?.label ?? fallbackBrand;
  const links = [
    ...featuredCategories.map(({ code, name, href }) => ({
      code,
      label: name,
      href,
    })),
    ...categories
      .filter(
        ({ code }) =>
          !featuredCategories.some((featured) => featured.code === code),
      )
      .map(({ code, name }) => ({
        code,
        label: name,
        href: categoryHref(code),
      })),
  ].map(({ code, ...link }) => ({
    ...link,
    status:
      products && !products.some((product) => matchesCategory(product, code))
        ? "Coming later"
        : undefined,
  }));
  return (
    <div className="marketplace" data-accent={brand?.accent ?? "slate"}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <div className="wrap header-inner">
          <Link
            href="/"
            aria-label="Insurance marketplace"
            className="wordmark"
          >
            <span>
              <ShieldCheck size={23} strokeWidth={2.3} />
            </span>
            {label}
          </Link>
          <SiteNav categories={links} />
        </div>
      </header>
      <main id="main">{children}</main>
      <footer className="site-footer">
        <div className="wrap footer-inner">
          <div className="footer-intro">
            <Link href="/" className="footer-brand">
              <ShieldCheck size={19} /> {label}
            </Link>
            <p>
              Explore insurance with sample products from fictional insurers.
            </p>
          </div>
          <nav aria-label="Footer">
            <div>
              <h2>Explore insurance</h2>
              <Link href="/insurance/motor">Motor insurance</Link>
              <Link href="/insurance/health">Health insurance</Link>
              <Link href="/insurance">
                All insurance <ArrowUpRight size={14} aria-hidden />
              </Link>
            </div>
            <div>
              <h2>Support</h2>
              <Link href="/help">Help & support</Link>
              <Link href="/account">Customer account</Link>
            </div>
            <div>
              <h2>Disclosures</h2>
              <Link href="/disclosures">About this preview</Link>
              <Link href="/disclosures#privacy-notice">Privacy notice</Link>
            </div>
          </nav>
        </div>
        <p className="wrap footer-note">
          Preview products and simulated prices are for testing only. Purchases
          are unavailable.
        </p>
      </footer>
    </div>
  );
}

export function Breadcrumb({
  items,
}: {
  items: { label: string; href?: string }[];
}) {
  return (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <ol>
        <li>
          <Link href="/">Home</Link>
        </li>
        {items.map(({ label, href }) => (
          <li key={label}>
            <ChevronRight size={14} aria-hidden />
            {href ? (
              <Link href={href}>{label}</Link>
            ) : (
              <span aria-current="page">{label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function CatalogError({ retry }: { retry: string }) {
  return (
    <div className="feedback" role="alert">
      <h2>Insurance discovery is temporarily unavailable</h2>
      <p>Try again to load the latest catalog.</p>
      <a className="button secondary" href={retry}>
        Try again
      </a>
    </div>
  );
}

export function EmptyProducts({ filtered = false }: { filtered?: boolean }) {
  return (
    <div className="feedback">
      <Compass size={30} aria-hidden />
      <h2>
        {filtered
          ? "No matching products"
          : "No products are published here yet"}
      </h2>
      <p>
        {filtered
          ? "Try a different search or choose another category."
          : "Explore other insurance categories while this catalog is being prepared."}
      </p>
      <Link className="button secondary" href="/insurance">
        Browse all insurance
      </Link>
    </div>
  );
}

export function ProductCard({ product }: { product: MarketplaceProduct }) {
  const Icon = categoryIcon(product.category.code);
  const tone =
    categories.find(({ code }) => code === product.category.code)?.tone ??
    "mint";
  return (
    <article className="product-card">
      <div className="product-label">
        <span className={`icon-tile ${tone}`}>
          <Icon size={21} aria-hidden />
        </span>
        <span>{product.category.name}</span>
      </div>
      <div className="product-identity">
        <h3>{product.name}</h3>
        <p>{product.insurer}</p>
      </div>
      {product.description && <p>{product.description}</p>}
      <div className="card-end">
        <span>
          {product.plans.length} {product.plans.length === 1 ? "plan" : "plans"}
        </span>
        <Link
          href={productHref(product)}
          aria-label={`Explore ${product.name}`}
        >
          View cover <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
    </article>
  );
}
