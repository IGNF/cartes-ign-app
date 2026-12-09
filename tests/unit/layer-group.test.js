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
