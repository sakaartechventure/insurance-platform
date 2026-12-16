import { createHash } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Environment } from "@insurance/config";
import type {
  ProviderEnvironment,
  ProviderFailure,
} from "@insurance/contracts";
import {
  simulatorHealthResponse,
  simulatorQuoteResponse,
  simulatorRcResponse,
} from "@insurance/validation";
import { localFoundation } from "./document-storage";
import { ENVIRONMENT } from "./infrastructure";

export type SimulatorVersions = { dataVersion: string; pricingVersion: string };
type Offer = { productCode: string; insurerId: string };
type RatedQuote = {
  id: string;
  insurer: string;
  expiresAt: string;
  premium: {
    currency: "INR";
    netMinor: number;
    taxMinor: number;
    totalMinor: number;
  };
  insuredAmountMinor: number;
  productVersion: string;
  pricingVersion: string;
  termsFingerprint: string;
};
type RegistrationMatch = {
  variantId: string;
  jurisdictionCode: string;
  registrationYear: number;
};
export type RatingInput =
  | {
      line: "motor";
      body: {
        variantId: string;
        manufacturingYear: number;
        zoneTier: number;
        addOns: string[];
        deductible: number;
        ncbPercent: number;
      };
    }
  | {
      line: "health";
      body: {
        sumInsured: number;
        zoneTier: number;
        members: {
          relationship: string;
          age: number;
          preExisting: boolean;
          smoker?: boolean;
        }[];
      };
    };

export interface InsuranceRatingProvider {
  readonly environment: ProviderEnvironment;
  health(versions: SimulatorVersions): Promise<boolean>;
  quote(
    input: RatingInput,
    offer: Offer,
    requestId: string,
    versions: SimulatorVersions,
  ): Promise<RatedQuote>;
  lookup(registration: string): Promise<RegistrationMatch>;
}

export class ProviderError extends Error {
  constructor(readonly classification: ProviderFailure) {
    super(classification);
  }
}

type Destination =
  | { operation: "health" }
  | { operation: "registration"; registration: string }
  | {
      operation: "motor" | "health-quote";
      body: Offer & RatingInput["body"];
      key: string;
    };
const origin = "http://127.0.0.1:4010";
const paths = {
  health: "/health",
  registration: "/v1/rc/",
  motor: "/v1/quotes/motor",
  "health-quote": "/v1/quotes/health",
};

@Injectable()
export class LocalSimulatorProvider implements InsuranceRatingProvider {
  readonly environment = "MOCK";
  private readonly log = new Logger("InsuranceSimulator");
  private probe?: { until: number; versions: string; result: Promise<boolean> };

  constructor(@Inject(ENVIRONMENT) private readonly env: Environment) {}

  enabled() {
    return (
      localFoundation(this.env) &&
      this.env.INSURANCE_SIMULATOR_ORIGIN === origin &&
      Boolean(this.env.INSURANCE_SIMULATOR_DATA)
    );
  }

  health(versions: SimulatorVersions) {
    const key = JSON.stringify(versions);
    if (this.probe?.versions === key && this.probe.until > Date.now())
      return this.probe.result;
    const result = this.request({ operation: "health" })
      .then((response) => {
        const health = simulatorHealthResponse.safeParse(response);
        return (
          health.success &&
          health.data.pricingVersion === versions.pricingVersion &&
          health.data.dataVersion === versions.dataVersion
        );
      })
      .catch(() => false);
    this.probe = { versions: key, result, until: Date.now() + 5_000 };
    return result;
  }

