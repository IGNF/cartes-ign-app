import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPropertyExpression, latest } from "@maplibre/maplibre-gl-style-spec";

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
    $mapCenter: { classList: { add: vi.fn(), remove: vi.fn() } },
  },
}));
vi.mock("../../src/js/layer-manager/layer-config", () => ({
  default: {
    getTempLayers: vi.fn().mockReturnValue([]),
    isClusteredLayer: vi.fn((id) => ["first$TMS", "second$PMTILES", "event"].includes(id)),
  },
}));
vi.mock("../../src/js/map-interactivity/feature-property-filter", () => ({
  default: vi.fn().mockReturnValue({ before: "", after: "" }),
}));
vi.mock("../../src/js/map-interactivity/gfi-rules", () => ({
  default: { parseGFI: vi.fn().mockReturnValue({ title: "Test", html: "", html2: "" }) },
}));
vi.mock("../../src/js/map-interactivity/legend-plan-ign", () => ({
  default: { legend: vi.fn().mockReturnValue("POI") },
}));
vi.mock("../../src/js/utils/gis-utils", () => ({
  default: { latlngToTilePixel: vi.fn(() => [{ x: 0, y: 0 }, { x: 0, y: 0 }]) },
}));

import DOM from "../../src/js/dom";
import Globals from "../../src/js/globals";
import gfiRules from "../../src/js/map-interactivity/gfi-rules";
import MapInteractivity from "../../src/js/map-interactivity/map-interactivity";
import { selectionCircleRadius } from "../../src/js/map-interactivity/map-interactivity-styles";
import { withDefaultSelectionStyles } from "../../src/js/map-interactivity/selection-styles";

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

