import { readFileSync } from "node:fs";
import { createAssert } from "./helpers/assert.ts";

const { assert, summary } = createAssert();
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const page = read("../src/features/settings/Page.tsx");
assert(page.includes('"IDENTITY_NUMBERS"'), "identity numbers tab id is registered");
assert(
  page.includes('{ id: "IDENTITY_NUMBERS", label: t("settings.tabs.identityNumbers"), icon: Hash }'),
  "identity numbers tab descriptor uses the Hash icon"
);
assert(
  page.includes('["SECURITY", "API_KEYS", "IDENTITY_NUMBERS"]'),
  "IT admin tab filter allows identity numbers"
);
assert(
  page.includes('canManageFullSettings || tab.id !== "IDENTITY_NUMBERS"'),
  "certificate branch hides identity numbers from non-admins"
);
assert(
  page.includes('tab.id !== "CERTIFICATES" && tab.id !== "IDENTITY_NUMBERS"'),
  "default branch hides identity numbers from non-admins"
);
assert(
  page.includes('setActiveTab(tabs[0]?.id || "GENERAL")'),
  "unauthorized identity deep links go to the first visible tab"
);
assert(
  page.includes('activeTab === "IDENTITY_NUMBERS" && canManageFullSettings'),
  "identity tab renders only for full settings admins"
);
assert(
  page.includes("identityNumberGeneration: identityRules"),
  "identity rules are saved through the school PATCH"
);
assert(page.includes('t("settings.identityNumberTab.saved")'), "success toast uses the planned key");
assert(
  page.includes('t("settings.identityNumberTab.saveFailed")'),
  "failure toast uses the planned key"
);

const tab = read("../src/features/settings/components/IdentityNumberGenerationTab.tsx");
assert(tab.includes("const ruleKey"), "component maps kinds to lowercase rule keys");
assert(
  tab.includes("parseIdentityNumberRules(rules)"),
  "component normalizes incomplete rules before reading rule fields"
);
assert(
  tab.includes("validateIdentityNumberRules(normalizedRules)"),
  "component validates normalized rules before save"
);
assert(tab.includes("onClick={onSave}"), "save button invokes the settings save handler");
assert(tab.includes('loading={saving}'), "save button shows loading feedback and prevents repeat saves");
assert(
  tab.includes('t("common:saveChanges")') && tab.includes('t("common:saving")'),
  "save button labels use localized common save strings"
);
assert(page.includes('showToast(t("settings.identityNumberTab.saved"))'), "successful save shows a notification");
assert(tab.includes('s("previewOnly")'), "component shows the preview-only caveat");
assert(tab.includes("disabled={Boolean(error) || statusLoading}"), "invalid or loading rules cannot be saved");

const api = read("../src/features/settings/api.ts");
assert(api.includes("fetchIdentityNumberRules"), "settings API exposes the status endpoint");
assert(api.includes("export type { IdentityNumberRulesStatus }"), "status type is exported from api.ts");

const helper = read("../src/lib/identityNumberGeneration.ts");
assert(
  helper.includes("JSON.parse(value)"),
  "frontend hydrates serialized identity number rules"
);
assert(
  helper.includes("parseNumber(raw.padding, fallback.padding"),
  "frontend preserves the staff padding fallback"
);

const route = read("../services/identity/src/routes/schoolRoutes.ts");
assert(
  route.includes('requireRoles(["SCHOOL_ADMIN", "IT_ADMIN"])'),
  "status route requires school and IT admins"
);
const controller = read("../services/identity/src/controllers/schoolController.ts");
assert(
  controller.includes("canManageIdentityNumberRules(String(user?.role || \"\"))"),
  "controller rechecks identity rule authorization"
);

summary("settings-identity-numbers-tab");
