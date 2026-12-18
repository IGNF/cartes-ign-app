/**
 * Copyright (c) Institut national de l'information géographique et forestière
 *
 * This program and the accompanying materials are made available under the terms of the GPL License, Version 3.0.
 */

import Globals from "../globals";
import { withDefaultSelectionStyles } from "../map-interactivity/selection-styles";

// Pour le passage en couleur après passage en noir et blanc
const originalLayerColors = {};
// Pour les layers transparents par défaut
const originalLayerOpacity = {};

/**
 * Add a layer group to the map.
 *
 * @param {string} id The id of the new group
 * @param {Array<Object>} layers The Mapbox style spec layers of the new group
 * @param {string} [beforeId] The layer id or group id after which the group
 *     will be inserted. If ommitted the group is added to the bottom of the
 *     style.
 */
const addGroup = (id, layers, beforeId) => {
  var beforeLayerId = normalizeBeforeId(beforeId);
  layers = withDefaultSelectionStyles(layers);
  for (var i = 0; i < layers.length; i++) {
    addLayerToGroup(id, layers[i], beforeLayerId, true);
  }
};

/**
 * Add a single layer to an existing layer group.
 *
 * @param {string} groupId The id of group
 * @param {Object} layer The Mapbox style spec layer
 * @param {string} [beforeId] An existing layer id after which the new layer
 *     will be inserted. If ommitted the layer is added to the bottom of
 *     the group.
 */
const addLayerToGroup = (groupId, layer, beforeId, ignoreBeforeIdCheck) => {
  if (beforeId && !ignoreBeforeIdCheck && (!isLayer(beforeId) || getLayerGroup(beforeId) !== groupId)) {
    throw new Error("beforeId must be the id of a layer within the same group");
  } else if (!beforeId && !ignoreBeforeIdCheck) {
    beforeId = getLayerIdFromIndex(getGroupFirstLayerId(groupId) - 1);
  }
  var groupedLayer = Object.assign({}, layer, {
    id: layer.type === "raster" ? layer.id : `${layer.id}$$$${groupId}`,
    metadata: Object.assign({}, layer.metadata || {}, {group: groupId}),
  });
  Globals.map.addLayer(groupedLayer, beforeId);
};

/**
 * Remove a layer group and all of its layers from the map.
 *
 * @param {string} id The id of the group to be removed.
 */
const removeGroup = (id) => {
  var layers = Globals.map.getStyle().layers;
  for (var i = 0; i < layers.length; i++) {
    if (layers[i].metadata && layers[i].metadata.group === id) {
      delete originalLayerOpacity[layers[i].id];
      Globals.map.removeLayer(layers[i].id);
    }
  }
};

/**
 * Remove a layer group and all of its layers from the map.
 *
 * @param {string} id The id of the group to be removed.
 */
const moveGroup = (id, beforeId) => {
  var beforeLayerId = normalizeBeforeId(beforeId);

  var layers = Globals.map.getStyle().layers;
  for (var i = 0; i < layers.length; i++) {
    if (layers[i].metadata && layers[i].metadata.group === id) {
      Globals.map.moveLayer(layers[i].id, beforeLayerId);
    }
  }
};

/**
 * Get the id of the first layer in a group.
 *
 * @param {string} id The id of the group.
 * @returns {string}
 */
const getGroupFirstLayerId = (id) => {
  return getLayerIdFromIndex(getGroupFirstLayerIndex(id));
};

/**
 * Get the id of the last layer in a group.
 *
 * @param {string} id The id of the group.
 * @returns {string}
 */
const getGroupLastLayerId = (id) => {
  return getLayerIdFromIndex(getGroupLastLayerIndex(id));
};

const getGroupLayers = (id) => {
  var data = [];
  var layers = Globals.map.getStyle().layers;
  for (var i = 0; i < layers.length; i++) {
    var layer = layers[i];
    if (layer.metadata && layer.metadata.group === id) {
      data.push(layer);
    }
  }
  return data;
};

/**
 * Modify opacity
 *
 * @param {string} id  The id of the group to be modified
 * @param {*} value
 */
