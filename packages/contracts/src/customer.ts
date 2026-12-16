import type {
  DynamicForm,
  FormBundle,
  FormValue,
  GroupValues,
} from "./dynamic-forms";
import type { MotorStatus } from "./motor";

import type { HealthStatus } from "./health";

export type CustomerJourneySummary = {
  id: string;
  product: string;
  plan: string;
  updatedAt: string;
  revision: number;
};

export type CustomerJourney = CustomerJourneySummary & {
  questionnaire: { bundle: FormBundle; form: DynamicForm };
  answers: Record<string, FormValue>;
  step: number;
  complete: boolean;
  readOnly: boolean;
  motor?: MotorStatus;
  health?: HealthStatus;
  groupAnswers?: GroupValues;
  simulator?: { quotation: boolean; registration: boolean };
};

export type CustomerNotice = { text: string; version: string };

export type CustomerAccountView = {
  displayName: string;
  email: string;
  emailVerified: boolean;
  mobileVerified: boolean;
  optionalUpdates: boolean;
  notice: CustomerNotice | null;
  history: {
    id: string;
    purpose: string;
    decision: "GRANTED" | "WITHDRAWN";
    recordedAt: string;
    noticeVersion: string;
  }[];
  security: { signedInAt: string; expiresAt: string };
  journeys: CustomerJourneySummary[];
  journeyCount: number;
};

export interface CustomerContactVerificationProvider {
  issue(request: {
    customerId: string;
    channel: "mobile-otp" | "email";
    purpose: "verify-contact" | "recover-account";
    destination: string;
  }): Promise<{ challengeId: string; expiresAt: string }>;
  verify(request: {
    challengeId: string;
    customerId: string;
    proof: string;
  }): Promise<{ verifiedAt: string } | null>;
}
