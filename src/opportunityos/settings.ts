import { z } from "zod";
import { masterKeyAvailable } from "./credentials.js";
import { getSetting, logActivity, setSetting } from "./store.js";

const settingsSchema = z.object({
  theme: z.enum(["system", "light", "dark"]).optional(),
  syncOnLaunch: z.boolean().optional(),
  showSalary: z.boolean().optional(),
}).strict();

export interface OpportunitySettings {
  theme: "system" | "light" | "dark";
  syncOnLaunch: boolean;
  showSalary: boolean;
}

const DEFAULTS: OpportunitySettings = {
  theme: "system", syncOnLaunch: true, showSalary: true,
};

export function appSettings(): OpportunitySettings {
  return { ...DEFAULTS, ...(getSetting("general") as Partial<OpportunitySettings> | undefined) };
}

export function updateAppSettings(value: unknown): OpportunitySettings {
  const patch = settingsSchema.parse(value);
  const next = { ...appSettings(), ...patch };
  setSetting("general", next);
  logActivity("settings", "Updated general preferences");
  return next;
}

export function privacyStatus() {
  return {
    localOnly: true,
    telemetryEnabled: false,
    uploadedDocumentsPublic: false,
    credentialEncryption: "AES-256-GCM",
    masterKeyConfigured: masterKeyAvailable(),
    browserAutomation: "Visible Playwright browser; submission requires explicit approval.",
  };
}
