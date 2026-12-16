"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import {
  motorRegistrationPattern,
  normalizeMotorRegistration,
  type MotorCategory,
  type MotorEntry,
} from "@insurance/contracts";
import { motorHandoffKey, motorStartHref } from "../../account/customer-client";

export const vehicleLabels: Record<MotorCategory, string> = {
  car: "Car",
  bike: "Bike",
  commercial: "Commercial vehicle",
};

export function MotorEntryForm({ available }: { available: MotorCategory[] }) {
  const [issue, setIssue] = useState("");
  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const registration = normalizeMotorRegistration(
      String(form.get("registration") ?? ""),
    );
    const category = available.find((item) => item === form.get("category"));
    if (!category) return;
    if (!motorRegistrationPattern.test(registration)) {
      setIssue("Enter a fictional registration such as ZZ01AB1234.");
      event.currentTarget.querySelector("input")?.focus();
      return;
    }
    const entry: MotorEntry = form.get("renewal") ? "renewal" : "registered";
    const next = motorStartHref(category, entry);
    sessionStorage.setItem(
      motorHandoffKey,
      JSON.stringify({ registration, next, expires: Date.now() + 15 * 60_000 }),
    );
    window.location.assign(next);
  }
  return (
    <>
      <p id="motor-sample-registration">
        Try <strong>ZZ01AB1234</strong> for a sample car or{" "}
        <strong>ZZ01SM0001</strong> for a sample bike. You can also enter
        vehicle details by hand.
      </p>
      <form
        onSubmit={start}
        className="customer-form motor-registration-form"
        noValidate
      >
        <label>
          Vehicle registration number
          <input
            name="registration"
            placeholder="ZZ01AB1234"
            maxLength={20}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={Boolean(issue)}
            aria-describedby={
              issue ? "motor-registration-error" : "motor-sample-registration"
            }
            onChange={() => setIssue("")}
            required
          />
        </label>
        {issue && (
          <p
            role="alert"
            id="motor-registration-error"
            className="customer-field-error"
          >
            {issue}
          </p>
        )}
        <label className="customer-question">
          Vehicle type
          <select name="category">
            {available.map((category) => (
              <option key={category} value={category}>
                {vehicleLabels[category]}
              </option>
            ))}
          </select>
        </label>
        <label className="customer-check">
          <input type="checkbox" name="renewal" /> I’m renewing a policy
        </label>
        <button className="button primary">
          Continue with registration <ArrowRight size={17} aria-hidden />
        </button>
      </form>
    </>
  );
}

export function MotorEntryOptions({
  available,
}: {
  available: MotorCategory[];
}) {
  return (
    <div className="vehicle-grid motor-entry-options">
      {available
        .flatMap((category) =>
          [
            ...(category === "car"
              ? [
                  {
                    entry: "registered" as const,
                    label: "Existing car insurance",
                  },
                  { entry: "new" as const, label: "New car insurance" },
                ]
              : [
                  {
                    entry: "manual" as const,
                    label: vehicleLabels[category] + " insurance",
                  },
                ]),
          ].map(({ label, entry }) => ({ category, entry, label })),
        )
        .map(({ category, entry, label }) => (
          <Link
            key={label}
            className="vehicle-card"
            href={motorStartHref(category, entry)}
            onClick={() => sessionStorage.removeItem(motorHandoffKey)}
          >
            <strong>{label}</strong>
            <ArrowRight size={18} aria-hidden />
          </Link>
        ))}
      {available.length > 0 && <MotorAlternative available={available} />}
    </div>
  );
}

function MotorAlternative({ available }: { available: MotorCategory[] }) {
  return (
    <form
      className="detail-panel customer-form motor-alternative"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const category = available.find(
          (item) => item === data.get("category"),
        );
        if (!category) return;
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const entry =
          submitter instanceof HTMLButtonElement &&
          submitter.value === "renewal"
            ? "renewal"
            : "manual";
        sessionStorage.removeItem(motorHandoffKey);
        window.location.assign(motorStartHref(category, entry));
      }}
    >
      <label className="customer-question">
        Choose a vehicle type to renew or enter manually
        <select name="category">
          {available.map((category) => (
            <option key={category} value={category}>
              {vehicleLabels[category]}
            </option>
          ))}
        </select>
      </label>
      <div className="actions">
        <button className="button primary" value="manual">
          Enter vehicle details manually
        </button>
        <button className="button outline" value="renewal">
          Renew an existing policy
        </button>
      </div>
    </form>
  );
}
