import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/js/globals", () => ({ default: {} }));
vi.mock("../../src/js/layer-manager/layer-config", () => ({ default: { getLayerProps: vi.fn() } }));
vi.mock("../../src/js/utils/request-utils", () => ({ fetchJson: vi.fn() }));
vi.mock("sortablejs", () => ({ default: { create: vi.fn() } }));

import Sortable from "sortablejs";
import Globals from "../../src/js/globals";
import LayersConfig from "../../src/js/layer-manager/layer-config";
import LayersGroup from "../../src/js/layer-manager/layer-group";
import LayerSwitcher from "../../src/js/layer-manager/layer-switcher";
import { positionPoiLayers } from "../../src/js/poi-layer-order";
import { fetchJson } from "../../src/js/utils/request-utils";

const poiId = "OSM.POI$TMS";
const layer = (id, group) => ({ id, metadata: { group } });

function createMap(layers) {
  const map = {
    getStyle: () => ({ layers: [...layers] }),
    getLayer: (id) => layers.find((item) => item.id === id),
    moveLayer: (id, beforeId) => {
      const oldIndex = layers.findIndex((item) => item.id === id);
      const [movedLayer] = layers.splice(oldIndex, 1);
      const newIndex = beforeId ? layers.findIndex((item) => item.id === beforeId) : layers.length;
      if (newIndex === -1) {
        throw new Error(`Unknown layer ${beforeId}`);
      }
      layers.splice(newIndex, 0, movedLayer);
    },
  };
  Globals.map = map;
  return map;
}

describe("OSM POI layer ordering", () => {
  beforeEach(() => {
    Globals.poi = { id: poiId };
  });

  describe("Vector source identifiers", () => {
    it("preserves promoted identifiers declared in a loaded style", async () => {
      const sources = {};
      Globals.layersDisplayed = [];
      Globals.online = true;
      Globals.map = {
        getStyle: () => ({ layers: [], sources }),
        addSource: vi.fn((id, source) => { sources[id] = source; }),
        setSprite: vi.fn(),
        setGlyphs: vi.fn(),
      };
      LayersConfig.getLayerProps.mockReturnValue({
        type: "vector",
        style: "https://example.test/style.json",
        fallbackStyle: "data/style.json",
      });
      fetchJson.mockResolvedValue({
        sources: {
          events: { type: "vector", tiles: ["https://example.test/{z}/{x}/{y}.pbf"], promoteId: { pois: "uri" } },
          other: { type: "vector", tiles: ["https://example.test/other/{z}/{x}/{y}.pbf"] },
        },
        layers: [],
        sprite: "https://example.test/sprite",
        glyphs: "https://example.test/{fontstack}/{range}.pbf",
      });
      const target = document.createElement("div");
      document.body.appendChild(target);
      try {
        const switcher = new LayerSwitcher({ target });
        await switcher.addLayer({ id: "EVENTS$TMS", opacity: 100, visible: true });

        expect(sources.events.promoteId).toEqual({ pois: "uri" });
        expect(sources.other.promoteId).toBeUndefined();
      } finally {
        target.remove();
      }
    });
  });

  it("places POIs immediately above the highest basemap without reordering other layers", () => {
    const layers = [
      layer("base-1", "base-1"), layer("base-2", "base-2"),
      layer("data-2", "data-2"), layer("data-1", "data-1"),
      layer("poi-1", poiId), layer("poi-2", poiId), layer("directions", "directions"),
    ];
    const map = createMap(layers);

    positionPoiLayers(map, new Set(["base-1", "base-2"]), poiId, LayersGroup.moveGroup);

    expect(layers.map((item) => item.id)).toEqual([
      "base-1", "base-2", "poi-1", "poi-2", "data-2", "data-1", "directions",
    ]);
  });

  it("repositions POIs when a basemap finishes loading after the other layers", () => {
    const layers = [
      layer("poi-1", poiId), layer("poi-2", poiId),
      layer("data-2", "data-2"), layer("data-1", "data-1"), layer("directions", "directions"),
    ];
    const map = createMap(layers);
    const placePoi = () => positionPoiLayers(map, new Set(["base"]), poiId, LayersGroup.moveGroup);

    placePoi();
    layers.splice(2, 0, layer("base", "base"));
    placePoi();

    expect(layers.map((item) => item.id)).toEqual([
      "base", "poi-1", "poi-2", "data-2", "data-1", "directions",
    ]);
  });

  it("keeps the user's order when moving managed layers past multiple POI style layers", () => {
    const layers = [
      layer("base", "base"), layer("poi-1", poiId), layer("poi-2", poiId),
      layer("data-1", "data-1"), layer("data-2", "data-2"),
      layer("data-3", "data-3"), layer("directions", "directions"),
    ];
    const map = createMap(layers);
    const target = document.createElement("div");
    document.body.appendChild(target);
    const switcher = new LayerSwitcher({ target });
    switcher.layers = {
      base: { index: 0, position: 0 },
      "data-1": { index: 1, position: 1 },
      "data-2": { index: 2, position: 2 },
      "data-3": { index: 3, position: 3 },
    };
    switcher.addEventListener("movelayer", () => {
      positionPoiLayers(map, new Set(["base"]), poiId, LayersGroup.moveGroup);
    });
    const onEnd = Sortable.create.mock.lastCall[1].onEnd;

    onEnd({ item: { id: "container_ID_3" }, oldDraggableIndex: 0, newDraggableIndex: 2 });
    expect(layers.map((item) => item.id)).toEqual([
      "base", "poi-1", "poi-2", "data-3", "data-1", "data-2", "directions",
    ]);
    expect(switcher.getLayersOrder().map(([id]) => id)).toEqual(["base", "data-3", "data-1", "data-2"]);

    onEnd({ item: { id: "container_ID_3" }, oldDraggableIndex: 2, newDraggableIndex: 0 });
    expect(layers.map((item) => item.id)).toEqual([
      "base", "poi-1", "poi-2", "data-1", "data-2", "data-3", "directions",
    ]);
    expect(switcher.getLayersOrder().map(([id]) => id)).toEqual(["base", "data-1", "data-2", "data-3"]);
    target.remove();
  });
});
