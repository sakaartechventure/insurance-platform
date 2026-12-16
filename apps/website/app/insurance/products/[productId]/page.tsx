import { detail } from "../../../marketplace";
import { ProductDetail } from "../../product-detail";

type Props = { params: Promise<{ productId: string }> };

export async function generateMetadata({ params }: Props) {
  const result = await detail((await params).productId);
  return {
    title:
      result.state === "ready" ? result.data.product.name : "Insurance product",
  };
}

export default async function Page({ params }: Props) {
  return <ProductDetail productId={(await params).productId} />;
}
