import { Inject, Injectable, Module } from "@nestjs/common";
import type { Environment } from "@insurance/config";
import type { ProviderEnvironment } from "@insurance/contracts";
import { ENVIRONMENT } from "./infrastructure";
import {
  LocalSimulatorProvider,
  type InsuranceRatingProvider,
} from "./simulator-provider";

export const MOCK_POLICY_NOTICE = "TEST POLICY — NOT VALID INSURANCE";
type Money = { amountMinor: number; currency: "INR" };
type Receipt = {
  reference: string;
  status: "pending" | "completed" | "failed";
};
type Vehicle = { registration: string; classification: string };
type Policy = Receipt & { policyNumber?: string; notice?: string };
type Document = { reference: string; objectKey: string; contentType: string };

export interface ProviderOperations {
  verifyVehicle: [{ registration: string; consentRef: string }, Vehicle | null];
  vehicleModels: [
    { make?: string },
    readonly { code: string; label: string }[],
  ];
  verifyPriorInsurance: [{ registration: string; consentRef: string }, Receipt];
  quote: [
    {
      productId: string;
      productVersion: number;
      riskInput: { schemaId: string; version: number; reference: string };
    },
    readonly { quoteRef: string; premium: Money; expiresAt: string }[],
  ];
  submitProposal: [{ quoteRef: string; proposalId: string }, Receipt];
  verifyKyc: [{ subjectRef: string; consentRef: string }, Receipt];
  requestInspection: [{ proposalRef: string; vehicle: Vehicle }, Receipt];
  initiatePayment: [{ orderId: string; premium: Money }, Receipt];
  verifyPayment: [{ paymentRef: string }, Receipt & { settledAmount?: Money }];
  issuePolicy: [{ proposalRef: string; paymentRef: string }, Policy];
  retrievePolicyDocument: [{ policyRef: string }, Document];
  renewPolicy: [{ policyRef: string; proposalRef: string }, Receipt];
  submitClaim: [{ policyRef: string; claimId: string }, Receipt];
  endorsePolicy: [{ policyRef: string; requestId: string }, Receipt];
  cancelPolicy: [{ policyRef: string; requestId: string }, Receipt];
  sendSms: [{ destinationRef: string; templateRef: string }, Receipt];
  sendEmail: [{ destinationRef: string; templateRef: string }, Receipt];
  sendWhatsapp: [{ destinationRef: string; templateRef: string }, Receipt];
  verifyOtp: [{ challengeRef: string; code: string }, { verified: boolean }];
}

export type OperationContext = {
  requestId: string;
  signal: AbortSignal;
  idempotencyKey?: string;
};

export interface ProviderAdapter<K extends keyof ProviderOperations> {
  environment: ProviderEnvironment;
  operation: K;
  execute(
    input: ProviderOperations[K][0],
    context: OperationContext,
  ): Promise<{
    environment: ProviderEnvironment;
    result: ProviderOperations[K][1];
  }>;
}

export const mockVehicleProvider: ProviderAdapter<"verifyVehicle"> = {
  environment: "MOCK",
  operation: "verifyVehicle",
  async execute(input, context) {
    context.signal.throwIfAborted();
    return {
      environment: "MOCK",
      result:
        input.registration === "MOCK-VEHICLE-001"
          ? {
              registration: input.registration,
              classification: "fixture-private-car",
            }
          : null,
    };
  },
};

@Injectable()
export class ProviderRegistry {
  constructor(
    @Inject(ENVIRONMENT) private readonly env: Environment,
    @Inject(LocalSimulatorProvider)
    private readonly simulator: LocalSimulatorProvider,
  ) {}

  insuranceRating(): InsuranceRatingProvider | undefined {
    if (
      this.env.PROVIDER_ENVIRONMENT === this.simulator.environment &&
      this.simulator.enabled()
    )
      return this.simulator;
    return undefined;
  }

  vehicleVerification(): ProviderAdapter<"verifyVehicle"> {
    if (this.env.PROVIDER_ENVIRONMENT === mockVehicleProvider.environment)
      return mockVehicleProvider;
    throw new Error(
      "Vehicle verification is not configured for this environment",
    );
  }
}

@Module({
  providers: [ProviderRegistry, LocalSimulatorProvider],
  exports: [ProviderRegistry],
})
export class ProvidersModule {}