const addOpacity = (id, value) => {
  var layers = Globals.map.getStyle().layers;
  for (var i = 0; i < layers.length; i++) {
    var layer = layers[i];
    if (layer.metadata && layer.metadata.group === id) {
      const properties = layer.type === "symbol" ? ["icon-opacity", "text-opacity"] : [`${layer.type}-opacity`];
      originalLayerOpacity[layer.id] ??= {};
      for (const property of properties) {
        if (!(property in originalLayerOpacity[layer.id])) {
          originalLayerOpacity[layer.id][property] = Globals.map.getPaintProperty(layer.id, property);
        }
        const origOpacity = originalLayerOpacity[layer.id][property] ?? 1;
        if (typeof origOpacity === "number") {
          Globals.map.setPaintProperty(layer.id, property, value * origOpacity);
        } else if (Array.isArray(origOpacity)) {
          Globals.map.setPaintProperty(layer.id, property, ["*", value, origOpacity]);
        } else {
          Globals.map.setPaintProperty(layer.id, property, value);
        }
        if (value === 1) {
          Globals.map.setPaintProperty(layer.id, property, originalLayerOpacity[layer.id][property]);
        }
      }
    }
  }
};

/**
 * Modify visibility
 *
 * @param {string} id  The id of the group to be modified
 * @param {*} value
 */
const addVisibility = (id, value) => {
  var layers = Globals.map.getStyle().layers;
  for (var i = 0; i < layers.length; i++) {
    if (layers[i].metadata && layers[i].metadata.group === id) {
      Globals.map.setLayoutProperty(layers[i].id, "visibility", (value) ? "visible" : "none");
    }
  }
};

/**
 * Modify visibility of a layer
 *
 * @param {*} id
 * @param {*} name
 * @param {*} value
 */
const addVisibilityByID = (id, name, value) => {
  var layers = Globals.map.getStyle().layers;
  for (var i = 0; i < layers.length; i++) {
    if (layers[i].metadata && layers[i].metadata.group === id && layers[i].id === name) {
      Globals.map.setLayoutProperty(layers[i].id, "visibility", (value) ? "visible" : "none");
      break;
    }
  }
};

/**
 * Modify color N/B
 * @param {string} id The id of the group to be modified
 */
