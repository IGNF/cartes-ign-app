/**
 * Copyright (c) Institut national de l'information géographique et forestière
 *
 * This program and the accompanying materials are made available under the terms of the GPL License, Version 3.0.
 */

export const positionPoiLayers = (map, baseLayerIds, poiGroupId, moveGroup) => {
  const layers = map.getStyle().layers;
  const highestBaseLayerIndex = layers.reduce((highestIndex, layer, index) => {
    return baseLayerIds.has(layer.metadata?.group) ? index : highestIndex;
  }, -1);
  const poiIndex = layers.findIndex((layer) => layer.metadata?.group === poiGroupId);

  if (highestBaseLayerIndex !== -1 && poiIndex !== -1 && poiIndex !== highestBaseLayerIndex + 1) {
    moveGroup(poiGroupId, layers[highestBaseLayerIndex + 1]?.id);
  }
};
