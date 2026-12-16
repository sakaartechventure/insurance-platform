import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, ClipboardList, FileText, ShieldCheck } from "lucide-react";
import { Breadcrumb, CatalogError } from "../components";
import { categoryHref, detail, planHref, productHref } from "../marketplace";
import type { MarketplacePreview } from "@insurance/contracts";
import { startHref } from "../account/customer-client";
import { JourneyHeading } from "./journey";

function Requirements({ preview }: { preview: MarketplacePreview | null }) {
  return (
    <section
      className="section"
      id="requirements"
      aria-labelledby="requirements-title"
    >
      <div className="section-heading">
        <div>
          <h2 id="requirements-title">What you’d need to prepare</h2>
          <p>
            {preview
              ? `${preview.label} · Read-only preview`
              : "A published requirement preview is unavailable for this selection."}
          </p>
        </div>
      </div>
      {preview && (
        <>
          <div className="detail-grid">
            <article className="detail-panel">
              <ClipboardList size={24} aria-hidden />
              <h3>Information checklist</h3>
              {preview.steps.length ? (
                preview.steps.map(({ label, questions }, index) => (
                  <div className="checklist-group" key={index}>
                    <h4>{label}</h4>
                    <ul className="checklist">
                      {questions.map((question, index) => (
                        <li key={index}>
                          <div>
                            <strong>{question.label}</strong>
                            {question.help && <p>{question.help}</p>}
                          </div>
                          <span>
                            {question.conditional
                              ? "Conditional"
                              : question.required
                                ? "Required"
                                : "Optional"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              ) : (
                <p>No public questions are available.</p>
              )}
            </article>
            <article className="detail-panel">
              <FileText size={24} aria-hidden />
              <h3>Document checklist</h3>
              {preview.documents.length ? (
                <ul className="checklist">
                  {preview.documents.map(({ label, conditional }, index) => (
                    <li key={index}>
                      <strong>{label}</strong>
                      <span>{conditional ? "Conditional" : "Required"}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No documents are listed in this preview.</p>
              )}
            </article>
          </div>
        </>
      )}
    </section>
  );
}

export async function ProductDetail({
  productId,
  planId,
}: {
  productId: string;
  planId?: string;
}) {
  const result = await detail(productId, planId);
  if (result.state === "missing") notFound();
  if (result.state !== "ready")
    return (
      <div className="wrap page">
        <CatalogError
          retry={
            planId
              ? `/insurance/products/${encodeURIComponent(productId)}/plans/${encodeURIComponent(planId)}`
              : `/insurance/products/${encodeURIComponent(productId)}`
          }
        />
      </div>
    );
  const { product, plan, preview, draftAvailable } = result.data;
  const title = plan?.name ?? product.name;
  return (
    <div className="wrap page">
      <Breadcrumb
        items={[
          { label: "Insurance", href: "/insurance" },
          {
            label: product.category.name,
            href: categoryHref(product.category.code),
          },
          {
            label: product.name,
            href: plan ? productHref(product) : undefined,
          },
          ...(plan ? [{ label: plan.name }] : []),
        ]}
      />
      <JourneyHeading
        stage={plan && preview ? "prepare" : "plans"}
        title={title}
        eyebrow={`${product.insurer} · Fictional insurer`}
        description={
          plan
            ? `A sample plan for ${product.name}.`
            : "Explore the coverage summary and available sample plans."
        }
        actions={
          <>
            {plan && draftAvailable && (
              <Link
                className="button primary"
                href={startHref(product.id, plan.id)}
              >
                Start private draft <ArrowRight size={18} aria-hidden />
              </Link>
            )}
            <a
              className={draftAvailable ? "button outline" : "button primary"}
              href={plan ? (preview ? "#requirements" : "#coverage") : "#plans"}
            >
              {plan
                ? preview
                  ? "View requirements"
                  : "See coverage"
                : "Explore plans"}{" "}
              <ArrowRight size={18} />
            </a>
            <Link className="text-action" href="/disclosures">
              Disclosures <ArrowRight size={16} />
            </Link>
          </>
        }
        aside={
          <>
            <span className="icon-tile mint">
              <ShieldCheck size={26} aria-hidden />
            </span>
            <h2>{plan && preview ? "Before you apply" : "Sample cover"}</h2>
            <p>
              {plan && preview
                ? "The checklist shows the information and documents this example would ask for."
                : "Use these examples to understand how different plans describe their cover."}
            </p>
          </>
        }
      />
      <section className="section detail-summary" id="coverage">
        <h2>Coverage & benefits</h2>
        <p>
          {(plan ?? product).description ??
            "A coverage summary has yet to be published."}
        </p>
      </section>
      {!plan && (
        <section className="section" id="plans">
          <div className="section-heading">
            <h2>Sample plans</h2>
          </div>
          <div className="product-grid">
            {product.plans.map((plan) => (
              <article className="product-card" key={plan.id}>
                <h3>{plan.name}</h3>
                {plan.description && <p>{plan.description}</p>}
                <div className="card-end">
                  <a
                    href={planHref(product, plan)}
                    aria-label={`View ${plan.name}`}
                  >
                    View plan <ArrowRight size={16} />
                  </a>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      <Requirements preview={preview} />
      <Link
        className="text-action"
        href={plan ? productHref(product) : categoryHref(product.category.code)}
      >
        {plan
          ? "See all plans for this product"
          : "Browse this insurance category"}{" "}
        <ArrowRight size={17} />
      </Link>
    </div>
  );
}
