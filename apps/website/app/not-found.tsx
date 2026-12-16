import Link from "next/link";

export default function NotFound() {
  return (
    <div className="wrap page">
      <div className="feedback">
        <h1>This page is unavailable</h1>
        <p>
          The product or plan may have changed or is no longer published for
          this marketplace.
        </p>
        <Link className="button primary" href="/insurance">
          Browse insurance
        </Link>
      </div>
    </div>
  );
}