const addGray = (id) => {
  // fonction de conversion decimal -> hexa
  function hex (number) {
    if (number > 255) {
      throw new Error("'" + number + "'' is greater than 255(0xff);");
    }
    var str = Number(number).toString(16);
    return ("0" + str).slice(-2);
  }
  // fonction de conversion en NB
  function nb (col) {
    var r = col >> 16;
    var g = (col >> 8) & 0xff;
    var b = col & 0xff;
    // https://en.wikipedia.org/wiki/Grayscale#Converting_color_to_grayscale
    // https://www.johndcook.com/blog/2009/08/24/algorithms-convert-color-grayscale/
    // luminosity : 0.21 R + 0.72 G + 0.07 B
    var bnw = (r * 0.2126 + g * 0.7152 + b * 0.0722) & 0xff;
    var num = (bnw << 16) | (bnw << 8) | bnw;
    return num.toString(16);
  }

  // recherche valeur en rgba pour conversion en hexa
  function rgba2hexa (value) {
    if ( ! value ) { value = this; }
    var regex4rgba = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(0?.?\d+)\s*)?\)/gm;
    return value.replace(regex4rgba, (corespondance, p1, p2, p3) => {
      var p = hex(p1) + hex(p2) + hex(p3);
      return "#" + p;
    });
  }
  // recherche valeur en hexa3 pour conversion en hexa
  function hexa32hexa (value) {
    if ( ! value ) { value = this; }
    var regex4hexa3 = /"#([a-f\d])([a-f\d])([a-f\d])"/igm;
    return value.replace(regex4hexa3, (corespondance, p1, p2, p3) => {
      var p = p1 + p1 + p2 + p2 + p3 + p3;
      return "\"#" + p + "\"";
    });
  }
  // recherche valeur en hexa pour conversion en NB
  function hexa2nb (value) {
    if ( ! value ) { value = this; }
    var regex4hexa = /#([a-f\d]{2}[a-f\d]{2}[a-f\d]{2})/igm;
    return value.replace(regex4hexa, (corespondance, p) => {
      var subst4nb = nb(parseInt(p, 16));
      return "#" + subst4nb.padStart(6, "0");
    });
  }

  function hsl2nb (value) {
    return value.replace(/hsla?\([^)]*\)/gi, (color) => {
      const number = "[+-]?(?:\\d*\\.\\d+|\\d+\\.?\\d*)(?:e[+-]?\\d+)?";
      const comma = new RegExp(`^hsla?\\(\\s*(${number})(?:deg)?\\s*,\\s*(${number})%\\s*,\\s*(${number})%(?:\\s*,\\s*(${number})(%)?)?\\s*\\)$`, "i");
      const space = new RegExp(`^hsla?\\(\\s*(${number})(?:deg)?\\s+(${number})%\\s+(${number})%(?:\\s*\\/\\s*(${number})(%)?)?\\s*\\)$`, "i");
      const match = color.match(comma) || color.match(space);
      if (!match || match.slice(1, 5).some((part) => part !== undefined && !Number.isFinite(Number(part)))) {
        throw new Error(`Unsupported HSL color: ${color}`);
      }

      const hue = ((Number(match[1]) % 360) + 360) % 360;
      const saturation = Math.min(1, Math.max(0, Number(match[2]) / 100));
      const lightness = Math.min(1, Math.max(0, Number(match[3]) / 100));
      const alpha = match[4] === undefined ? 1 : Math.min(1, Math.max(0, Number(match[4]) / (match[5] ? 100 : 1)));
      const a = saturation * Math.min(lightness, 1 - lightness);
      const channel = (offset) => {
        const k = (offset + hue / 30) % 12;
        return Math.round(255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
      };
      const grayscale = nb((channel(0) << 16) | (channel(8) << 8) | channel(4)).padStart(6, "0");
      if (alpha === 1) return `#${grayscale}`;
      const gray = parseInt(grayscale.slice(0, 2), 16);
      return `rgba(${gray}, ${gray}, ${gray}, ${alpha})`;
    });
  }

  const convert = (value) => {
    return hsl2nb(hexa2nb(hexa32hexa(rgba2hexa(value))));
  };

  var layers = Globals.map.getStyle().layers;
  for (var i = 0; i < layers.length; i++) {
    var layer = layers[i];
    if (layer.metadata && layer.metadata.group === id && layer.type === "raster") {
      Globals.map.setPaintProperty(layer.id, "raster-saturation", -1);
      continue;
    }
    originalLayerColors[layer.id] = {};
    if (layer.metadata && layer.metadata.group === id) {
      var value;
      if (layer.type === "symbol")  {
        value = Globals.map.getPaintProperty(layer.id, "icon-color");
        if (value) {
          originalLayerColors[layer.id]["icon-color"] = value;
          Globals.map.setPaintProperty(layer.id, "icon-color", convert(value));
        }
        value = Globals.map.getPaintProperty(layer.id, "icon-halo-color");
        if (value) {
          originalLayerColors[layer.id]["icon-halo-color"] = value;
          Globals.map.setPaintProperty(layer.id, "icon-halo-color", convert(value));
        }
        value = Globals.map.getPaintProperty(layer.id, "text-color");
        if (value) {
          originalLayerColors[layer.id]["text-color"] = value;
          Globals.map.setPaintProperty(layer.id, "text-color", convert(value));
        }
        value = Globals.map.getPaintProperty(layer.id, "text-halo-color");
        if (value) {
          originalLayerColors[layer.id]["text-halo-color"] = value;
          Globals.map.setPaintProperty(layer.id, "text-halo-color", convert(value));
        }
        value = Globals.map.getLayoutProperty(layer.id, "icon-image");
        if (value) {
          originalLayerColors[layer.id]["icon-image"] = value;
          Globals.map.setLayoutProperty(layer.id, "icon-image", value + "__bw");
        }
        // Pour pouvoir mettre en noir et blanc les images composites via text-field (geotrek)
        value = Globals.map.getLayoutProperty(layer.id, "text-field");
        if (value) {
          let wasCopied = false;
          value.forEach( (elem) => {
            if (elem[0] === "image") {
              // Copie des valeurs originales pour pouvoir les restaurer en enlevant le n&b
              if (!wasCopied) {
                originalLayerColors[layer.id]["text-field"] = structuredClone(value);
                wasCopied = true;
              }
              if (typeof elem[1] === "string") {
                elem[1] += "__bw";
                return;
              }
              /* Cas de base, match simple
              dans geotrek, correspond à
                ["image", [
                  "match",
                  ["get", "pratique_norm"],
                  "Pédestre", "pedestre",
                  "Cyclo", "cyclo",
                  "Équestre", "equestre",
                  "pedestre"
                ]]
              */
              let newElem = elem[1];
              /* Cas concat + match
              dans geotrek, correspond à
                ["image", [
                  "concat",
                  "dot-",
                  [
                    "match",
                    ["get", "difficulte_norm"],
                    "Tresfacile", "Tresfacile",
                    "Facile", "Facile",
                    "Moyen", "Moyen",
                    "Difficile", "Difficile",
                    "Tresdifficile", "Tresdifficile",
                    "default"
                  ]
                ]]
              */
              if (Array.isArray(elem[1][2])) {
                newElem = elem[1][2];
              }
              for (let i = 3; i < newElem.length; i++) {
                if (i === elem.length - 1 || i % 2 === 1) {
                  newElem[i] += "__bw";
                }
              }
            }
          });
          Globals.map.setLayoutProperty(layer.id, "text-field", value);
        }
      } else {
        value = Globals.map.getPaintProperty(layer.id, `${layer.type}-color`);
        if (value) {
          originalLayerColors[layer.id][`${layer.type}-color`] = value;
          if (value[0] == "step") {
            var greyStep = ["step"];
            for (let i = 2; i < value.length; i+= 2) {
              greyStep.push(value[i - 1]);
              greyStep.push(convert(value[i]));
            }
            Globals.map.setPaintProperty(layer.id, `${layer.type}-color`, greyStep);
          } else {
            Globals.map.setPaintProperty(layer.id, `${layer.type}-color`, convert(value));
          }
        }
        try {
          value = Globals.map.getPaintProperty(layer.id, `${layer.type}-pattern`);
          if (value) {
            originalLayerColors[layer.id][`${layer.type}-pattern`] = value;
            Globals.map.setPaintProperty(layer.id, `${layer.type}-pattern`, value + "__bw");
          }
        } catch (err) {
          console.debug(err);
        }
        try {
          value = Globals.map.getPaintProperty(layer.id, `${layer.type}-outline-color`);
          if (value) {
            originalLayerColors[layer.id][`${layer.type}-outline-color`] = value;
            Globals.map.setPaintProperty(layer.id, `${layer.type}-outline-color`, convert(value));
          }
        } catch (err) {
          console.debug(err);
        }
      }
    }
  }
};

