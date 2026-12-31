import { route } from "@/server/http/route";
import { couponOffer } from "@/server/services/offers";

/** Is this coupon code good today? Answers with its offer, else says why not. Anyone who books or bills may ask. */
export const GET = route(
  async ({ query }) => {
    const { id, name } = await couponOffer((query.code ?? "").trim().toUpperCase());
    return { id, name };
  },
  { permission: "orders.view" },
);
