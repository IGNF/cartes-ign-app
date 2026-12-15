/**
 * Copyright (c) Institut national de l'information géographique et forestière
 *
 * This program and the accompanying materials are made available under the terms of the GPL License, Version 3.0.
 */

export function filterClusteredLayer(map, layers, polygon, previousFilters) {
  layers.forEach(({ id }) => {
    const filter = map.getFilter(id);
    previousFilters[id] = filter;
    map.setFilter(id, filter ? ["all", filter, ["within", polygon]] : ["within", polygon]);
  });
}

export function restoreClusteredLayers(map, previousFilters) {
  Object.entries(previousFilters).forEach(([id, filter]) => {
    if (map.getLayer(id)) {
      map.setFilter(id, filter);
    }
  });
}
