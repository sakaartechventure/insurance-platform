import Link from "next/link";
import { Search } from "lucide-react";
import {
  Breadcrumb,
  CatalogError,
  EmptyProducts,
  ProductCard,
} from "../components";
import { catalog, categories } from "../marketplace";

export const metadata = { title: "Browse insurance" };

function text(value: string | string[] | undefined) {
  return typeof value === "string" ? value : "";
}

export default async function Insurance({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filters = await searchParams;
  const search = text(filters.q).trim().slice(0, 100);
  const category = text(filters.category).slice(0, 64);
  const insurer = text(filters.insurer).slice(0, 160);
  const result = await catalog();
  const products = result.state === "ready" ? result.data.products : [];
  const options = new Map<string, string>(
    categories.map(({ code, name }) => [code, name + " insurance"]),
  );
  for (const product of products) {
    options.set(product.category.code, product.category.name);
    if (product.parentCategory)
      options.set(product.parentCategory.code, product.parentCategory.name);
  }
  if (category && !options.has(category))
    options.set(category, "Unavailable category");
  const insurers = [
    ...new Set(products.map((product) => product.insurer)),
  ].sort();
  if (insurer && !insurers.includes(insurer)) insurers.push(insurer);
  const matches = products.filter((product) => {
    const words = [
      product.name,
      product.insurer,
      product.description,
      product.category.name,
      product.parentCategory?.name,
      ...product.plans.map(({ name }) => name),
    ]
      .join(" ")
      .toLocaleLowerCase("en-IN");
    return (
      (!category ||
        product.category.code === category ||
        product.parentCategory?.code === category) &&
      (!insurer || product.insurer === insurer) &&
      search
        .toLocaleLowerCase("en-IN")
        .split(/\s+/)
        .every((word) => words.includes(word))
    );
  });
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ q: search, category, insurer }))
    if (value) query.set(key, value);
  return (
    <div className="wrap page">
      <Breadcrumb items={[{ label: "Insurance" }]} />
      <header className="page-heading catalog-heading">
        <h1>{options.get(category) ?? "Browse insurance"}</h1>
        <p>Browse sample products by category, insurer or type of cover.</p>
      </header>
      <form
        className="filters"
        action="/insurance"
        role="search"
        aria-label="Search insurance products"
        key={query.toString()}
      >
        <div>
          <label htmlFor="q">Search products</label>
          <input
            id="q"
            name="q"
            type="search"
            placeholder="Product, plan or insurer"
            defaultValue={search}
            maxLength={100}
          />
        </div>
        <div>
          <label htmlFor="category">Category</label>
          <select id="category" name="category" defaultValue={category}>
            <option value="">All categories</option>
            {[...options].map(([code, name]) => (
              <option value={code} key={code}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="insurer">Insurer</label>
          <select id="insurer" name="insurer" defaultValue={insurer}>
            <option value="">All insurers</option>
            {insurers.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </div>
        <button className="button primary" type="submit">
          <Search size={18} /> Search
        </button>
      </form>
      {result.state !== "ready" ? (
        <CatalogError retry={`/insurance?${query}`} />
      ) : (
        <>
          <div className="result-heading">
            <h2>
              {matches.length}{" "}
              {matches.length === 1 ? "sample product" : "sample products"}
            </h2>
            {query.size > 0 && <Link href="/insurance">Clear filters</Link>}
          </div>
          {matches.length ? (
            <div className="product-grid">
              {matches.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          ) : (
            <EmptyProducts filtered={Boolean(search || insurer)} />
          )}
        </>
      )}
    </div>
  );
}