describe("MapInteractivity selection", () => {
  let map;
  let interactivity;
  let sources;
  let feature;
  const event = { point: { x: 100, y: 100 }, lngLat: { lng: 6, lat: 45 } };

  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", vi.fn().mockReturnValue(1));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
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
      "map-interactivity-polygon": { setData: vi.fn() },
    };
    map = {
      addSource: vi.fn((id) => { sources[id] = { setData: vi.fn() }; }),
      addLayer: vi.fn(),
      removeLayer: vi.fn(),
      once: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
      getSource: vi.fn((id) => sources[id]),
      getLayer: vi.fn(() => feature.layer),
      getStyle: vi.fn(() => ({ layers: [feature.layer] })),
      getZoom: vi.fn().mockReturnValue(14),
      queryRenderedFeatures: vi.fn(() => [feature]),
      setFeatureState: vi.fn(),
      removeFeatureState: vi.fn(),
    };
    interactivity = new MapInteractivity(map, {});
  });

  afterEach(() => {
    Globals.interactivityIndicator.shown = false;
    delete Globals.manager;
    vi.unstubAllGlobals();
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

  it.each([
    ["Point", undefined], ["Point", null], ["MultiPoint", undefined],
  ])("uses only the shared blue halo for a %s without an icon and id %s", async (type, id) => {
    feature.id = id;
    feature.geometry = { type, coordinates: type === "Point" ? [6, 45] : [[6, 45], [6.1, 45.1]] };

    await interactivity.handleInfoOnMap(event);

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(sources["map-interactivity-point"].setData).toHaveBeenLastCalledWith(expect.objectContaining({
      type: "Feature", geometry: feature.geometry,
    }));
    expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({
      id: "map-interactivity-point-halo", type: "circle",
      paint: expect.objectContaining({ "circle-color": "#307CCD" }),
    }), undefined);
    expect(map.addLayer.mock.calls.some(([layer]) => layer.id === "map-interactivity-point-icon")).toBe(false);
  });

  it("uses feature-state for an identified point without copying its geometry", async () => {
    feature.geometry = { type: "Point", coordinates: [6, 45] };

    await interactivity.handleInfoOnMap(event);

    expect(map.setFeatureState).toHaveBeenCalledWith(
      { source: "test-source", sourceLayer: "test-source-layer", id: 0 }, { selected: true, selectionProgress: 0 },
    );
    expect(sources["map-interactivity-point"]).toBeUndefined();
    expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({
      id: "map-interactivity-point-native-halo", source: "test-source", "source-layer": "test-source-layer",
    }), feature.layer.id);
  });

  describe("Point selection", () => {
    let map;
    let interactivity;
    let feature;
    let layers;
    let pointSource;
    const event = { point: { x: 100, y: 100 }, lngLat: { lng: 6, lat: 45 } };
    const overlayId = "map-interactivity-point-icon";
    const haloId = "map-interactivity-point-halo";
    const nativeHaloId = "map-interactivity-point-native-halo";

    beforeEach(() => {
      const layer = {
        id: "icons$$$TEST$TMS",
        type: "symbol",
        source: "clustered-source",
        "source-layer": "pois",
        metadata: { group: "TEST$TMS" },
        minzoom: 8,
        maxzoom: 19,
        filter: ["==", ["get", "cluster"], false],
        layout: { "icon-image": ["get", "icon"], "icon-size": 0.5, "icon-anchor": "bottom" },
        paint: { "icon-opacity": 0.75 },
      };
      feature = {
        type: "Feature",
        source: layer.source,
        sourceLayer: "pois",
        layer,
        geometry: { type: "Point", coordinates: [6, 45] },
        properties: { cluster: false, icon: "test-pin", uri: "event-1" },
      };
      layers = { [layer.id]: structuredClone(layer) };
      pointSource = { setData: vi.fn() };
      const sources = { "clustered-source": {} };
      map = {
        addSource: vi.fn((id) => {
          sources[id] = id === "map-interactivity-point" ? pointSource : { setData: vi.fn() };
        }),
        addLayer: vi.fn((layer) => { layers[layer.id] = layer; }),
        removeLayer: vi.fn((id) => { delete layers[id]; }),
        moveLayer: vi.fn(),
        getLayer: vi.fn((id) => layers[id]),
        getStyle: vi.fn(() => ({ layers: Object.values(layers) })),
        getLayoutProperty: vi.fn((id, property) => layers[id]?.layout?.[property]),
        setLayoutProperty: vi.fn((id, property, value) => {
          layers[id].layout = { ...layers[id].layout, [property]: value };
        }),
        setPaintProperty: vi.fn((id, property, value) => {
          layers[id].paint = { ...layers[id].paint, [property]: value };
        }),
        setFilter: vi.fn((id, filter) => { layers[id].filter = filter; }),
        setLayerZoomRange: vi.fn((id, minzoom, maxzoom) => {
          layers[id].minzoom = minzoom;
          layers[id].maxzoom = maxzoom;
        }),
        getSource: vi.fn((id) => sources[id]),
        isSourceLoaded: vi.fn(() => true),
        once: vi.fn(),
        on: vi.fn(),
        off: vi.fn(),
        getZoom: vi.fn(() => 14),
        queryRenderedFeatures: vi.fn(() => [feature]),
        setFeatureState: vi.fn(),
        removeFeatureState: vi.fn(),
      };
      interactivity = new MapInteractivity(map, {});
    });

    it.each([
      ["TEST$TMS", undefined],
      ["first$TMS", undefined],
      ["second$PMTILES", undefined],
    ])("keeps a point from %s with id %s visible with its halo underneath", async (group, id) => {
      feature.id = id;
      const layer = layers[feature.layer.id];
      delete layers[feature.layer.id];
      feature.layer.id = `icons$$$${group}`;
      feature.layer.metadata.group = group;
      layers[feature.layer.id] = { ...layer, id: feature.layer.id, metadata: { group } };
      expect(map.addSource).not.toHaveBeenCalledWith("map-interactivity-point", expect.anything());
      await interactivity.handleInfoOnMap(event);

      expect(pointSource.setData).toHaveBeenLastCalledWith(expect.objectContaining({
        type: "Feature", geometry: feature.geometry, properties: feature.properties,
      }));
      expect(layers[overlayId]).toMatchObject({
        source: "map-interactivity-point",
        layout: { "icon-image": ["get", "icon"], "icon-size": 0.5, "icon-anchor": "bottom" },
        paint: { "icon-opacity": 0.75 },
      });
      expect(layers[overlayId]["source-layer"]).toBeUndefined();
      expect(layers[overlayId].minzoom).toBeUndefined();
      expect(layers[overlayId].maxzoom).toBeUndefined();
      expect(Object.keys(layers).indexOf(haloId)).toBeLessThan(Object.keys(layers).indexOf(overlayId));
      expect(map.setFeatureState).not.toHaveBeenCalled();

      // At low zoom only the cluster remains in the original source.
      map.queryRenderedFeatures.mockReturnValue([]);
      map.getZoom.mockReturnValue(5);
      map.on.mock.calls.find(([type]) => type === "styledata")[1]();
      expect(layers[overlayId]).toBeDefined();
      expect(interactivity.selectedPoint).not.toBeNull();

      interactivity.clear();
      expect(layers[overlayId]).toBeUndefined();
      expect(layers[haloId]).toBeUndefined();
      expect(pointSource.setData).toHaveBeenLastCalledWith({ type: "FeatureCollection", features: [] });
    });

    it("keeps a copied halo while the selected point is absent and restores the native halo", async () => {
      feature.id = 42;
      const target = { source: "clustered-source", sourceLayer: "pois", id: 42 };
      await interactivity.handleInfoOnMap(event);

      expect(map.setFeatureState).toHaveBeenCalledWith(target, { selected: true, selectionProgress: 0 });
      expect(layers[nativeHaloId]).toMatchObject({
        source: "clustered-source",
        "source-layer": "pois",
        filter: ["==", ["get", "cluster"], false],
        minzoom: 8,
        maxzoom: 19,
      });
      expect(layers[overlayId]).toBeUndefined();
      expect(map.addSource).not.toHaveBeenCalledWith("map-interactivity-point", expect.anything());
      expect(layers[haloId]).toBeUndefined();
      expect(layers[overlayId]).toBeUndefined();
      const render = map.on.mock.calls.find(([type]) => type === "render")[1];
      expect(interactivity.selectedPoint.target).toEqual(target);
      expect(map.setFeatureState).toHaveBeenCalledTimes(1);

      const latestGeometry = { type: "Point", coordinates: [6.001, 45.001] };
      map.queryRenderedFeatures.mockReturnValue([{ ...feature, geometry: latestGeometry }]);
      render();
      expect(map.queryRenderedFeatures).toHaveBeenLastCalledWith({ layers: [nativeHaloId] });
      expect(layers[haloId]).toBeUndefined();

      requestAnimationFrame.mock.calls.at(-1)[0](1000);
      requestAnimationFrame.mock.calls.at(-1)[0](1090);
      map.queryRenderedFeatures.mockReturnValue([]);
      render();
      expect(pointSource.setData).toHaveBeenLastCalledWith(expect.objectContaining({ geometry: latestGeometry }));
      expect(layers[haloId]).toMatchObject({ source: "map-interactivity-point", type: "circle" });
      expect(layers[overlayId]).toBeUndefined();
      expect(layers[haloId].paint["circle-radius"]).toEqual(selectionCircleRadius(0.5));
      expect(layers[haloId].paint).toMatchObject({
        "circle-opacity": 0,
        "circle-opacity-transition": { duration: 500, delay: 0 },
      });
      render();
      expect(map.addLayer.mock.calls.filter(([layer]) => layer.id === haloId)).toHaveLength(1);
      expect(map.setPaintProperty).toHaveBeenCalledWith(haloId, "circle-opacity", 0.6);

      map.queryRenderedFeatures.mockReturnValue([feature]);
      render();
      expect(layers[haloId]).toBeUndefined();
      expect(interactivity.selectedPoint.target).toEqual(target);

      map.queryRenderedFeatures.mockReturnValue([]);
      render();
      interactivity.clear();
      expect(layers[haloId]).toBeUndefined();
      expect(layers[nativeHaloId]).toBeUndefined();
      expect(map.off).toHaveBeenCalledWith("render", render);
      expect(map.removeFeatureState).toHaveBeenCalledWith(target, "selected");
      expect(map.removeFeatureState).toHaveBeenCalledWith(target, "selectionProgress");
    });

    it("waits for the copied source before starting its fade and removes it when the point returns", async () => {
      feature.id = 42;
      await interactivity.handleInfoOnMap(event);
      const render = map.on.mock.calls.find(([type]) => type === "render")[1];

      map.queryRenderedFeatures.mockReturnValue([]);
      map.isSourceLoaded.mockReturnValue(false);
      render();
      render();
      expect(layers[haloId].paint["circle-opacity"]).toBe(0);
      expect(map.setPaintProperty).not.toHaveBeenCalledWith(haloId, "circle-opacity", 0.6);
      map.isSourceLoaded.mockReturnValue(true);
      render();
      expect(layers[haloId].paint["circle-opacity"]).toBe(0.6);
      map.queryRenderedFeatures.mockReturnValue([feature]);
      render();
      expect(layers[haloId]).toBeUndefined();
      interactivity.clear();
      expect(layers[haloId]).toBeUndefined();
    });

    it("keeps the copied halo below cluster and point layers when their order changes", async () => {
      feature.id = 42;
      const cluster = { id: "cluster", type: "circle", source: feature.source, "source-layer": "pois" };
      const otherPoint = { id: "other-point", type: "symbol", source: feature.source, "source-layer": "pois" };
      layers[cluster.id] = cluster;
      layers[otherPoint.id] = otherPoint;
      let order = [cluster.id, otherPoint.id, feature.layer.id];
      map.getStyle.mockImplementation(() => ({ layers: order.map((id) => layers[id]) }));
      map.addLayer.mockImplementation((layer, beforeId) => {
        layers[layer.id] = layer;
        const index = order.indexOf(beforeId);
        order.splice(index < 0 ? order.length : index, 0, layer.id);
      });
      map.moveLayer.mockImplementation((id, beforeId) => {
        order = order.filter((item) => item !== id);
        order.splice(order.indexOf(beforeId), 0, id);
      });
      map.removeLayer.mockImplementation((id) => {
        delete layers[id];
        order = order.filter((item) => item !== id);
      });

      await interactivity.handleInfoOnMap(event);
      map.queryRenderedFeatures.mockReturnValue([]);
      map.on.mock.calls.find(([type]) => type === "render")[1]();
      expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({ id: haloId }), cluster.id);
      expect(order.indexOf(haloId)).toBeLessThan(order.indexOf(cluster.id));
      expect(order.indexOf(haloId)).toBeLessThan(order.indexOf(otherPoint.id));

      order = [otherPoint.id, ...order.filter((id) => id !== otherPoint.id)];
      const styledata = map.on.mock.calls.find(([type]) => type === "styledata")[1];
      styledata();
      expect(order.indexOf(haloId)).toBeLessThan(order.indexOf(otherPoint.id));
      expect(order.indexOf(haloId)).toBeLessThan(order.indexOf(cluster.id));
      const moveCount = map.moveLayer.mock.calls.length;
      styledata();
      expect(map.moveLayer).toHaveBeenCalledTimes(moveCount);
      interactivity.clear();
    });

    it("removes a pending copied halo without starting its fade when selection closes", async () => {
      feature.id = 42;
      await interactivity.handleInfoOnMap(event);
      map.queryRenderedFeatures.mockReturnValue([]);
      map.on.mock.calls.find(([type]) => type === "render")[1]();
      interactivity.clear();

      expect(layers[haloId]).toBeUndefined();
      expect(map.setPaintProperty).not.toHaveBeenCalledWith(haloId, "circle-opacity", 0.6);
    });

    it("uses the generated point style, synchronizes its filter and animates feature-state", async () => {
      feature.id = 42;
      const target = { source: "clustered-source", sourceLayer: "pois", id: 42 };
      const sourceLayer = layers[feature.layer.id];
      const generated = withDefaultSelectionStyles([sourceLayer]).find((item) => item.metadata?.selectionGeometry === "Point");
      generated.id += "$$$TEST$TMS";
      generated.metadata.group = "TEST$TMS";
      layers[generated.id] = generated;
      generated.filter = ["==", ["get", "cluster"], true];
      generated.minzoom = 0;
      generated.maxzoom = 24;
      generated.layout.visibility = "none";

      await interactivity.handleInfoOnMap(event);

      expect(layers[nativeHaloId]).toBeUndefined();
      expect(layers[overlayId]).toBeUndefined();
      expect(map.setFilter).toHaveBeenCalledWith(generated.id, sourceLayer.filter);
      expect(map.setLayerZoomRange).toHaveBeenCalledWith(generated.id, 8, 19);
      expect(map.setLayoutProperty).toHaveBeenCalledWith(generated.id, "visibility", "visible");
      expect(map.moveLayer).toHaveBeenCalledWith(generated.id, feature.layer.id);
      expect(map.setFeatureState).toHaveBeenCalledWith(target, { selected: true, selectionProgress: 0 });

      const render = map.on.mock.calls.find(([type]) => type === "render")[1];
      map.queryRenderedFeatures.mockReturnValue([{ ...feature, id: 99 }]);
      render();
      expect(map.queryRenderedFeatures).toHaveBeenLastCalledWith({ layers: [generated.id] });
      expect(layers[haloId]).toBeDefined();
      expect(layers[overlayId]).toBeUndefined();

      requestAnimationFrame.mock.calls.at(-1)[0](1000);
      requestAnimationFrame.mock.calls.at(-1)[0](1090);
      expect(map.setFeatureState).toHaveBeenLastCalledWith(target, { selectionProgress: 0.5 });
      expect(layers[haloId].paint["circle-radius"]).toEqual(selectionCircleRadius(0.5));

      sourceLayer.filter = ["==", ["get", "kind"], "event"];
      sourceLayer.minzoom = 10;
      map.on.mock.calls.find(([type]) => type === "styledata")[1]();
      expect(map.setFilter).toHaveBeenLastCalledWith(generated.id, sourceLayer.filter);
      expect(map.setLayerZoomRange).toHaveBeenLastCalledWith(generated.id, 10, 19);

      interactivity.clear();
      expect(layers[generated.id]).toBeDefined();
      expect(map.removeFeatureState).toHaveBeenCalledWith(target, "selected");
      expect(map.removeFeatureState).toHaveBeenCalledWith(target, "selectionProgress");
    });

    it("uses an explicitly declared point selection without generating or changing its style", async () => {
      feature.id = 42;
      const custom = {
        id: "custom-selected$$$TEST$TMS", type: "circle", source: feature.source, "source-layer": "pois",
        metadata: { group: "TEST$TMS", state: "selected" },
        paint: { "circle-color": "red" },
      };
      layers[custom.id] = custom;

      await interactivity.handleInfoOnMap(event);

      expect(map.setFeatureState).toHaveBeenCalledWith(
        { source: feature.source, sourceLayer: "pois", id: 42 }, { selected: true, selectionProgress: 0 },
      );
      expect(layers[nativeHaloId]).toBeUndefined();
      expect(layers[overlayId]).toBeUndefined();
      expect(layers[custom.id]).toEqual(custom);
      map.queryRenderedFeatures.mockReturnValue([]);
      map.on.mock.calls.find(([type]) => type === "render")[1]();
      expect(map.queryRenderedFeatures).toHaveBeenLastCalledWith({ layers: [custom.id] });
      expect(layers[haloId]).toBeDefined();
      expect(layers[custom.id]).toEqual(custom);
      interactivity.clear();
      expect(layers[custom.id]).toBeDefined();
      expect(layers[haloId]).toBeUndefined();
    });

    it("cancels the native animation and removes selection when closed", async () => {
      feature.id = 42;
      await interactivity.handleInfoOnMap(event);
      const frame = requestAnimationFrame.mock.calls.at(-1)[0];

      interactivity.clear();
      frame(1000);

      expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
      expect(map.setPaintProperty).not.toHaveBeenCalled();
      expect(layers[haloId]).toBeUndefined();
      expect(layers[overlayId]).toBeUndefined();
      expect(layers[nativeHaloId]).toBeUndefined();
      expect(map.removeFeatureState).toHaveBeenCalledTimes(2);
    });

    it("keeps the native halo in sync with the source layer and clears state when removed", async () => {
      feature.id = "event-1";
      await interactivity.handleInfoOnMap(event);
      const styledata = map.on.mock.calls.find(([type]) => type === "styledata")[1];
      const render = map.on.mock.calls.find(([type]) => type === "render")[1];
      map.queryRenderedFeatures.mockReturnValue([]);
      render();
      expect(layers[haloId]).toBeDefined();

      layers[feature.layer.id].layout.visibility = "none";
      layers[feature.layer.id].filter = ["==", "kind", "event"];
      layers[feature.layer.id].minzoom = 10;
      styledata();
      render();
      expect(layers[haloId]).toBeUndefined();
      expect(layers[nativeHaloId].layout.visibility).toBe("none");
      expect(layers[nativeHaloId].filter).toEqual(["==", "kind", "event"]);
      expect(map.setLayerZoomRange).toHaveBeenCalledWith(nativeHaloId, 10, 19);

      layers[feature.layer.id].layout.visibility = "visible";
      delete layers[feature.layer.id].filter;
      styledata();
      render();
      expect(layers[haloId]).toBeDefined();
      expect(layers[nativeHaloId].layout.visibility).toBe("visible");
      expect(layers[nativeHaloId].filter).toEqual(["==", ["geometry-type"], "Point"]);

      delete layers[feature.layer.id];
      styledata();
      expect(layers[haloId]).toBeUndefined();
      expect(layers[overlayId]).toBeUndefined();
      expect(layers[nativeHaloId]).toBeUndefined();
      expect(map.off).toHaveBeenCalledWith("render", render);
      expect(map.removeFeatureState).toHaveBeenCalledWith(
        { source: "clustered-source", sourceLayer: "pois", id: "event-1" }, "selected",
      );
    });

    it("removes the halo and copied icon together without waiting for the GeoJSON update", async () => {
      await interactivity.handleInfoOnMap(event);
      expect(layers[haloId]).toBeDefined();
      expect(layers[overlayId]).toBeDefined();
      pointSource.setData.mockReturnValue(new Promise(() => {}));

      interactivity.clear();

      expect(layers[haloId]).toBeUndefined();
      expect(layers[overlayId]).toBeUndefined();
      expect(map.removeLayer).toHaveBeenCalledWith(haloId);
      expect(map.removeLayer).toHaveBeenCalledWith(overlayId);
      expect(interactivity.selectedPoint).toBeNull();
    });

    it("animates the blue halo to the OSM radii in 180 ms without updating the icon data", async () => {
      await interactivity.handleInfoOnMap(event);
      const radiusAt = (zoom) => {
        const expression = createPropertyExpression(
          layers[haloId].paint["circle-radius"], "paint", latest.paint_circle["circle-radius"]
        );
        expect(expression.result).toBe("success");
        return expression.value.evaluate({ zoom });
      };
      expect([radiusAt(17), radiusAt(18)]).toEqual([8.5, 10.5]);
      expect(layers[haloId].paint).toMatchObject({
        "circle-color": "#307CCD",
        "circle-opacity": 0.6,
        "circle-radius-transition": { duration: 0 },
      });

      requestAnimationFrame.mock.calls.at(-1)[0](1000);
      requestAnimationFrame.mock.calls.at(-1)[0](1090);
      expect([radiusAt(17), radiusAt(18)]).toEqual([11.75, 14.75]);
      requestAnimationFrame.mock.calls.at(-1)[0](1180);
      expect([radiusAt(17), radiusAt(18)]).toEqual([15, 19]);
      expect(requestAnimationFrame).toHaveBeenCalledTimes(3);
      expect(pointSource.setData).toHaveBeenCalledTimes(1);
    });

    it("cancels the animation on deselection, including an already queued frame", async () => {
      await interactivity.handleInfoOnMap(event);
      const frame = requestAnimationFrame.mock.calls.at(-1)[0];

      interactivity.clear();
      frame(1000);

      expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
      expect(map.setPaintProperty).not.toHaveBeenCalled();
      expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
      expect(layers[haloId]).toBeUndefined();
      expect(layers[overlayId]).toBeUndefined();
    });

    it("preserves the animated OSM selection and stops it when its panel closes", async () => {
      feature.source = "poi_osm";
      feature.layer.source = "poi_osm";
      await interactivity.handleInfoOnMap(event);
      const source = map.getSource("map-interactivity-selected-poi");
      requestAnimationFrame.mock.calls.at(-1)[0](1000);
      requestAnimationFrame.mock.calls.at(-1)[0](1090);
      expect(source.setData).toHaveBeenLastCalledWith(expect.objectContaining({
        features: [expect.objectContaining({
          properties: expect.objectContaining({ opacity: 0.6, radiusRatio: 0.5 }),
        })],
      }));
      const pendingFrame = requestAnimationFrame.mock.calls.at(-1)[0];

      Globals.position.compute.mock.calls.at(-1)[0].hideCallback();
      const updateCount = source.setData.mock.calls.length;
      pendingFrame(1180);

      expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
      expect(source.setData).toHaveBeenCalledTimes(updateCount);
      expect(source.setData).toHaveBeenLastCalledWith({ type: "FeatureCollection", features: [] });
    });

    it("uses only the blue halo when a symbol has no icon", async () => {
      delete layers[feature.layer.id].layout["icon-image"];
      layers[feature.layer.id].layout["text-field"] = ["get", "title"];

      await interactivity.handleInfoOnMap(event);

      expect(layers[haloId]).toBeDefined();
      expect(layers[overlayId]).toBeUndefined();
    });

    it("copies icons embedded in a formatted text field", async () => {
      const layout = layers[feature.layer.id].layout;
      delete layout["icon-image"];
      layout["text-field"] = ["format", ["image", "test-pin"], {}, " event", {}];

      await interactivity.handleInfoOnMap(event);

      expect(layers[overlayId].layout["text-field"]).toEqual(layout["text-field"]);
      expect(layers[haloId]).toBeDefined();
    });

    it("uses the same point selection for a GetFeatureInfo response without an icon", async () => {
      Globals.interactivityIndicator.shown = true;
      Globals.manager = {
        layerSwitcher: {
          getLayersOrder: () => [["CADASTRALPARCELS.PARCELLAIRE_EXPRESS$WMTS", {
            interactive: true, base: false, visibility: true, maxNativeZoom: 20, minNativeZoom: 0,
          }]],
        },
      };
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
        json: async () => ({
          features: [{
            type: "Feature", properties: { title: "Point from GFI" },
            geometry: { type: "Point", coordinates: [0, 0] },
          }],
        }),
      }));
      map.queryRenderedFeatures.mockReturnValue([]);

      await interactivity.handleInfoOnMap(event);
      await vi.waitFor(() => {
        expect(pointSource.setData).toHaveBeenLastCalledWith({
          type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [0, 0] },
        });
      });

      expect(layers[haloId]).toBeDefined();
      expect(layers[overlayId]).toBeUndefined();
      interactivity.clear();
      expect(layers[haloId]).toBeUndefined();
    });

    it("resolves clicks on the persistent icon to the original point", async () => {
      await interactivity.handleInfoOnMap(event);
      map.queryRenderedFeatures.mockReturnValue([{
        ...feature, source: "map-interactivity-point", layer: layers[overlayId],
      }]);

      await interactivity.handleInfoOnMap(event);

      expect(Globals.position.compute).toHaveBeenLastCalledWith(expect.objectContaining({ feature }));
      expect(interactivity.selectedPoint.feature.source).toBe("clustered-source");
      expect(layers[overlayId]).toBeDefined();
    });

    it("hides the halo with the original layer and clears selection when the layer is removed", async () => {
      await interactivity.handleInfoOnMap(event);
      const styledata = map.on.mock.calls.find(([type]) => type === "styledata")[1];
      layers[feature.layer.id].layout.visibility = "none";
      layers[feature.layer.id].layout["icon-image"] = "test-pin__bw";
      layers[feature.layer.id].paint["icon-opacity"] = 0.3;
      styledata();
      expect(map.setLayoutProperty).toHaveBeenCalledWith(haloId, "visibility", "none");
      expect(layers[overlayId].layout.visibility).toBe("none");
      expect(layers[overlayId].layout["icon-image"]).toBe("test-pin__bw");
      expect(layers[overlayId].paint["icon-opacity"]).toBe(0.3);

      delete layers[feature.layer.id];
      styledata();
      expect(layers[overlayId]).toBeUndefined();
      expect(interactivity.selectedPoint).toBeNull();
      expect(pointSource.setData).toHaveBeenLastCalledWith({ type: "FeatureCollection", features: [] });
    });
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
