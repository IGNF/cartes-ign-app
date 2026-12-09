import { describe, expect, it } from "vitest";
import { createExpression, validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { withDefaultSelectionStyles } from "../../src/js/map-interactivity/selection-styles";

const line = {
  id: "line",
  type: "line",
  source: "test",
  "source-layer": "routes",
  minzoom: 5,
  maxzoom: 18,
  paint: { "line-color": "red" },
};

describe("Default selection styles", () => {
  it("adds a valid default for each geometry, on the same source, visible only when selected", () => {
    const layers = withDefaultSelectionStyles([line]);
    const defaults = layers.slice(1);

    expect(defaults).toHaveLength(4);
    expect(validateStyleMin({
      version: 8,
      sources: { test: { type: "vector", tiles: ["https://example.com/{z}/{x}/{y}.pbf"] } },
      layers,
    })).toEqual([]);
    for (const layer of defaults) {
      expect(layer).toMatchObject({ source: "test", "source-layer": "routes", minzoom: 5, maxzoom: 18, metadata: { state: "selected" } });
      const opacity = createExpression(layer.paint[`${layer.type}-opacity`], `layers[1].paint.${layer.type}-opacity`);
      expect(opacity.result).toBe("success");
      expect(opacity.value.evaluate({}, null, {})).toBe(0);
      expect(opacity.value.evaluate({}, null, { selected: false })).toBe(0);
      expect(opacity.value.evaluate({}, null, { selected: true })).toBeGreaterThan(0);
    }
    expect(defaults.map((layer) => layer.filter[2])).toEqual(["Point", "LineString", "Polygon", "Polygon"]);
  });

  it("keeps a declared selection layer without adding a competing default", () => {
    const custom = {
      ...line,
      id: "custom",
      metadata: { state: "selected" },
      paint: { "line-color": ["case", ["boolean", ["feature-state", "selected"], false], "black", "red"] },
    };

    expect(withDefaultSelectionStyles([line, custom])).toEqual([line, custom]);
  });

  it("detects custom selection per source and source-layer, not per rendering layer", () => {
    const custom = {
      ...line,
      metadata: { state: "selected" },
      paint: { "line-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 1, 0] },
    };
    const otherSource = { ...line, id: "other-source", source: "other" };
    const otherSourceLayer = { ...line, id: "other-source-layer", "source-layer": "rivers" };
    const layers = withDefaultSelectionStyles([custom, otherSource, otherSourceLayer]);

    expect(layers.slice(3)).toHaveLength(8);
    expect(layers.slice(3).filter((layer) => layer.source === "test" && layer["source-layer"] === "routes")).toEqual([]);
  });

  it.each([undefined, "hover", true])("adds defaults when state metadata is %s, even with a selected expression", (state) => {
    const custom = {
      ...line,
      metadata: { state },
      paint: {
        "line-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 1, 0],
      },
    };

    expect(withDefaultSelectionStyles([custom])).toHaveLength(5);
  });

  it("does not duplicate defaults for multiple layers using the same source-layer or on repeated augmentation", () => {
    const input = [line, { ...line, id: "labels", type: "symbol", paint: {} }];
    const result = withDefaultSelectionStyles(input);

    expect(input).toHaveLength(2);
    expect(result).toHaveLength(6);
    expect(withDefaultSelectionStyles(result)).toEqual(result);
  });

  it("supports GeoJSON sources without a source-layer and leaves rasters untouched", () => {
    const geojson = { ...line };
    delete geojson["source-layer"];
    const raster = { id: "raster", source: "raster", type: "raster" };
    const layers = withDefaultSelectionStyles([geojson, raster]);

    expect(layers).toHaveLength(6);
    expect(layers.slice(2).every((layer) => !("source-layer" in layer))).toBe(true);
    expect(layers.slice(0, 2)).toEqual([geojson, raster]);
  });

  it("does not make a hidden source-layer visible", () => {
    const layers = withDefaultSelectionStyles([{ ...line, layout: { visibility: "none" } }]);

    expect(layers.slice(1).every((layer) => layer.layout.visibility === "none")).toBe(true);
  });
});
