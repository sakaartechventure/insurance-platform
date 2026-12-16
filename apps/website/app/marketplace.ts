import { cache } from "react";
import type {
  MarketplaceCatalog,
  MarketplacePlan,
  MarketplacePreview,
  MarketplaceProduct,
  MotorCategory,
  HealthEntry,
} from "@insurance/contracts";
import {
  Bike,
  CarFront,
  Heart,
  HeartPulse,
  House,
  LayoutGrid,
  Plane,
  Shield,
  Truck,
} from "lucide-react";

export const categories = [
  { code: "mp-car", name: "Car", icon: CarFront, tone: "blue" },
  { code: "mp-bike", name: "Bike", icon: Bike, tone: "mint" },
  {
    code: "mp-commercial",
    name: "Commercial vehicle",
    icon: Truck,
    tone: "gold",
  },
  { code: "mp-health", name: "Health", icon: HeartPulse, tone: "rose" },
  { code: "mp-term", name: "Term", icon: Shield, tone: "blue" },
  { code: "mp-life", name: "Life", icon: Heart, tone: "mint" },
  { code: "mp-travel", name: "Travel", icon: Plane, tone: "gold" },
  { code: "mp-home", name: "Home", icon: House, tone: "rose" },
] as const;
export const motorCode = "mp-motor";
export const healthCode = "mp-health";
export const featuredCategories = [
  {
    code: motorCode,
    name: "Motor insurance",
    description: "Cars, bikes and commercial vehicles",
    href: "/insurance/motor",
    icon: CarFront,
    tone: "mint",
  },
  {
    code: healthCode,
    name: "Health insurance",
    description: "Hospital cover and plan benefits",
    href: "/insurance/health",
    icon: HeartPulse,
    tone: "rose",
  },
] as const;
export const matchesCategory = (product: MarketplaceProduct, code: string) =>
  product.category.code === code || product.parentCategory?.code === code;
export const fallbackBrand = "Coverlane";
export const categoryIcon = (code: string) =>
  categories.find((category) => category.code === code)?.icon ?? LayoutGrid;
export const categoryHref = (code: string) =>
  `/insurance?category=${encodeURIComponent(code)}`;
export const productHref = (product: MarketplaceProduct) =>
  `/insurance/products/${product.id}`;
export const planHref = (product: MarketplaceProduct, plan: MarketplacePlan) =>
  `${productHref(product)}/plans/${plan.id}`;

export type Detail = {
  product: MarketplaceProduct;
  plan: MarketplacePlan | null;
  preview: MarketplacePreview | null;
  draftAvailable?: boolean;
};
type Result<T> = { state: "ready"; data: T } | { state: "error" | "missing" };

async function read<T>(path: string): Promise<Result<T>> {
  try {
    const base = process.env.MARKETPLACE_API_URL ?? "http://127.0.0.1:4000";
    const response = await fetch(new URL("/v1/marketplace/" + path, base), {
      cache: "no-store",
      signal: AbortSignal.timeout(4500),
    });
    if (response.status === 404) return { state: "missing" };
    if (!response.ok) return { state: "error" };
    return { state: "ready", data: (await response.json()) as T };
  } catch {
    return { state: "error" };
  }
}

export const catalog = cache(() => read<MarketplaceCatalog>("catalog"));
export const motorAvailability = cache(() => read<MotorCategory[]>("motor"));
export const healthAvailability = cache(() => read<HealthEntry[]>("health"));
export const detail = cache((productId: string, planId?: string) => {
  const product = `products/${encodeURIComponent(productId)}`;
  return read<Detail>(
    planId ? `${product}/plans/${encodeURIComponent(planId)}` : product,
  );
});
