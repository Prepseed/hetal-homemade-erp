import { publicOrderSchema } from "@hetal/core";
import type { z } from "zod";
import { rateLimit } from "@/server/auth/rateLimit";
import { AppError } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { activeOnly, getCatalogue } from "@/server/services/catalogue";
import { getSettings } from "@/server/services/settings";
import { readOrderLink, submitOrderLink } from "@/server/services/whatsapp";

const limit = (ip: string) => {
  if (!rateLimit(`public:${ip}`, 30, 60_000)) throw new AppError(429, "RATE_LIMITED", "Too many requests. Wait a minute.");
};

export const GET = route(
  async ({ params, ip }) => {
    limit(ip);
    const link = await readOrderLink(params.token ?? "");
    const { businessName, phone, deliveryFeePaise, mixed250MoreThanBoxes } = await getSettings();
    const catalogue = activeOnly(await getCatalogue());
    // The public form takes no coupons, and the codes are the shop's to hand out.
    return { ...link, catalogue: { ...catalogue, offers: catalogue.offers?.filter((o) => !o.code) }, business: { businessName, phone, deliveryFeePaise, mixed250MoreThanBoxes } };
  },
  { public: true },
);

export const POST = route<z.output<typeof publicOrderSchema>>(
  async ({ params, body, ip }) => {
    limit(ip);
    return submitOrderLink(params.token ?? "", body);
  },
  { public: true, body: publicOrderSchema },
);
