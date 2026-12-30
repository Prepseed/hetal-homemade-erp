import { route } from "@/server/http/route";
import { listEnquiries } from "@/server/services/whatsapp";

export const GET = route(async () => listEnquiries(), { permission: "whatsapp" });
