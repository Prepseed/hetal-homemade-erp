import { asc } from "drizzle-orm";
import { db } from "@/server/db/client";
import { sitePages } from "@/server/db/schema";
import { route } from "@/server/http/route";

export const GET = route(
  async () => db().select({ slug: sitePages.slug, kind: sitePages.kind, title: sitePages.title, url: sitePages.url, body: sitePages.body }).from(sitePages).orderBy(asc(sitePages.kind), asc(sitePages.title)),
  { permission: "orders.view" },
);