/**
 * Modify color
 * @param {*} id  The id of the group to be modified
 * @todo not yet implemented !
 */
const addColor = (id) => {
  var layers = Globals.map.getStyle().layers;
  for (var i = 0; i < layers.length; i++) {
    var layer = layers[i];
    if (layer.type !== "raster") {
      if (layer.metadata && layer.metadata.group === id) {
        Object.entries(originalLayerColors[layer.id]).forEach((entry) => {
          if (entry[0] === "icon-image" || entry[0] === "text-field") {
            Globals.map.setLayoutProperty(layer.id, entry[0], entry[1]);
          } else {
            Globals.map.setPaintProperty(layer.id, entry[0], entry[1]);
          }
        });
      }
    } else {
      Globals.map.setPaintProperty(layer.id, "raster-saturation", 0);
    }
  }
};

const getGroupFirstLayerIndex = (id) => {
  var layers = Globals.map.getStyle().layers;
  for (var i = 0; i < layers.length; i++) {
    if (layers[i].metadata && layers[i].metadata.group === id) return i;
  }
  return -1;
};

const getGroupLastLayerIndex = (id) => {
  var layers = Globals.map.getStyle().layers;
  var i = getGroupFirstLayerIndex(id);
  if (i === -1) return -1;
  while (i < layers.length && (layers[i].id === id || layers[i].metadata.group === id)) i++;
  return i - 1;
};

const getLayerIdFromIndex = (index) => {
  if (index === -1) return undefined;
  var layers = Globals.map.getStyle().layers;
  return layers[index] && layers[index].id;
};

const getLayerGroup = (id) => {
  var metadata = Globals.map.getLayer(id).metadata;
  if (metadata) {
    return metadata.group;
  }
};

const isLayer = (id) => {
  return !!Globals.map.getLayer(id);
};

const normalizeBeforeId = (beforeId) => {
  if (beforeId && !isLayer(beforeId)) {
    return getGroupFirstLayerId(beforeId);
  } else if (beforeId && getLayerGroup(beforeId)) {
    return getGroupFirstLayerId(getLayerGroup(beforeId));
  } else {
    return beforeId;
  }
};

export default {
  addGroup,
  removeGroup,
  moveGroup,
  getGroupFirstLayer: getGroupFirstLayerId,
  getGroupLastLayer: getGroupLastLayerId,
  getGroupLayers,
  addOpacity,
  addVisibility,
  addVisibilityByID,
  addGray,
  addColor
};
