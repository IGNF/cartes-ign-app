import { describe, expect, it, vi } from "vitest";
import { createPropertyExpression, latest, validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import style from "../../www/data/datatourisme-clustered.json";
import normalStyle from "../../www/data/datatourisme.json";
import { filterClusteredLayer, restoreClusteredLayers } from "../../src/js/isochrone/clustered-layer-filter";

describe("Clustered layer isochrone filters", () => {
  it("preserves filters for multiple groups, including layers without a filter", () => {
    const filters = {
      "clusters$$$first": ["==", ["get", "cluster"], true],
      "points$$$first": ["==", ["get", "cluster"], false],
      "points$$$second": undefined,
    };
    const map = {
      getLayer: vi.fn((id) => id in filters),
      getFilter: vi.fn((id) => filters[id]),
      setFilter: vi.fn(),
    };
    const polygon = { type: "Polygon", coordinates: [] };
    const previousFilters = {};

    filterClusteredLayer(map, [{ id: "clusters$$$first" }, { id: "points$$$first" }], polygon, previousFilters);
    filterClusteredLayer(map, [{ id: "points$$$second" }], polygon, previousFilters);

    expect(map.setFilter).toHaveBeenCalledWith("clusters$$$first", ["all", filters["clusters$$$first"], ["within", polygon]]);
    expect(map.setFilter).toHaveBeenCalledWith("points$$$first", ["all", filters["points$$$first"], ["within", polygon]]);
    expect(map.setFilter).toHaveBeenCalledWith("points$$$second", ["within", polygon]);

    map.setFilter.mockClear();
    restoreClusteredLayers(map, previousFilters);
    for (const [id, filter] of Object.entries(filters)) {
      expect(map.setFilter).toHaveBeenCalledWith(id, filter);
    }
    expect(map.setFilter).toHaveBeenCalledTimes(3);
  });

  it("does not restore filters on layers removed from the map", () => {
    const map = { getLayer: vi.fn(() => undefined), setFilter: vi.fn() };
    restoreClusteredLayers(map, { "points$$$first": ["==", ["get", "cluster"], false] });
    expect(map.setFilter).not.toHaveBeenCalled();
  });
});

describe("Bundled clustered styles", () => {
  it("preserves cluster radii by zoom and point count", () => {
    const cluster = style.layers.find((layer) => layer.id === "datatourisme-clusters");
    const radiusExpression = createPropertyExpression(cluster.paint["circle-radius"], "circle-radius", latest.paint_circle["circle-radius"]);
    expect(validateStyleMin(style)).toEqual([]);
    expect(radiusExpression.result).toBe("success");

    for (const [zoom, count, radius] of [
      [9, 1, 14.4],
      [9, 1000, 25.92],
      [15, 50, 33.6],
      [19, 1000, 51.84],
      [22, 2000, 51.84],
    ]) {
      const actualRadius = radiusExpression.value.evaluate(
        { zoom },
        { type: "Point", properties: { point_count: count } },
      );
      expect(actualRadius).toBeCloseTo(radius);
    }
  });

  it("keeps both cluster outlines at constant pixel widths", () => {
    const cluster = style.layers.find((layer) => layer.id === "datatourisme-clusters");
    const background = style.layers.find((layer) => layer.id === "datatourisme-clusters-back-stroke");
    const foregroundRadius = createPropertyExpression(cluster.paint["circle-radius"], "circle-radius", latest.paint_circle["circle-radius"]);
    const backgroundRadius = createPropertyExpression(background.paint["circle-radius"], "circle-radius", latest.paint_circle["circle-radius"]);
    expect(foregroundRadius.result).toBe("success");
    expect(backgroundRadius.result).toBe("success");
    expect(cluster.paint["circle-stroke-width"]).toBe(2);
    expect(cluster.paint["circle-pitch-scale"]).toBe("viewport");
    expect(background.paint["circle-pitch-scale"]).toBe("viewport");

    for (const zoom of [9, 12.5, 15, 17.5, 19, 22]) {
      for (const count of [1, 25, 50, 200, 1000, 2000]) {
        const feature = { type: "Point", properties: { point_count: count } };
        expect(backgroundRadius.value.evaluate({ zoom }, feature)
          - foregroundRadius.value.evaluate({ zoom }, feature)).toBeCloseTo(3);
      }
    }
  });

  it("centers the inline icon and count together", () => {
    const symbol = style.layers.find((layer) => layer.id === "datatourisme-cluster-counts");
    const text = createPropertyExpression(symbol.layout["text-field"], "text-field", latest.layout_symbol["text-field"]);
    expect(validateStyleMin(style)).toEqual([]);
    expect(text.result).toBe("success");
    expect(symbol.layout["text-anchor"]).toBe("center");
    expect(symbol.layout["text-offset"] ?? [0, 0]).toEqual([0, 0]);
    expect(symbol.layout["icon-image"]).toBeUndefined();
    for (const count of [1, 42, "1k"]) {
      const formatted = text.value.evaluate(
        { zoom: 12 },
        { type: "Point", properties: { point_count_abbreviated: count } },
        {}, undefined, ["datatourisme-fma-icon"],
      );
      expect(formatted.sections[0].image.name).toBe("datatourisme-fma-icon");
      expect(formatted.toString()).toBe(` ${count}`);
    }
  });

  it("keeps the Datatourisme clustered source distinct and separates clusters from points", () => {
    const sourceId = "datatourisme-clustered";
    expect(style.sources[sourceId].url).toMatch(/^pmtiles:\/\//);
    expect(Object.keys(normalStyle.sources)).not.toContain(sourceId);
    for (const layer of style.layers) {
      expect(layer.source).toBe(sourceId);
      expect(layer["source-layer"]).toBe("pois");
      const isCluster = ["datatourisme-clusters-back-stroke", "datatourisme-clusters", "datatourisme-cluster-counts"].includes(layer.id);
      expect(layer.filter).toEqual(["==", ["get", "cluster"], isCluster]);
    }
  });

  it("uses the stable URI for point selection", () => {
    expect(style.sources["datatourisme-clustered"].promoteId).toEqual({ pois: "uri" });
  });
});