  async quote(
    input: RatingInput,
    offer: Offer,
    requestId: string,
    versions: SimulatorVersions,
  ): Promise<RatedQuote> {
    const key = createHash("sha256")
      .update(JSON.stringify([requestId, offer]))
      .digest("hex");
    const response = simulatorQuoteResponse.safeParse(
      await this.request({
        operation: input.line === "motor" ? "motor" : "health-quote",
        body: { ...input.body, ...offer },
        key,
      }),
    );
    if (!response.success) throw new ProviderError("invalid-response");
    const quote = response.data;
    const { pricing } = quote;
    if (
      quote.line !== input.line ||
      pricing.line !== input.line ||
      quote.insurerId !== offer.insurerId ||
      quote.productCode !== offer.productCode ||
      quote.pricingVersion !== versions.pricingVersion ||
      pricing.pricingVersion !== quote.pricingVersion ||
      pricing.netPaise + pricing.gstPaise !== pricing.totalPaise ||
      (input.line === "motor" && pricing.idv === undefined) ||
      (input.line === "health" &&
        (pricing.pricingSnapshot.sumInsured !== input.body.sumInsured ||
          pricing.members?.length !== input.body.members.length ||
          input.body.members.some(({ relationship, age }, index) => {
            const returned = pricing.members?.[index];
            return (
              returned?.relationship !== relationship || returned.age !== age
            );
          })))
    )
      throw new ProviderError("invalid-response");
    const insuredAmountMinor =
      (input.line === "motor" ? pricing.idv! : input.body.sumInsured) * 100;
    if (!Number.isSafeInteger(insuredAmountMinor))
      throw new ProviderError("invalid-response");
    return {
      id: quote.quoteId,
      insurer: quote.insurerName,
      expiresAt: quote.expiresAt,
      premium: {
        currency: "INR",
        netMinor: pricing.netPaise,
        taxMinor: pricing.gstPaise,
        totalMinor: pricing.totalPaise,
      },
      insuredAmountMinor,
      productVersion: quote.productVersion,
      pricingVersion: quote.pricingVersion,
      termsFingerprint: quote.termsFingerprint,
    };
  }

  async lookup(registration: string) {
    if (!/^[A-Z]{2}\d{1,2}[A-Z]{1,2}\d{4}$/.test(registration))
      throw new ProviderError("rejected");
    const result = simulatorRcResponse.safeParse(
      await this.request({ operation: "registration", registration }),
    );
    if (
      !result.success ||
      result.data.registrationNumber !== registration ||
      result.data.rc.variantId !== result.data.variant.id
    )
      throw new ProviderError("invalid-response");
    return {
      variantId: result.data.variant.id,
      jurisdictionCode: result.data.rc.rtoCode,
      registrationYear: Number(result.data.rc.registrationDate.slice(0, 4)),
    };
  }

  private async request(destination: Destination): Promise<unknown> {
    if (!this.enabled()) throw new ProviderError("unavailable");
    const path =
      paths[destination.operation] +
      ("registration" in destination
        ? encodeURIComponent(destination.registration)
        : "");
    const url = new URL(path, origin);
    for (let attempt = 1; attempt <= 2; attempt++) {
      const signal = AbortSignal.timeout(1200);
      let error: ProviderError;
      try {
        const response = await fetch(url, {
          method: "body" in destination ? "POST" : "GET",
          headers: {
            accept: "application/json",
            ...("key" in destination && {
              "content-type": "application/json",
              "idempotency-key": destination.key,
            }),
          },
          body:
            "body" in destination
              ? JSON.stringify(destination.body)
              : undefined,
          redirect: "manual",
          signal,
        });
        if (response.headers.get("x-simulator-mode") !== "SIMULATED") {
          await response.body?.cancel();
          throw new ProviderError("invalid-response");
        }
        if (!response.ok) {
          await response.body?.cancel();
          throw new ProviderError(
            response.status === 504
              ? "timeout"
              : response.status === 429
                ? "rate-limited"
                : response.status >= 500
                  ? "unavailable"
                  : response.status === 404 &&
                      destination.operation === "registration"
                    ? "not-found"
                    : response.status >= 400
                      ? "rejected"
                      : "invalid-response",
          );
        }
        if (
          !response.headers
            .get("content-type")
            ?.startsWith("application/json") ||
          !response.body
        ) {
          await response.body?.cancel();
          throw new ProviderError("invalid-response");
        }
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 64 * 1024) {
            await reader.cancel();
            throw new ProviderError("invalid-response");
          }
          chunks.push(value);
        }
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch (failure) {
        error =
          failure instanceof ProviderError
            ? failure
            : signal.aborted
              ? new ProviderError("timeout")
              : failure instanceof SyntaxError
                ? new ProviderError("invalid-response")
                : new ProviderError("unavailable");
      }
      this.log.warn({
        operation: destination.operation,
        attempt,
        status: error.classification,
        mode: this.environment,
      });
      if (
        attempt === 2 ||
        !["timeout", "unavailable"].includes(error.classification)
      )
        throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, 80 + Math.random() * 70),
      );
    }
    throw new ProviderError("unavailable");
  }
}
