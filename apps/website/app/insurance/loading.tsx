export default function Loading() {
  return (
    <div className="wrap page">
      <h1 className="loading-title" role="status">
        Loading insurance
      </h1>
      <div className="loading-hero" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div className="product-grid loading-cards" aria-hidden="true">
        {[1, 2, 3].map((key) => (
          <div className="loading-hero" key={key}>
            <span />
            <span />
          </div>
        ))}
      </div>
    </div>
  );
}
