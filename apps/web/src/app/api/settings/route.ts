import { complianceSettingsShape, settingsSchema, type Settings } from "@hetal/core";
import { route } from "@/server/http/route";
import { getSettings, saveSettings } from "@/server/services/settings";

export const GET = route(async () => getSettings());

export const PATCH = route<Partial<Settings>>(async ({ body, user }) => saveSettings(body, user), { permission: "settings", body: settingsSchema.extend(complianceSettingsShape) });
