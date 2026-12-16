import { detail } from "../../../../../marketplace";
import { ProductDetail } from "../../../../product-detail";

type Props = { params: Promise<{ productId: string; planId: string }> };

export async function generateMetadata({ params }: Props) {
  const { productId, planId } = await params;
  const result = await detail(productId, planId);
  return {
    title:
      result.state === "ready"
        ? (result.data.plan?.name ?? "Insurance plan")
        : "Insurance plan",
  };
}

export default async function Page({ params }: Props) {
  const { productId, planId } = await params;
  return <ProductDetail productId={productId} planId={planId} />;
}
