import { Handshake } from "lucide-react";
import { Shell } from "@insurance/ui";

export default function Home() {
  return (
    <Shell
      label="Partner Portal"
      title="Partner portal"
      description="Workspace for insurance partners and their customer portfolios."
      icon={<Handshake size={22} />}
    >
      <p>
        Partner onboarding, selling workflows, policy management, and earnings
        will open in later phases.
      </p>
    </Shell>
  );
}
