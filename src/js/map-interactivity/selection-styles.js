/**
 * Copyright (c) Institut national de l'information géographique et forestière
 *
 * This program and the accompanying materials are made available under the terms of the GPL License, Version 3.0.
 */

import interactivityStyles, { selectionCircleRadius } from "./map-interactivity-styles";

export const defaultSelectionPrefix = "map-interactivity-default-selection-";

export function withDefaultSelectionStyles(layers) {
  const targets = new Map();
  for (const layer of layers) {
    if (!layer.source || !["fill", "fill-extrusion", "line", "circle", "symbol"].includes(layer.type)) {
      continue;
    }
    const key = JSON.stringify([layer.source, layer["source-layer"]]);
    if (!targets.has(key)) {
      targets.set(key, []);
    }
    targets.get(key).push(layer);
  }

  const defaults = [];
  const pointDefaults = new Map();
  for (const target of targets.values()) {
    const firstPoint = target.find((layer) => ["circle", "symbol"].includes(layer.type) && layer.metadata?.state !== "selected");
    const hasCustomPoint = target.some((layer) => ["circle", "symbol"].includes(layer.type) && layer.metadata?.state === "selected");
    if (firstPoint && !hasCustomPoint) {
      pointDefaults.set(firstPoint, {
        ...interactivityStyles.point,
        id: `${defaultSelectionPrefix}${firstPoint.id}-point`,
        metadata: { state: "selected", selectionGeometry: "Point" },
        source: firstPoint.source,
        ...(firstPoint["source-layer"] ? { "source-layer": firstPoint["source-layer"] } : {}),
        minzoom: firstPoint.minzoom ?? 0,
        maxzoom: firstPoint.maxzoom ?? 24,
        layout: { visibility: firstPoint.layout?.visibility ?? "visible" },
        filter: firstPoint.filter ?? ["==", ["geometry-type"], "Point"],
        paint: {
          ...interactivityStyles.point.paint,
          "circle-radius": selectionCircleRadius(["coalesce", ["feature-state", "selectionProgress"], 0]),
          "circle-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 0.6, 0],
        },
      });
    }
    if (target.some((layer) => layer.metadata?.state === "selected" && ["line", "fill", "fill-extrusion"].includes(layer.type))) {
      continue;
    }
    const first = target[0];
    for (const [name, geometry, template] of [
      ["line", "LineString", interactivityStyles.line],
      ["polygon", "Polygon", interactivityStyles.polygon],
      ["polygon-outline", "Polygon", interactivityStyles["polygon-outline"]],
    ]) {
      defaults.push({
        ...template,
        id: `${defaultSelectionPrefix}${first.id}-${name}`,
        metadata: { state: "selected" },
        source: first.source,
        ...(first["source-layer"] ? { "source-layer": first["source-layer"] } : {}),
        minzoom: Math.min(...target.map((layer) => layer.minzoom ?? 0)),
        maxzoom: Math.max(...target.map((layer) => layer.maxzoom ?? 24)),
        layout: {
          ...template.layout,
          visibility: target.every((layer) => layer.layout?.visibility === "none") ? "none" : "visible",
        },
        filter: ["==", ["geometry-type"], geometry],
        paint: {
          ...template.paint,
          [`${template.type}-opacity`]: [
            "case", ["boolean", ["feature-state", "selected"], false],
            template.paint[`${template.type}-opacity`], 0,
          ],
        },
      });
    }
  }
  return [...layers.flatMap((layer) => pointDefaults.has(layer) ? [pointDefaults.get(layer), layer] : [layer]), ...defaults];
}
