import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/js/globals", () => ({ default: {} }));

import Globals from "../../src/js/globals";
import LayersGroup from "../../src/js/layer-manager/layer-group";

describe("Layer group selection styles", () => {
  it("adds defaults to the group without mutating style ids when reloading", () => {
    Globals.map = { addLayer: vi.fn() };
    const layers = [{ id: "routes", source: "routes", type: "line" }];

    LayersGroup.addGroup("test", layers);
    const firstLoad = Globals.map.addLayer.mock.calls.map(([layer]) => layer);
    Globals.map.addLayer.mockClear();
    LayersGroup.addGroup("test", layers);

    expect(firstLoad).toHaveLength(5);
    expect(firstLoad.every((layer) => layer.metadata.group === "test")).toBe(true);
    expect(firstLoad.every((layer) => layer.id.endsWith("$$$test"))).toBe(true);
    expect(Globals.map.addLayer.mock.calls.map(([layer]) => layer)).toEqual(firstLoad);
    expect(layers[0].id).toBe("routes");
  });
});

describe("Layer group inline images", () => {
  it("switches literal inline icons to monochrome and restores the formatted label", () => {
    const text = ["format", ["image", "test-icon"], {}, "  ", {}, ["get", "count"], {}];
    const original = structuredClone(text);
    Globals.map = {
      getStyle: vi.fn(() => ({
        layers: [{ id: "inline-label", type: "symbol", metadata: { group: "test" } }],
      })),
      getPaintProperty: vi.fn(),
      getLayoutProperty: vi.fn((id, property) => property === "text-field" ? text : undefined),
      setLayoutProperty: vi.fn(),
    };

    LayersGroup.addGray("test");
    expect(Globals.map.setLayoutProperty).toHaveBeenLastCalledWith(
      "inline-label", "text-field",
      ["format", ["image", "test-icon__bw"], {}, "  ", {}, ["get", "count"], {}],
    );

    LayersGroup.addColor("test");
    expect(Globals.map.setLayoutProperty).toHaveBeenLastCalledWith("inline-label", "text-field", original);
  });
});

describe("Layer group grayscale", () => {
  it("converts HSL colors and preserves their transparency and original values", () => {
    const layers = [
      { id: "cluster", type: "symbol", metadata: { group: "test" } },
      { id: "background", type: "circle", metadata: { group: "test" } },
      { id: "route", type: "line", metadata: { group: "test" } },
    ];
    const paint = {
      cluster: { "icon-color": "hsl(162, 50%, 82%)", "icon-halo-color": "hsl(-120deg 100% 50% / 25%)" },
      background: { "circle-color": "hsl(162, 50%, 52%)" },
      route: { "line-color": "hsla(10, 95%, 50%, 0.5)" },
    };
    Globals.map = {
      getStyle: vi.fn(() => ({ layers })),
      getPaintProperty: vi.fn((id, property) => paint[id][property]),
      getLayoutProperty: vi.fn((id, property) => id === "cluster" && property === "icon-image" ? "test-icon" : undefined),
      setPaintProperty: vi.fn(),
      setLayoutProperty: vi.fn(),
    };

    LayersGroup.addGray("test");
    expect(Globals.map.setPaintProperty).toHaveBeenCalledWith("cluster", "icon-color", "#dddddd");
    expect(Globals.map.setPaintProperty).toHaveBeenCalledWith("cluster", "icon-halo-color", "rgba(18, 18, 18, 0.25)");
    expect(Globals.map.setPaintProperty).toHaveBeenCalledWith("background", "circle-color", "#a5a5a5");
    expect(Globals.map.setPaintProperty).toHaveBeenCalledWith("route", "line-color", "rgba(86, 86, 86, 0.5)");
    expect(Globals.map.setLayoutProperty).toHaveBeenCalledWith("cluster", "icon-image", "test-icon__bw");

    LayersGroup.addColor("test");
    expect(Globals.map.setPaintProperty).toHaveBeenCalledWith("cluster", "icon-color", paint.cluster["icon-color"]);
    expect(Globals.map.setPaintProperty).toHaveBeenCalledWith("route", "line-color", paint.route["line-color"]);
    expect(Globals.map.setLayoutProperty).toHaveBeenCalledWith("cluster", "icon-image", "test-icon");
  });

  it("converts HSL colors in step expressions without changing thresholds", () => {
    const color = ["step", ["get", "value"], "hsl(0, 100%, 50%)", 10, "hsl(120, 100%, 50%)"];
    Globals.map = {
      getStyle: vi.fn(() => ({ layers: [{ id: "route", type: "line", metadata: { group: "test" } }] })),
      getPaintProperty: vi.fn((id, property) => property === "line-color" ? color : undefined),
      setPaintProperty: vi.fn(),
    };

    LayersGroup.addGray("test");
    expect(Globals.map.setPaintProperty).toHaveBeenCalledWith(
      "route", "line-color", ["step", ["get", "value"], "#363636", 10, "#b6b6b6"],
    );
    expect(color[2]).toBe("hsl(0, 100%, 50%)");
  });

  it("preserves fully transparent HSL colors", () => {
    Globals.map = {
      getStyle: vi.fn(() => ({ layers: [{ id: "route", type: "line", metadata: { group: "test" } }] })),
      getPaintProperty: vi.fn((id, property) => property === "line-color" ? "hsl(480deg 100% 50% / 0%)" : undefined),
      setPaintProperty: vi.fn(),
    };

    LayersGroup.addGray("test");
    expect(Globals.map.setPaintProperty).toHaveBeenCalledWith("route", "line-color", "rgba(182, 182, 182, 0)");
  });
});

describe("Layer group opacity", () => {
  const expression = ["case", ["boolean", ["feature-state", "selected"], false], 1, 0];
  let layer;
  let opacity;

  beforeEach(() => {
    layer = { id: "selection", type: "line", metadata: { group: "test" } };
    opacity = expression;
    Globals.map = {
      getStyle: vi.fn(() => ({ layers: [layer] })),
      getPaintProperty: vi.fn(() => opacity),
      setPaintProperty: vi.fn((id, property, value) => { opacity = value; }),
      removeLayer: vi.fn(),
    };
  });

  it("preserves selection conditions while changing opacity, without compounding multipliers", () => {
    LayersGroup.addOpacity("test", 0.5);
    expect(opacity).toEqual(["*", 0.5, expression]);

    LayersGroup.addOpacity("test", 0.25);
    expect(opacity).toEqual(["*", 0.25, expression]);

    LayersGroup.addOpacity("test", 1);
    expect(opacity).toEqual(expression);

    LayersGroup.removeGroup("test");
  });

  it("preserves selected expressions on symbols and their independent icon and text opacities", () => {
    layer.type = "symbol";
    Globals.map.getPaintProperty.mockImplementation((id, property) => property === "icon-opacity" ? expression : 0.6);

    LayersGroup.addOpacity("test", 0.5);

    expect(Globals.map.setPaintProperty).toHaveBeenCalledWith("selection", "icon-opacity", ["*", 0.5, expression]);
    expect(Globals.map.setPaintProperty).toHaveBeenCalledWith("selection", "text-opacity", 0.3);

    LayersGroup.addOpacity("test", 1);
    expect(Globals.map.setPaintProperty).toHaveBeenCalledWith("selection", "icon-opacity", expression);
    expect(Globals.map.setPaintProperty).toHaveBeenLastCalledWith("selection", "text-opacity", 0.6);

    LayersGroup.removeGroup("test");
  });
});
