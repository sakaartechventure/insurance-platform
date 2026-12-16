import Link from "next/link";
import { Breadcrumb } from "../components";

export const metadata = { title: "Help and support" };

export default function Help() {
  return (
    <div className="wrap page">
      <Breadcrumb items={[{ label: "Help & support" }]} />
      <header className="page-heading">
        <h1>Help & support</h1>
        <p>Find your way around the insurance preview.</p>
      </header>
      <div className="detail-grid">
        <article className="detail-panel">
          <h2>Product discovery</h2>
          <p>
            Choose a category and open a sample plan to see the cover summary
            and any published requirements.
          </p>
          <Link className="text-action" href="/insurance">
            Browse insurance
          </Link>
        </article>
        <article className="detail-panel">
          <h2>Contact information</h2>
          <p>
            Customer support phone and email are unconfigured for this preview.
          </p>
          <Link className="text-action" href="/#faq-title">
            Read frequently asked questions
          </Link>
        </article>
      </div>
    </div>
  );
}
