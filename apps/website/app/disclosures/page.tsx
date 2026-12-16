import { Breadcrumb, CatalogError } from "../components";
import { catalog } from "../marketplace";

export const metadata = { title: "Disclosures" };

export default async function Disclosures() {
  const result = await catalog();
  return (
    <div className="wrap page">
      <Breadcrumb items={[{ label: "Disclosures" }]} />
      <header className="page-heading">
        <h1>Disclosures</h1>
        <p>
          This marketplace preview uses fictional insurers, products and plans.
          Simulator quotations are for testing. Purchases and policy issuance
          are unavailable.
        </p>
      </header>
      {result.state !== "ready" ? (
        <CatalogError retry="/disclosures" />
      ) : (
        <section className="detail-panel" id="privacy-notice">
          <h2>Published privacy notice</h2>
          <p>
            {result.data.notice?.text ??
              "A privacy notice has yet to be configured for this preview."}
          </p>
        </section>
      )}
    </div>
  );
}
