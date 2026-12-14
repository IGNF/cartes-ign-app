import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/js/globals", () => ({ default: { online: true } }));
vi.mock("../../src/js/utils/config-utils", () => ({
  config: {
    configLayers: {
      layers: {
        "TEST$TMS": { styles: ["https://example.test/style.json", "data/style.json"] },
        "LOCAL$TMS": { styles: ["data/local.json"] },
        "REMOTE$TMS": { styles: ["https://example.test/remote.json"] },
        "CLUSTERED$TMS": {
          styles: ["https://example.test/style.json", "data/style.json"],
          stylesClustered: ["https://example.test/clustered.json", "data/clustered.json"],
        },
        "CLUSTERED_REMOTE$TMS": {
          styles: ["https://example.test/style.json", "data/style.json"],
          stylesClustered: ["https://example.test/clustered.json"],
        },
        "LOCAL_FIRST$TMS": { styles: ["data/local.json", "https://example.test/remote.json"] },
        "TEST$WMTS": { style: "normal" },
      },
    },
    baseLayers: { "base-layers": [], "rlt-layers": [] },
    thematicLayers: [],
    tempLayers: [],
    layerTags: {},
  },
}));

import { config } from "../../src/js/utils/config-utils";

describe("Vector style sources", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LOCAL_CONFIG", "");
    config.tempLayers = [];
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
    expect(layers.getLayerProps("CLUSTERED$TMS")).toEqual(expect.objectContaining({
      style: "data/clustered.json",
      fallbackStyle: "data/clustered.json",
      clustered: true,
    }));
    expect(layers.getLayerProps("LOCAL_FIRST$TMS").fallbackStyle).toBe("data/local.json");
    expect(layers.getLayerProps("TEST$WMTS").style).toBe("normal");
  });

  it.each(["", "false"])("keeps remote styles and the bundled fallback in production with LOCAL_CONFIG=%s", async (localConfig) => {
    vi.stubEnv("LOCAL_CONFIG", localConfig);
    const { default: layers } = await import("../../src/js/layer-manager/layer-config");

    expect(layers.getLayerProps("TEST$TMS")).toEqual(expect.objectContaining({
      style: "https://example.test/style.json",
      fallbackStyle: "data/style.json",
    }));
    expect(layers.getLayerProps("CLUSTERED$TMS")).toEqual(expect.objectContaining({
      style: "https://example.test/clustered.json",
      fallbackStyle: "data/clustered.json",
      clustered: true,
    }));
  });

  it("reports missing bundled styles instead of fetching remote styles in local mode", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const { default: layers } = await import("../../src/js/layer-manager/layer-config");

    expect(() => layers.getLayerProps("REMOTE$TMS")).toThrow("Missing local vector style for layer REMOTE$TMS");
    expect(() => layers.getLayerProps("CLUSTERED_REMOTE$TMS")).toThrow("Missing local vector style for layer CLUSTERED_REMOTE$TMS");
  });
});

describe("Clustered layer configuration", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LOCAL_CONFIG", "");
    config.tempLayers = [];
    config.configLayers.layers["OTHER$PMTILES"] = {
      styles: ["normal-style", "normal-fallback"],
      serverUrl: "normal-url",
    };
    config.configLayers.layers["OTHER$TMS"] = {
      styles: ["normal-style", "normal-fallback"],
      serverUrl: "normal-url",
    };
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    delete config.configLayers.layers["OTHER$PMTILES"];
    delete config.configLayers.layers["OTHER$TMS"];
  });

  it.each(["OTHER$TMS", "OTHER$PMTILES"])("recognizes clustered vector layer %s", async (id) => {
    config.configLayers.layers[id].stylesClustered = ["cluster-style", "cluster-fallback"];
    const { default: layers } = await import("../../src/js/layer-manager/layer-config");

    expect(layers.getLayerProps(id)).toEqual(expect.objectContaining({
      style: "cluster-style",
      fallbackStyle: "cluster-fallback",
      url: "normal-url",
      clustered: true,
    }));
    expect(layers.isClusteredLayer(id)).toBe(true);
  });

  it.each([undefined, [], [""]])("uses normal styles for incomplete clustered configuration %o", async (stylesClustered) => {
    config.configLayers.layers["OTHER$PMTILES"].stylesClustered = stylesClustered;
    const { default: layers } = await import("../../src/js/layer-manager/layer-config");

    expect(layers.getLayerProps("OTHER$PMTILES")).toEqual(expect.objectContaining({
      style: "normal-style",
      fallbackStyle: "normal-fallback",
      url: "normal-url",
      clustered: false,
    }));
    expect(layers.isClusteredLayer("OTHER$PMTILES")).toBe(false);
  });

  it("allows a clustered style without a fallback URL", async () => {
    config.configLayers.layers["OTHER$PMTILES"].stylesClustered = ["cluster-style"];
    const { default: layers } = await import("../../src/js/layer-manager/layer-config");

    expect(layers.getLayerProps("OTHER$PMTILES")).toEqual(expect.objectContaining({
      style: "cluster-style",
      fallbackStyle: undefined,
      url: "normal-url",
      clustered: true,
    }));
  });

  it.each([
    [{ layerUrlClustered: "cluster-url", layerClustered: [{ id: "clusters" }] }, true],
    [{ layerUrlClustered: "cluster-url" }, false],
    [{ layerClustered: [{ id: "clusters" }] }, false],
    [{}, false],
  ])("selects the appropriate temporary layer variant for %o", async (variant, clustered) => {
    config.tempLayers = [{
      id: "event", layerSourceType: "vector", layerUrl: "normal-url",
      layer: [{ id: "points" }], ...variant,
    }];
    const { default: layers } = await import("../../src/js/layer-manager/layer-config");

    expect(layers.isClusteredLayer("event")).toBe(clustered);
    expect(layers.getTempLayerProps("event")).toEqual(expect.objectContaining({
      clustered,
      url: clustered ? "cluster-url" : "normal-url",
      layerDef: clustered ? [{ id: "clusters" }] : [{ id: "points" }],
    }));
  });
});
