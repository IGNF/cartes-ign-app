import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/js/globals", () => ({
  default: {
    backButtonState: "position%pr",
    comparePoi: { opened: false },
    interactivityIndicator: { pii: false, shown: false },
    position: { compute: vi.fn().mockResolvedValue() },
    menu: { open: vi.fn() },
  },
}));
vi.mock("../../src/js/dom", () => ({
  default: {
    $fullScreenBtn: {
      querySelector: () => ({ classList: { contains: () => false } }),
    },
    $backTopLeftBtn: { click: vi.fn() },
  },
}));
vi.mock("../../src/js/layer-manager/layer-config", () => ({
  default: {
    getTempLayers: vi.fn().mockReturnValue([]),
    isClusteredLayer: vi.fn((id) => ["first$TMS", "second$PMTILES", "event"].includes(id)),
  },
}));
vi.mock("../../src/js/map-interactivity/feature-property-filter", () => ({ default: vi.fn() }));
vi.mock("../../src/js/map-interactivity/gfi-rules", () => ({
  default: { parseGFI: vi.fn().mockReturnValue({ title: "Test", html: "", html2: "" }) },
}));
vi.mock("../../src/js/map-interactivity/legend-plan-ign", () => ({ default: {} }));
vi.mock("../../src/js/utils/gis-utils", () => ({ default: {} }));

import DOM from "../../src/js/dom";
import Globals from "../../src/js/globals";
import gfiRules from "../../src/js/map-interactivity/gfi-rules";
import MapInteractivity from "../../src/js/map-interactivity/map-interactivity";

describe("MapInteractivity landmark clicks", () => {
  let map;
  let interactivity;

  beforeEach(() => {
    vi.useFakeTimers();
    map = {
      addSource: vi.fn(),
      addLayer: vi.fn(),
      once: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
      queryRenderedFeatures: vi.fn(),
      easeTo: vi.fn(),
      getZoom: vi.fn(() => 8),
    };
    interactivity = new MapInteractivity(map);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    "my-account-landmark",
    "my-account-compare-landmark",
    "comparepoi",
  ])("does not close the position opened by the %s click handler", async (source) => {
    map.queryRenderedFeatures.mockReturnValue([{
      source,
      layer: { id: source },
      properties: { visible: true },
    }]);

    interactivity.handleInfoOnMapSafe({ point: { x: 100, y: 100 } });
    await vi.advanceTimersByTimeAsync(250);

    expect(map.queryRenderedFeatures).toHaveBeenCalledOnce();
    expect(DOM.$backTopLeftBtn.click).not.toHaveBeenCalled();
    expect(map.once).toHaveBeenLastCalledWith("click", interactivity.handleInfoOnMapSafe);
  });

  it.each(["first$TMS", "second$PMTILES"])("zooms to the expansion zoom when clicking a cluster in %s", async (group) => {
    map.queryRenderedFeatures.mockReturnValue([{
      source: "cluster-source",
      layer: { id: `cluster-counts$$$${group}`, metadata: { group } },
      properties: { cluster: true, expansion_zoom: 12 },
      geometry: { type: "Point", coordinates: [2.35, 48.86] },
    }]);

    interactivity.handleInfoOnMapSafe({ point: { x: 100, y: 100 } });
    await vi.advanceTimersByTimeAsync(250);

    expect(map.easeTo).toHaveBeenCalledWith({ center: [2.35, 48.86], zoom: 12 });
    expect(map.once).toHaveBeenLastCalledWith("click", interactivity.handleInfoOnMapSafe);
  });

  it.each([
    ["cluster-counts$$$first$TMS", "cluster-source"],
    ["cluster-counts", "event"],
  ])("recognizes a cluster without group metadata for %s", async (id, source) => {
    map.queryRenderedFeatures.mockReturnValue([{
      source,
      layer: { id },
      properties: { cluster: true },
      geometry: { type: "Point", coordinates: [2.35, 48.86] },
    }]);

    interactivity.handleInfoOnMapSafe({ point: { x: 100, y: 100 } });
    await vi.advanceTimersByTimeAsync(250);

    expect(map.easeTo).toHaveBeenCalledWith({ center: [2.35, 48.86], zoom: 10 });
  });

  it("does not treat a cluster-like feature from an unconfigured layer as a clustered layer", async () => {
    map.queryRenderedFeatures.mockReturnValue([{
      source: "other",
      layer: { id: "other", metadata: { group: "other" } },
      properties: { cluster: true, expansion_zoom: 12 },
      geometry: { type: "Point", coordinates: [2.35, 48.86] },
    }]);

    interactivity.handleInfoOnMapSafe({ point: { x: 100, y: 100 } });
    await vi.advanceTimersByTimeAsync(250);

    expect(map.easeTo).not.toHaveBeenCalled();
  });

  it("waits 250 ms before processing a single click", async () => {
    interactivity.handleInfoOnMap = vi.fn().mockResolvedValue();
    const event = { point: { x: 100, y: 100 } };

    interactivity.handleInfoOnMapSafe(event);
    await vi.advanceTimersByTimeAsync(249);
    expect(interactivity.handleInfoOnMap).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(interactivity.handleInfoOnMap).toHaveBeenCalledExactlyOnceWith(event);
  });

  it.each(["click", "touchstart"])("cancels the pending click on a second %s", async (eventType) => {
    interactivity.handleInfoOnMap = vi.fn().mockResolvedValue();
    const event = { point: { x: 100, y: 100 } };

    interactivity.handleInfoOnMapSafe(event);
    await vi.advanceTimersByTimeAsync(100);
    if (eventType === "click") {
      interactivity.handleInfoOnMapSafe(event);
    } else {
      const touchHandler = map.on.mock.calls.find(([type]) => type === "touchstart")[1];
      touchHandler();
    }
    await vi.advanceTimersByTimeAsync(250);

    expect(interactivity.handleInfoOnMap).not.toHaveBeenCalled();
    expect(DOM.$backTopLeftBtn.click).not.toHaveBeenCalled();
  });
});

