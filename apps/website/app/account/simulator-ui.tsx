"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  motorRegistrationPattern,
  normalizeMotorRegistration,
  type CustomerQuoteResult,
  type CustomerRcResult,
  type FormValue,
} from "@insurance/contracts";
import { Feedback, messageOf } from "./account-ui";
import { customerRequest } from "./customer-client";

const errors = {
  timeout: "The simulator timed out.",
  "rate-limited": "The simulator is busy.",
  unavailable: "The simulator is temporarily unavailable.",
  rejected: "The simulator could not price these details.",
  "invalid-response": "The simulator returned an unexpected result.",
  "not-found": "No matching sample was found.",
  "wrong-category": "The sample belongs to a different vehicle type.",
};

export function RegistrationLookup({
  draftId,
  registration,
  onFound,
  beginLookup,
  endLookup,
}: {
  draftId: string;
  registration?: FormValue;
  onFound: (answers: Record<string, FormValue>) => void;
  beginLookup: () => boolean;
  endLookup: () => void;
}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function lookup() {
    const number = normalizeMotorRegistration(String(registration ?? ""));
    if (!motorRegistrationPattern.test(number)) {
      setMessage(
        "Enter a sample registration number below, then try the lookup.",
      );
      return;
    }
    if (!beginLookup()) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await customerRequest<CustomerRcResult>(
        `drafts/${draftId}/registration`,
        "POST",
        { registration: number, synthetic: true },
      );
      if (result.status === "found") {
        onFound(result.answers);
        setMessage(
          "Sample details filled in. Review and correct them before continuing. The manufacture year is an estimate.",
        );
      } else {
        setMessage(
          errors[result.status] +
            " Enter the vehicle details below to continue.",
        );
      }
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      setBusy(false);
      endLookup();
    }
  }
  return (
    <div className="customer-callout motor-wide">
      <div>
        <p>
          Use a sample registration to fill in vehicle details. You can edit
          every field or enter details manually.
        </p>
        <button
          className="button outline"
          type="button"
          onClick={() => void lookup()}
          disabled={busy}
        >
          {busy ? "Looking up…" : "Look up sample registration"}
        </button>
        <p role="status">{message}</p>
      </div>
    </div>
  );
}

const wholeRupees = new Intl.NumberFormat("en-IN");
function rupees(paise: number) {
  return `₹${wholeRupees.format(Math.floor(paise / 100))}.${String(paise % 100).padStart(2, "0")}`;
}

export function SimulatorQuotes({
  draftId,
  revision,
  disabled,
  line,
}: {
  draftId: string;
  revision: number;
  disabled: boolean;
  line: "motor" | "health";
}) {
  const path = `drafts/${draftId}/quotes`;
  const [result, setResult] = useState<CustomerQuoteResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const requestId = useRef<string | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let active = true;
    const read = () =>
      customerRequest<{ quotation: CustomerQuoteResult | null }>(path)
        .then(({ quotation }) => {
          if (active) setResult(quotation);
        })
        .catch((failure) => {
          if (active) setError(messageOf(failure));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    void read();
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (result?.status === "pending") void read();
    }, 3_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [path, result?.status]);

  async function request(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmed || loading || disabled) return;
    requestId.current ??= crypto.randomUUID();
    setLoading(true);
    setError("");
    try {
      const response = await customerRequest<CustomerQuoteResult>(
        path,
        "POST",
        {
          revision,
          synthetic: true,
          requestId: requestId.current,
        },
      );
      setResult(response);
      requestId.current = undefined;
      setConfirmed(false);
      heading.current?.focus();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setLoading(false);
    }
  }
  const quotes =
    result?.outcomes.filter((outcome) => outcome.status === "quoted") ?? [];
  const expired =
    quotes.length > 0 &&
    quotes.every(({ expiresAt }) => Date.parse(expiresAt) <= now);
  const superseded =
    result && (result.revision !== revision || result.status === "superseded");
  const pending = !superseded && result?.status === "pending";
  return (
    <section
      className="customer-step"
      aria-labelledby="simulator-quotes-heading"
    >
      <h2 id="simulator-quotes-heading" ref={heading} tabIndex={-1}>
        Simulated quotations
      </h2>
      <p>
        These prices are for testing only.{" "}
        {line === "motor"
          ? "Pricing uses the simulator’s standard insured value."
          : "Pricing uses representative ages and one year of cover. Optional benefits are saved as preferences."}
      </p>
      <Feedback message={error} />
      {pending && <p role="status">Waiting for simulator results…</p>}
      {superseded && (
        <p role="status">
          Your draft changed. Request updated quotations for the current
          details.
        </p>
      )}
      {expired && !superseded && (
        <p role="status">
          These quotations expired. Request new prices to continue testing.
        </p>
      )}
      {result?.status === "partial" && !superseded && (
        <p role="status">
          Some insurers returned a quotation. The unavailable offers are shown
          below.
        </p>
      )}
      {result?.status === "failed" && !superseded && (
        <p role="status">
          No insurer returned a quotation. Review the details or try again.
        </p>
      )}
      {result && (
        <ul className="customer-quotes">
          {result.outcomes.map((outcome) => (
            <li
              key={outcome.status === "quoted" ? outcome.id : outcome.insurer}
              className="detail-panel"
            >
              <h3>{outcome.insurer}</h3>
              {outcome.status === "failed" ? (
                <p>{errors[outcome.error]}</p>
              ) : (
                <>
                  <p>{outcome.product}</p>
                  <p>
                    <strong>{rupees(outcome.totalMinor)}</strong> including{" "}
                    {rupees(outcome.taxMinor)} tax
                  </p>
                  {outcome.insuredAmountMinor > 0 && (
                    <p>
                      {result.line === "motor"
                        ? "Insured declared value"
                        : "Sum insured"}{" "}
                      {rupees(outcome.insuredAmountMinor)}
                    </p>
                  )}
                  <p>{outcome.coverage.join(" · ")}</p>
                  <small>
                    {Date.parse(outcome.expiresAt) <= now
                      ? "Expired"
                      : "Expires"}{" "}
                    <time dateTime={outcome.expiresAt}>
                      {new Date(outcome.expiresAt).toLocaleString("en-IN")}
                    </time>
                  </small>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {(!result || superseded || expired || result.status === "failed") && (
        <form className="customer-form" onSubmit={request}>
          <label className="customer-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              required
            />
            <span>
              I confirm these details are fictional and agree to send the rating
              inputs to the local simulator.
            </span>
          </label>
          <button className="button primary" disabled={loading || disabled}>
            {loading
              ? "Checking quotations…"
              : result
                ? "Request new simulated quotations"
                : "Get simulated quotations"}
          </button>
        </form>
      )}
    </section>
  );
}
