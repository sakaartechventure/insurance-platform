export type MarketplaceCategory = {
  code: string;
  name: string;
};

export type MarketplacePlan = {
  id: string;
  name: string;
  description: string | null;
};

export type MarketplaceProduct = MarketplacePlan & {
  insurer: string;
  category: MarketplaceCategory;
  parentCategory: MarketplaceCategory | null;
  plans: MarketplacePlan[];
  version: number;
};

export type MarketplaceCatalog = {
  brand: {
    label: string | null;
    accent: "slate" | "indigo" | "teal";
  };
  notice: { text: string; version: string } | null;
  products: MarketplaceProduct[];
};

export type PreviewQuestion = {
  label: string;
  help: string;
  required: boolean;
  conditional: boolean;
};

export type MarketplacePreview = {
  label: string;
  steps: { label: string; questions: PreviewQuestion[] }[];
  documents: { label: string; conditional: boolean }[];
  versions: { form: string; requirements: string[] };
};