describe("MapInteractivity feature-state selection", () => {
  let map;
  let interactivity;
  let sources;
  let feature;
  const event = { point: { x: 100, y: 100 }, lngLat: { lng: 6, lat: 45 } };

  beforeEach(() => {
    feature = {
      type: "Feature",
      id: 0,
      source: "test-source",
      sourceLayer: "test-source-layer",
      layer: {
        id: "test-layer$$$TEST$TMS",
        source: "test-source",
      },
      geometry: { type: "LineString", coordinates: [[6, 45], [6.1, 45.1]] },
      properties: {},
    };
    sources = {
      "test-source": {},
      "map-interactivity-point": { setData: vi.fn() },
      "map-interactivity-polygon": { setData: vi.fn() },
    };
    map = {
      addSource: vi.fn(),
      addLayer: vi.fn(),
      once: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
      getSource: vi.fn((id) => sources[id]),
      getLayer: vi.fn(() => feature.layer),
      getZoom: vi.fn().mockReturnValue(14),
      queryRenderedFeatures: vi.fn(() => [feature]),
      setFeatureState: vi.fn(),
      removeFeatureState: vi.fn(),
    };
    interactivity = new MapInteractivity(map, {});
  });

  it("opens the clicked object's information at the intermediate scroll anchor", async () => {
    await interactivity.handleInfoOnMap(event);

    expect(Globals.menu.open).toHaveBeenCalledExactlyOnceWith("position%TEST$TMS", 1);
  });

  it("selects only the clicked id without copying its geometry and clears only the selected state", async () => {
    await interactivity.handleInfoOnMap(event);
    const target = { source: "test-source", sourceLayer: "test-source-layer", id: 0 };

    expect(map.setFeatureState).toHaveBeenCalledExactlyOnceWith(target, { selected: true });
    expect(Globals.position.compute).toHaveBeenCalledWith(expect.objectContaining({ feature }));
    expect(sources["map-interactivity-polygon"].setData.mock.calls).toEqual([
      [{ type: "FeatureCollection", features: [] }],
    ]);

    interactivity.clear();
    expect(map.removeFeatureState).toHaveBeenCalledExactlyOnceWith(target, "selected");
  });

  it("ignores generated selection layers when finding the clicked feature", async () => {
    const overlay = {
      ...feature,
      id: 42,
      layer: { ...feature.layer, id: "map-interactivity-default-selection-test-line$$$TEST$TMS", metadata: { state: "selected" } },
    };
    map.queryRenderedFeatures.mockReturnValue([overlay, feature]);

    await interactivity.handleInfoOnMap(event);

    expect(gfiRules.parseGFI).toHaveBeenCalledWith(undefined, { features: [feature] }, 14);
    expect(map.setFeatureState).toHaveBeenCalledTimes(1);
  });

  it("ignores a custom dedicated selection layer when finding the clicked feature", async () => {
    const overlay = {
      ...feature,
      layer: {
        ...feature.layer,
        id: "custom-selection$$$TEST$TMS",
        metadata: { state: "selected" },
        paint: { "line-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 1, 0] },
      },
    };
    map.queryRenderedFeatures.mockReturnValue([overlay, feature]);

    await interactivity.handleInfoOnMap(event);

    expect(gfiRules.parseGFI).toHaveBeenCalledWith(undefined, { features: [feature] }, 14);
    expect(map.setFeatureState).toHaveBeenCalledExactlyOnceWith(
      { source: "test-source", sourceLayer: "test-source-layer", id: 0 }, { selected: true }
    );
  });

  it("deduplicates an object drawn by several normal layers", async () => {
    const duplicate = { ...feature, layer: { ...feature.layer, id: "other$$$TEST$TMS", metadata: { state: "hover" } } };
    map.queryRenderedFeatures.mockReturnValue([duplicate, feature]);

    await interactivity.handleInfoOnMap(event);

    expect(gfiRules.parseGFI).toHaveBeenCalledWith(undefined, { features: [duplicate] }, 14);
    expect(map.setFeatureState).toHaveBeenCalledTimes(1);
  });

  it("replaces the previous selected id", async () => {
    await interactivity.handleInfoOnMap(event);
    const second = { ...feature, id: 42 };
    map.queryRenderedFeatures.mockReturnValue([second]);

    await interactivity.handleInfoOnMap(event);

    expect(map.removeFeatureState).toHaveBeenCalledWith(
      { source: "test-source", sourceLayer: "test-source-layer", id: 0 }, "selected"
    );
    expect(map.setFeatureState).toHaveBeenLastCalledWith(
      { source: "test-source", sourceLayer: "test-source-layer", id: 42 }, { selected: true }
    );
  });

  it("clears the previous selection on an empty click", async () => {
    await interactivity.handleInfoOnMap(event);
    map.queryRenderedFeatures.mockReturnValue([]);

    await interactivity.handleInfoOnMap(event);

    expect(map.removeFeatureState).toHaveBeenCalledTimes(1);
    expect(map.setFeatureState).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, null])("keeps the generic highlight for an object with id %s", async (id) => {
    feature.id = id;
    feature.geometry = { type: "Point", coordinates: [6, 45] };

    await interactivity.handleInfoOnMap(event);

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(sources["map-interactivity-point"].setData).toHaveBeenLastCalledWith(feature.geometry);
  });

  it.each(["LineString", "MultiLineString"])("buffers a generic %s without failing and opens its information", async (type) => {
    delete feature.id;
    if (type === "MultiLineString") {
      feature.geometry = { type, coordinates: [feature.geometry.coordinates] };
    }

    await interactivity.handleInfoOnMap(event);

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(sources["map-interactivity-polygon"].setData).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "Feature",
        geometry: expect.objectContaining({ type: "Polygon" }),
      })
    );
    expect(Globals.position.compute).toHaveBeenCalledWith(expect.objectContaining({ feature }));
  });

  it("clears state when the selected layer is removed, but not on unrelated style changes", async () => {
    await interactivity.handleInfoOnMap(event);
    const styledata = map.on.mock.calls.find(([type]) => type === "styledata")[1];
    styledata();
    expect(map.removeFeatureState).not.toHaveBeenCalled();

    map.getLayer.mockReturnValue(undefined);
    styledata();
    expect(map.removeFeatureState).toHaveBeenCalledTimes(1);

    interactivity.clear();
    expect(map.removeFeatureState).toHaveBeenCalledTimes(1);
  });

  it("does not try to remove state from a source that no longer exists", async () => {
    await interactivity.handleInfoOnMap(event);
    delete sources["test-source"];

    interactivity.clear();

    expect(map.removeFeatureState).not.toHaveBeenCalled();
    expect(interactivity.selectedFeature).toBeNull();
  });
});
