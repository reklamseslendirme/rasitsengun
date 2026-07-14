import assert from "node:assert/strict";
import { getRetrievalFeatureMode } from "../lib/ai/retrieval-mode";
import {
  demoClientPresentationEmail,
  isPresentationModeEnabledForHost,
  presentationHeaderName,
  presentationRouteKind
} from "../lib/presentation-mode";

const managedRuntimeKeys = ["VERCEL", "NETLIFY", "CF_PAGES", "RENDER", "RAILWAY_ENVIRONMENT", "FLY_APP_NAME"] as const;

function main() {
  const previousPresentationMode = process.env.PRESENTATION_MODE;
  const previousNodeEnv = process.env.NODE_ENV;
  const previousManaged = Object.fromEntries(managedRuntimeKeys.map((key) => [key, process.env[key]]));

  try {
    process.env.PRESENTATION_MODE = "true";
    Object.assign(process.env, { NODE_ENV: "development" });
    for (const key of managedRuntimeKeys) delete process.env[key];

    for (const host of ["localhost", "127.0.0.1", "127.0.0.1:3011", "192.168.1.25", "10.0.0.4", "172.20.1.2", "hukuk.local"]) {
      assert.equal(isPresentationModeEnabledForHost(host), true, `${host} should allow local presentation mode.`);
    }
    for (const host of ["rasitsengun.av.tr", "example.com", "172.40.1.2", "8.8.8.8"]) {
      assert.equal(isPresentationModeEnabledForHost(host), false, `${host} should reject presentation mode.`);
    }

    process.env.VERCEL = "1";
    assert.equal(isPresentationModeEnabledForHost("127.0.0.1"), false, "Managed runtimes must disable presentation bypass.");
    delete process.env.VERCEL;

    process.env.PRESENTATION_MODE = "false";
    assert.equal(isPresentationModeEnabledForHost("127.0.0.1"), false);
    process.env.PRESENTATION_MODE = "true";

    Object.assign(process.env, { NODE_ENV: "production" });
    assert.equal(isPresentationModeEnabledForHost("127.0.0.1"), false, "Production must fail closed even on loopback.");
    Object.assign(process.env, { NODE_ENV: "development" });

    assert.equal(presentationRouteKind("/admin"), "admin");
    assert.equal(presentationRouteKind("/admin/leads"), "admin");
    assert.equal(presentationRouteKind("/panel"), "panel");
    assert.equal(presentationRouteKind("/panel/dosyalarim"), "panel");
    assert.equal(presentationRouteKind("/giris"), null);
    assert.equal(presentationHeaderName, "x-presentation-route");
    assert.equal(demoClientPresentationEmail(), "demo.client@example.test");
    assert.equal(getRetrievalFeatureMode({ env: { SEMANTIC_RETRIEVAL_ENABLED: "true", RETRIEVAL_MODE: "hybrid_active" }, presentationMode: true }), "lexical");

    console.log("Presentation mode safety tests passed.");
  } finally {
    restoreEnv("PRESENTATION_MODE", previousPresentationMode);
    restoreEnv("NODE_ENV", previousNodeEnv);
    for (const key of managedRuntimeKeys) restoreEnv(key, previousManaged[key]);
  }
}

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

main();
