import { afterEach, describe, expect, it, vi } from "vitest";
import { loadImagesFromFolder } from "../../src/js/utils/image-loader";

describe("Map image loading", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads SVG images alongside PNGs and applies image options", async () => {
    const images = [];
    class MockImage {
      constructor() {
        images.push(this);
      }

      set src(url) {
        this.url = url;
        this.onload();
      }
    }
    vi.stubGlobal("Image", MockImage);
    const assets = {
      "./symbol.svg": "/assets/symbol.svg",
      "./symbol.json": { pixelRatio: 2 },
      "./marker.png": "/assets/marker.png",
    };
    const context = (key) => assets[key];
    context.keys = () => Object.keys(assets);
    const png = {};
    const map = { loadImage: vi.fn().mockResolvedValue({ data: png }), addImage: vi.fn() };

    await loadImagesFromFolder(map, context);

    expect(images[0].url).toBe("/assets/symbol.svg");
    expect(map.addImage).toHaveBeenCalledWith("symbol", images[0], { pixelRatio: 2 });
    expect(map.loadImage).toHaveBeenCalledExactlyOnceWith("/assets/marker.png");
    expect(map.addImage).toHaveBeenCalledWith("marker", png, {});
  });

  it("reports SVG loading failures", async () => {
    class FailingImage {
      set src(url) {
        this.onerror();
      }
    }
    vi.stubGlobal("Image", FailingImage);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const context = () => "/assets/broken.svg";
    context.keys = () => ["./broken.svg"];
    const map = { addImage: vi.fn() };

    await loadImagesFromFolder(map, context);

    expect(map.addImage).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("Failed to load image \"broken\":", expect.any(Error));
  });
});
