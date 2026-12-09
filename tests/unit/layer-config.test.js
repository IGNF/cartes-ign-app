import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/js/globals", () => ({ default: { online: true } }));
vi.mock("../../src/js/utils/config-utils", () => ({
  config: {
    configLayers: {
      layers: {
        "TEST$TMS": { styles: ["https://example.test/style.json", "data/style.json"] },
        "LOCAL$TMS": { styles: ["data/local.json"] },
        "REMOTE$TMS": { styles: ["https://example.test/remote.json"] },
        "TEST$WMTS": { style: "normal" },
      },
    },
    baseLayers: { "base-layers": [], "rlt-layers": [] },
    thematicLayers: [],
    tempLayers: [],
    layerTags: {},
  },
}));

describe("Vector style sources", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LOCAL_CONFIG", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["development", ""],
    ["development", "false"],
    ["production", "true"],
  ])("uses bundled styles with NODE_ENV=%s and LOCAL_CONFIG=%s", async (nodeEnv, localConfig) => {
    vi.stubEnv("NODE_ENV", nodeEnv);
    vi.stubEnv("LOCAL_CONFIG", localConfig);
    const { default: layers } = await import("../../src/js/layer-manager/layer-config");

    expect(layers.getLayerProps("TEST$TMS").style).toBe("data/style.json");
    expect(layers.getLayerProps("LOCAL$TMS").style).toBe("data/local.json");
    expect(layers.getLayerProps("TEST$WMTS").style).toBe("normal");
  });

  it.each(["", "false"])("keeps remote styles and the bundled fallback in production with LOCAL_CONFIG=%s", async (localConfig) => {
    vi.stubEnv("LOCAL_CONFIG", localConfig);
    const { default: layers } = await import("../../src/js/layer-manager/layer-config");

    expect(layers.getLayerProps("TEST$TMS")).toEqual(expect.objectContaining({
      style: "https://example.test/style.json",
      fallbackStyle: "data/style.json",
    }));
  });

  it("reports missing bundled styles instead of fetching remote styles in local mode", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const { default: layers } = await import("../../src/js/layer-manager/layer-config");

    expect(() => layers.getLayerProps("REMOTE$TMS")).toThrow("Missing local vector style for layer REMOTE$TMS");
  });
});
