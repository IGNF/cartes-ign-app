/**
 * Copyright (c) Institut national de l'information géographique et forestière
 *
 * This program and the accompanying materials are made available under the terms of the GPL License, Version 3.0.
 */

import Globals from "../globals";
import DOM from "../dom";
import LayersConfig from "../layer-manager/layer-config";
import MapInteractivityLayers, { selectionCircleRadius } from "./map-interactivity-styles";
import featurePropertyFilter from "./feature-property-filter";
import gfiRules from "./gfi-rules";
import colorFromSymbo from "./color-from-symbo";
import throttle from "lodash/throttle";

import Union from "@turf/union";
import Buffer from "@turf/buffer";
import Legend from "./legend-plan-ign";
import gisUtils from "../utils/gis-utils";

let proj4Instance = null;
let proj4Promise = null;
const hasInlineImage = (value) => Array.isArray(value) && (value[0] === "image" || value.some(hasInlineImage));

function animateSelection(update) {
  let animationFrameId = null;
  let startTime = null;
  let cancelled = false;
  const animate = (timestamp) => {
    if (cancelled) {
      return;
    }
    if (startTime === null) {
      startTime = timestamp;
    }
    const progress = Math.min((timestamp - startTime) / 180, 1);
    update(progress);
    animationFrameId = progress < 1 && !cancelled ? requestAnimationFrame(animate) : null;
  };
  animationFrameId = requestAnimationFrame(animate);
  return () => {
    cancelled = true;
    if (animationFrameId !== null) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
  };
}

/**
 * Lazy loader for proj4 - only loads when coordinate transformation is needed
 */
async function getProj4() {
  if (proj4Instance) {
    return proj4Instance;
  }

  if (!proj4Promise) {
    proj4Promise = import("proj4")
      .then((proj4Module) => {
        proj4Instance = proj4Module.default;
        // Define the EPSG:2154 projection
        proj4Instance.defs("EPSG:2154","+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs");
        return proj4Instance;
      })
      .finally(() => {
        proj4Promise = null;
      });
  }

  return proj4Promise;
}

// REMOVEME
// Polyfill pour Promise.allSettled
Promise.allSettled = Promise.allSettled || ((promises) => Promise.all(
  promises.map(p => p
    .then(value => ({
      status: "fulfilled",
      value
    }))
    .catch(reason => ({
      status: "rejected",
      reason
    }))
  )
));

/**
 * Interface sur l'interaction avec la carte
 * @module MapInteractivity
*/
class MapInteractivity {
  /**
   * constructeur
   * @constructs
   * @param {*} map
   * @param {*} options
  */
  constructor (map, options) {
    this.options = options || {
      configuration: {},
      style: {},
    };

    // configuration
    this.configuration = this.options.configuration || {
      pointsource: "map-interactivity-point",
      polygonsource: "map-interactivity-polygon",
      selectedsource: "map-interactivity-selected-poi",
    };

    // style
    this.style = this.options.style || {
      color: getComputedStyle(document.body).getPropertyValue("--dark-green"),
      opacity: 0.85
    };

    this.emptyError = `
      Absence de données
    `;

    // carte
    this.map = map;

    this.#addSourcesAndLayers();

    // cleabs et type de géométrie de la donnée séléctionnée dans plan ign interactif
    this.selectedCleabs = null;
    this.selectedFeatureType = null;
    this.selectedSource = null;
    this.selectedToponyme = null;
    this.selectedNature = null;
    this.selectedFeature = null;
    this.selectedLayerId = null;
    this.selectedPoint = null;

    // fonction d'event avec bind
    this.handleInfoOnMap = this.#getInfoOnMap.bind(this);
    let clickTimeout = null;
    this.handleCancelClick = () => {
      clearTimeout(clickTimeout);
      clickTimeout = null;
    };
    // MapLibre n'a pas de singleclick : on émule celui d'OpenLayers (250 ms, annulé par un 2e clic ou un 2e tap)
    this.handleInfoOnMapSafe = (ev) => {
      if (clickTimeout !== null) {
        this.handleCancelClick();
      } else {
        clickTimeout = setTimeout(() => {
          clickTimeout = null;
          this.map.off("click", this.handleInfoOnMapSafe);
          this.handleInfoOnMap(ev).catch((error) => {
            console.error("Map click handler failed", error);
            this.map.once("click", this.handleInfoOnMapSafe);
          });
        }, 250);
      }
      this.map.once("click", this.handleInfoOnMapSafe);
    };
    this.handleUpdateHighlightedGeom = throttle(this.#updateHighlightedGeom.bind(this), 200, {
      leading: true,
      trailing: true,
    });

    // annulation de la reqête fetch
    this.abortController = new AbortController();

    // requête en cours d'execution ?
    this.loading = false;

    this.#listeners();

    return this;
  }

  #listeners() {
    this.map.once("click", this.handleInfoOnMapSafe);
    this.map.on("touchstart", this.handleCancelClick);
    this.map.on("styledata", () => {
      this.#syncSelectedPoint();
      if (this.selectedFeature && !this.map.getLayer(this.selectedLayerId)) {
        this.#clearSelection();
      }
    });
  }

  async #getInfoOnMap(ev) {
    if (Globals.backButtonState.split("-").includes("routeDraw") || Globals.backButtonState.includes("selectOnMap")) {
      this.map.once("click", this.handleInfoOnMapSafe);
      return;
    }
    if (DOM.$fullScreenBtn.querySelector("button").classList.contains("maplibregl-ctrl-shrink")) {
      this.map.once("click", this.handleInfoOnMapSafe);
      return;
    }
    let bbox = [
      {
        x: ev.point.x - 8,
        y: ev.point.y - 8,
      },
      {
        x: ev.point.x + 8,
        y: ev.point.y + 8,
      }
    ];
    let features = this.map.queryRenderedFeatures(bbox);
    features = features.map((feature) => feature.layer.id === this.selectedPoint?.overlayId
      ? this.selectedPoint.feature : feature);
    // On retire les features issues des boîtes à chaussures
    features = features.filter( (feature) => {
      const splittedLayerName = feature.layer.id.split("-");
      return splittedLayerName[splittedLayerName.length - 1] !== "vol";
    });
    // On retire les features issues des isochrones et de la précision
    features = features.filter( (feature) => {
      return !["isochrone", "location-precision"].includes(feature.source);
    });
    // Les layers dédiés à la sélection ne doivent pas modifier les objets cliquables.
    features = features.filter((feature) => feature.layer.metadata?.state !== "selected");
    // On retire les features issues des itinéraires my-account qui ne sont pas visibles
    features = features.filter( (feature) => {
      if (["my-account-line", "my-account-point"].includes(feature.source)) {
        if (!feature.properties.visible) {
          return false;
        }
      }
      return true;
    });
    const seenFeatures = new Set();
    features = features.filter((feature) => {
      if (feature.id === undefined || feature.id === null) {
        return true;
      }
      const key = JSON.stringify([feature.source, feature.sourceLayer, feature.id, feature.layer.metadata?.group]);
      if (seenFeatures.has(key)) {
        return false;
      }
      seenFeatures.add(key);
      return true;
    });
    // On clique sur une feature tuile vectorielle
    let featureHTML = null;
    if (features.length > 0 &&
      (features[0].source === "comparepoi"
        || (features[0].source === "my-account-landmark" && features[0].properties.visible)
        || (features[0].source === "my-account-compare-landmark" && features[0].properties.visible)
      )){
      this.map.once("click", this.handleInfoOnMapSafe);
      return;
    }
    if (Globals.backButtonState.split("-")[0].split("%")[0] === "position") {
      DOM.$backTopLeftBtn.click();
    }
    this.#clearSelection();
    if (Globals.comparePoi.opened) {
      Globals.comparePoi.hideWindow();
    }
    if (features.length > 0 && (Globals.interactivityIndicator.pii && features[0].source === "bdtopo" || features[0].source === "poi_osm")) {
      featureHTML = featurePropertyFilter(features[0]);
      if (features[0].source === "poi_osm") {
        const source = this.map.getSource(this.configuration.selectedsource);
        features[0].properties.opacity = 0.6;
        features[0].properties.radiusRatio = 0;
        features[0].properties.color = colorFromSymbo[features[0].properties.symbo];
        source.setData({
          "type": "FeatureCollection",
          "features": [JSON.parse(JSON.stringify(features[0]))]
        });
        const cancelAnimation = animateSelection((progress) => {
          features[0].properties.radiusRatio = progress;
          source.setData({
            "type": "FeatureCollection",
            "features": [JSON.parse(JSON.stringify(features[0]))]
          });
        });
        const deselectPoiCallback = () => {
          cancelAnimation();
          source.setData({
            "type": "FeatureCollection",
            "features": []
          });
        };
        Globals.position.compute({
          lngLat: ev.lngLat,
          text: Legend.legend(features, Math.floor(this.map.getZoom())),
          html: featureHTML.before,
          html2: featureHTML.after,
          htmlBeforeAddress: featureHTML.htmlBeforeAddress,
          hideCallback: deselectPoiCallback,
          type: "osm",
        }).then(() => {
          Globals.menu.open("position%poi", 1);
        });
        this.map.once("click", this.handleInfoOnMapSafe);
        return;
      }
    }
    const tempLayers = LayersConfig.getTempLayers();
    // Clic sur un cluster pré-calculé : on zoome jusqu'à son éclatement
    const featureGroupId = features[0]?.layer.metadata?.group || features[0]?.layer.id.split("$$$")[1];
    if (features.length > 0 && features[0].properties.cluster
      && LayersConfig.isClusteredLayer(featureGroupId || features[0].source)) {
      this.map.easeTo({
        center: features[0].geometry.coordinates,
        zoom: features[0].properties.expansion_zoom || this.map.getZoom() + 2,
      });
      this.map.once("click", this.handleInfoOnMapSafe);
      return;
    }
    if (features.length > 0) {
      const isRegularTMS = features[0].layer.id.includes("$TMS") && !["bdtopo", "poi_osm", "plan_ign"].includes(features[0].layer.source);
      const isRegularPMTiles = features[0].layer.id.includes("$PMTILES");
      const isRegularGeoJson = features[0].layer.id.includes("$GEOJSON");
      if ( isRegularTMS || isRegularPMTiles || isRegularGeoJson || tempLayers.map(layer => layer.id).includes(features[0].source) ) {
        let rules;
        if (isRegularTMS || isRegularPMTiles || isRegularGeoJson) {
          rules = gfiRules[features[0].layer.id.split("$$$")[1]];
        } else {
          const layerConfig = tempLayers.filter(layer => layer.id === features[0].source)[0];
          rules = layerConfig.gfiRules;
        }

        const resp = gfiRules.parseGFI(rules, {features: features}, this.map.getZoom());
        let lngLat = ev.lngLat;
        if (features[0].geometry.type === "Point") {
          lngLat = {
            lat: features[0].geometry.coordinates[1],
            lng: features[0].geometry.coordinates[0]
          };
        }
        let hideCallback = null;
        let type = "default";
        if (features[0].layer.id.split("$$$")[1] === "HIKING.GEOTREK$TMS") {
          hideCallback = () => {
            if (this.map.getSource("geotrek-steps")) {
              this.map.getSource("geotrek-steps").setData({
                type: "FeatureCollection",
                features: [],
              });
            }
            if (this.map.getSource("geotrek-geom")) {
              this.map.getSource("geotrek-geom").setData({
                type: "FeatureCollection",
                features: [],
              });
            }
            if (this.map.getSource("geotrek-start")) {
              this.map.getSource("geotrek-start").setData({
                type: "FeatureCollection",
                features: [],
              });
            }
            if (this.map.getSource("geotrek-end")) {
              this.map.getSource("geotrek-end").setData({
                type: "FeatureCollection",
                features: [],
              });
            }
            this.map.setLayoutProperty("geotrek-composite-pill$$$HIKING.GEOTREK$TMS", "visibility", "visible");
          };
          type = "geotrek";
        } else if (features[0].layer.id.split("$$$")[1] === "IGNF_SENTIERS-RANDONNEE-BALISES$TMS") {
          const filtered_features = features.filter((feature) => {
            return feature.layer.id.split("$$$")[1] === "IGNF_SENTIERS-RANDONNEE-BALISES$TMS" && feature.properties.toponyme !== features[0].properties.toponyme;
          });
          const unique_filtered_features = [];
          const toponymeSet = new Set();
          filtered_features.forEach(feature => {
            if (!toponymeSet.has(feature.properties.toponyme)) {
              toponymeSet.add(feature.properties.toponyme);
              unique_filtered_features.push(feature);
            }
          });
          if (unique_filtered_features.length > 0) {
            resp.html2 += `<div class="otherRoutes">
              <div class="directionSign"></div>
              <p class="monumentsHistoriquesContent">
                <b>À cet endroit passe${unique_filtered_features.length > 1 ? "nt" : ""} aussi</b>
              </p>
              <p class="whiteSection smallPadding otherRoute">
                ${unique_filtered_features.map(f => f.properties.toponyme).join("</p><p class=\"whiteSection smallPadding otherRoute\">")}
              <p>
            </div>`;
          }
          type = "sentiers-balises";
          this.selectedSource = "itineraires_rando_tms";
          this.selectedToponyme = features[0].properties.toponyme;
          this.selectedNature = features[0].properties.nature;
          this.selectedFeatureType = features[0].geometry.type;
          await this.#highlightGFI(features[0].geometry, false);
          this.#updateHighlightedGeom();
          this.map.off("moveend", this.handleUpdateHighlightedGeom);
          this.map.on("moveend", this.handleUpdateHighlightedGeom);
        } else if (features[0].layer.id.split("$$$")[1] === "DATATOURISME.FMA$TMS") {
          type = "datatourisme";
          await this.#highlightFeature(features[0]);
        } else {
          await this.#highlightFeature(features[0]);
        }
        Globals.position.compute({
          lngLat: lngLat,
          text: resp.title,
          html: resp.html,
          html2: resp.html2,
          htmlBeforeAddress: resp.htmlBeforeAddress,
          htmlEvent: resp.htmlEvent,
          isEvent: !(isRegularTMS || isRegularPMTiles || isRegularGeoJson),
          hideCallback: hideCallback,
          type: type,
          feature: features[0],
        }).then(() => {
          Globals.menu.open("position%" + features[0].layer.id.split("$$$")[1], 1);
          this.map.once("click", this.handleInfoOnMapSafe);
        });
        return;
      }
    }

    if (!Globals.interactivityIndicator.shown) {
      this.map.once("click", this.handleInfoOnMapSafe);
      return;
    }

    // GFI au sens OGC
    // on ne fait pas de GFI sur les bases layers
    let currentLayers = Globals.manager.layerSwitcher.getLayersOrder().reverse();
    currentLayers = currentLayers.filter(layer => {
      return layer[1].interactive && !layer[1].base && !tempLayers.map(layer => layer.id).includes(layer[0]) && !layer[0].includes("$TMS") && !layer[0].includes("$PMTILES") && !layer[0].includes("$GEOJSON");
    });
    let layerswithzoom = currentLayers.map((layer) => {
      let computeZoom = Math.round(this.map.getZoom()) + 1;
      if (computeZoom > layer[1].maxNativeZoom) {
        layer[1].computeZoom = layer[1].maxNativeZoom;
        return layer;
      } else if (computeZoom < layer[1].minNativeZoom) {
        layer[1].computeZoom = layer[1].minNativeZoom;
        return layer;
      }
      else {
        layer[1].computeZoom = computeZoom;
        return layer;
      }
    });

    let layersForGFI = layerswithzoom.map((layer) => {
      let arr = gisUtils.latlngToTilePixel(ev.lngLat.lat, ev.lngLat.lng, layer[1].computeZoom);
      layer[1].tiles =  {tile: arr[0], tilePixel: arr[1]};
      layer[1].clickCoords = ev.lngLat;
      return layer;
    });

    this.#multipleGFI(layersForGFI)
      .then(async (resp) => {
        this.loading = false;
        DOM.$mapCenter.classList.remove("loading");
        DOM.$mapCenter.classList.add("d-none");
        try {
          if (resp && resp.geometry) {
            await this.#highlightGFI(resp.geometry);
          }
        } catch (e) {
          console.warn(e);
        }
        await Globals.position.compute({
          lngLat: ev.lngLat,
          text: resp.title,
          html: resp.html,
          html2: resp.html2,
          htmlBeforeAddress: resp.htmlBeforeAddress,
        });
        Globals.menu.open("position%" + resp.layer, 1);
        this.map.once("click", this.handleInfoOnMapSafe);
        return;
      }).catch(async () => {
        this.loading = false;
        DOM.$mapCenter.classList.remove("loading");
        DOM.$mapCenter.classList.add("d-none");
        if (featureHTML !== null) {
          this.#clearSources();
          await Globals.position.compute({
            lngLat: ev.lngLat,
            text: Legend.legend(features, Math.floor(this.map.getZoom())),
            html: featureHTML.before,
            html2: featureHTML.after,
            htmlBeforeAddress: featureHTML.htmlBeforeAddress,
          });
          Globals.menu.open("position%planinteractif", 1);
          this.selectedCleabs = features[0].properties.cleabs;
          this.selectedSource = "bdtopo";
          this.selectedFeatureType = features[0].geometry.type;
          this.#updateHighlightedGeom();
          this.map.off("moveend", this.handleUpdateHighlightedGeom);
          this.map.on("moveend", this.handleUpdateHighlightedGeom);
        }
        this.map.once("click", this.handleInfoOnMapSafe);
        return;
      });
  }

  // Met à jour la géométrie highlightée au moment de la séléction et du déplacement de la carte.
  #updateHighlightedGeom() {
    const mapFeatures = this.map.queryRenderedFeatures();
    let toFuse = [];
    mapFeatures.forEach(feat => {
      if (this.selectedSource === "bdtopo" && feat.source === "bdtopo" && feat.properties.cleabs === this.selectedCleabs) {
        toFuse.push(feat);
      }
      if (this.selectedSource === "itineraires_rando_tms" && feat.source === "itineraires_rando_tms") {
        if (feat.properties.toponyme === this.selectedToponyme && feat.properties.nature === this.selectedNature) {
          toFuse.push(feat);
        }
      }
    });
    if (toFuse.length == 0) {
      return;
    }
    let union = [toFuse[0]];

    if (["Point", "MultiPoint"].includes(this.selectedFeatureType)) {
      this.#clearSelectedPoint();
      this.#highlightPoint(union[0].geometry, toFuse[0]);
      return;
    } else if (["LineString", "MultiLineString"].includes(this.selectedFeatureType)) {
      union[0] = Buffer(toFuse[0], 5, {units: "meters"});
      if (toFuse.length > 1) {
        let featCollec = {
          "type": "FeatureCollection",
          "features": JSON.parse(JSON.stringify(toFuse)),
        };
        union[0] = Union(Buffer(featCollec, 5, {units: "meters"}));
      }
    } else {
      if (toFuse.length > 1) {
        let featCollec = {
          "type": "FeatureCollection",
          "features": JSON.parse(JSON.stringify(toFuse)),
        };
        union[0] = Union(featCollec, {properties: union[0].properties});
      }
    }
    this.map.getSource(this.configuration.polygonsource).setData({
      "type": "FeatureCollection",
      "features": JSON.parse(JSON.stringify(union)),
    });
  }

  async #multipleGFI(layerArray) {
    this.loading = true;
    DOM.$mapCenter.classList.add("loading");
    DOM.$mapCenter.classList.remove("d-none");

    let GFIArray = layerArray.filter(layer => layer[1].visibility === true);
    GFIArray = GFIArray.filter(layer => layer[1].base === false);

    // On récupère la liste des indices des layers non requêtables
    let indexbase = [];
    for (var index = 0; index < layerArray.length; index++) {
      if (layerArray[index][1].visibility && layerArray[index][1].base) {
        indexbase.push(index);
      }
    }
    GFIArray = GFIArray.filter(layer => GFIArray.indexOf(layer) < Math.min(...indexbase));

    // check si le pixel de la couche est transparent, si oui, l'enlever de GFI Array (pas de GFI)
    const layersToRemove = [];
    let pixelValuePromiseArray = GFIArray.map(async (layer) => {
      // Les entités dans ces couches sont transparentes, et donc pixels transparents à ne pas ignorer
      if (["CADASTRALPARCELS.PARCELLAIRE_EXPRESS", "LIMITES_ADMINISTRATIVES_EXPRESS.LATEST"].includes(layer[0].split("$")[0])) {
        return;
      }
      let tileUrl = "https://data.geopf.fr/wmts?" +
      "SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetTile&" +
      `LAYER=${layer[0].split("$")[0]}` +
      `&TILECOL=${layer[1].tiles.tile.x}&TILEROW=${layer[1].tiles.tile.y}&TILEMATRIX=${layer[1].computeZoom}&TILEMATRIXSET=PM` +
      `&FORMAT=${layer[1].format}` +
      `&STYLE=${layer[1].style}`;
      if (layer[0].split("$")[1] === "WMS") {
        // https://wiki.openstreetmap.org/wiki/Zoom_levels
        const resolution = 40075016.686 * Math.cos(layer[1].clickCoords.lat * Math.PI/180) / Math.pow(2, layer[1].computeZoom + 8);
        const proj4 = await getProj4();
        const clickMercatorCoords = proj4(proj4.defs("EPSG:4326"), proj4.defs("EPSG:3857"), [layer[1].clickCoords.lng, layer[1].clickCoords.lat]);
        // https://gis.stackexchange.com/questions/79201/lat-long-values-in-a-wms-getfeatureinfo-request
        const bottomLeft = [clickMercatorCoords[0] - 50 * resolution, clickMercatorCoords[1] - 50 * resolution];
        const topRight = [clickMercatorCoords[0] + 50 * resolution, clickMercatorCoords[1] + 50 * resolution];
        tileUrl = "https://data.geopf.fr/wms-v/ows?" +
        "SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&" +
        `LAYERS=${layer[0].split("$")[0]}` +
        `&QUERY_LAYERS=${layer[0].split("$")[0]}` +
        "&CRS=EPSG:3857" +
        `&BBOX=${bottomLeft[0]},${bottomLeft[1]},${topRight[0]},${topRight[1]}` +
        "&WIDTH=101&HEIGHT=101" +
        "&FORMAT=image/png&TRANSPARENT=true";
      }

      const response = fetch(tileUrl).then((result) => {
        if (!result.ok) {
          layersToRemove.push(layer);
          return false;
        }
        return result.blob();
      }).then((blob) => {
        if (!blob || blob.type.split("/")[0] !== "image") {
          return;
        }
        return new Promise( (resolve) => {
          const img = new Image();
          img.onload = function() {
            const canvas = document.createElement("canvas");
            canvas.width = 256;
            canvas.height = 256;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);
            let pixelData;
            if (layer[0].split("$")[1] === "WMS") {
              pixelData = ctx.getImageData(50, 50, 1, 1).data;
            } else {
              pixelData = ctx.getImageData(layer[1].tiles.tilePixel.x, layer[1].tiles.tilePixel.y, 1, 1).data;
            }
            const pixelValue = pixelData[3]; // Assuming grayscale, adjust accordingly
            if (pixelValue === 0) {
              layersToRemove.push(layer);
            }
            resolve();
          };
          img.src = URL.createObjectURL(blob);
        });
      }).catch((err) => {
        console.error(err);
      });

      return response;
    });

    const pixelValueStatus = Promise.allSettled(pixelValuePromiseArray);
    await pixelValueStatus;
    GFIArray = GFIArray.filter(layer => !layersToRemove.includes(layer));
    // END: check des pixels transparents

    let promisesArray = GFIArray.map(async (layer) => {
      let gfiURL = "https://data.geopf.fr/wmts?" +
        "SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetFeatureInfo&" +
        `LAYER=${layer[0].split("$")[0]}` +
        `&TILECOL=${layer[1].tiles.tile.x}&TILEROW=${layer[1].tiles.tile.y}&TILEMATRIX=${layer[1].computeZoom}&TILEMATRIXSET=PM` +
        `&FORMAT=${layer[1].format}` +
        `&STYLE=${layer[1].style}&INFOFORMAT=application/json&I=${layer[1].tiles.tilePixel.x}&J=${layer[1].tiles.tilePixel.y}`;
      if (layer[0].split("$")[1] === "WMS") {
        // https://wiki.openstreetmap.org/wiki/Zoom_levels
        const resolution = 40075016.686 * Math.cos(layer[1].clickCoords.lat * Math.PI/180) / Math.pow(2, layer[1].computeZoom + 8);
        const proj4 = await getProj4();
        const clickMercatorCoords = proj4(proj4.defs("EPSG:4326"), proj4.defs("EPSG:3857"), [layer[1].clickCoords.lng, layer[1].clickCoords.lat]);
        // https://gis.stackexchange.com/questions/79201/lat-long-values-in-a-wms-getfeatureinfo-request
        const bottomLeft = [clickMercatorCoords[0] - 50 * resolution, clickMercatorCoords[1] - 50 * resolution];
        const topRight = [clickMercatorCoords[0] + 50 * resolution, clickMercatorCoords[1] + 50 * resolution];
        gfiURL = "https://data.geopf.fr/wms-v/ows?" +
        "SERVICE=WMS&VERSION=1.3.0&REQUEST=GetFeatureInfo&" +
        `LAYERS=${layer[0].split("$")[0]}` +
        `&QUERY_LAYERS=${layer[0].split("$")[0]}` +
        "&CRS=EPSG:3857" +
        `&BBOX=${bottomLeft[0]},${bottomLeft[1]},${topRight[0]},${topRight[1]}` +
        "&WIDTH=101&HEIGHT=101" +
        "&INFO_FORMAT=application/json&I=50&J=50";
      }
      const response = fetch(
        gfiURL,
        { signal: this.abortController.signal }
      ).then((response => {return response.json();}), () => {
        throw new Error("GetFeatureInfo : HTTP error");
      }).then((res) => {
        if (gfiRules[layer[0]]) {
          return gfiRules.parseGFI(gfiRules[layer[0]], res, layer[1].computeZoom);
        } else {
          let html = "<div>";
          for (const [key, value] of Object.entries(res.features[0].properties)) {
            html += `<p>${key}: ${value}</p>`;
          }
          html += "</div>";
          return {
            title: layer[1].title,
            html: html,
            geometry: res.features[0].geometry,
          };
        }
      }).catch(console.error);
      return response;
    });

    const responsesArray = await Promise.allSettled(promisesArray);
    const selectedResponseIndex = responsesArray.findIndex((result) => {
      return result.status === "fulfilled" && result.value;
    });

    if (selectedResponseIndex !== -1) {
      const selectedResponse = responsesArray[selectedResponseIndex].value;
      const selectedLayer = GFIArray[selectedResponseIndex];
      return {
        ...selectedResponse,
        layer: selectedLayer[0],
      };
    }

    throw new Error(this.emptyError);
  }

  async #highlightFeature(feature) {
    if (["Point", "MultiPoint"].includes(feature.geometry.type) || feature.id == null) {
      await this.#highlightGFI(feature.geometry, false, feature);
      return;
    }
    this.#clearSources();
    this.selectedFeature = {
      source: feature.source,
      sourceLayer: feature.sourceLayer,
      id: feature.id,
    };
    this.selectedLayerId = feature.layer.id;
    this.map.setFeatureState(this.selectedFeature, { selected: true });
  }

  #highlightPoint(geometry, feature = null) {
    const sourceId = this.configuration.pointsource;
    const haloId = `${sourceId}-halo`;
    const layer = feature ? this.map.getStyle().layers.find((item) => item.id === feature.layer.id) : null;
    const hasIcon = layer?.type === "symbol"
      && (layer.layout?.["icon-image"] || hasInlineImage(layer.layout?.["text-field"]));
    const target = feature?.id != null && layer
      ? { source: feature.source, ...(feature.sourceLayer ? { sourceLayer: feature.sourceLayer } : {}), id: feature.id }
      : null;
    const overlayId = hasIcon && !target ? `${sourceId}-icon` : null;
    const selectionLayer = target && this.map.getStyle().layers.find((item) =>
      item.metadata?.state === "selected" && ["circle", "symbol"].includes(item.type)
      && item.source === target.source && item["source-layer"] === layer["source-layer"]
      && item.metadata?.group === layer.metadata?.group);
    const generatedHalo = selectionLayer?.metadata?.selectionGeometry === "Point";
    const nativeHaloId = target && !selectionLayer ? `${sourceId}-native-halo` : null;
    const selection = {
      feature, geometry: structuredClone(geometry), layer: layer ? structuredClone(layer) : null,
      overlayId, haloId, nativeHaloId, generatedHaloId: generatedHalo ? selectionLayer.id : null,
      target, cancelAnimation: null, syncVisibility: null, copyFadePending: false, radiusRatio: 0,
    };
    this.selectedPoint = selection;
    if (target) {
      if (nativeHaloId) {
        this.map.addLayer({
          ...MapInteractivityLayers.point,
          id: nativeHaloId,
          source: target.source,
          ...(target.sourceLayer ? { "source-layer": target.sourceLayer } : {}),
          metadata: { state: "selected" },
          filter: layer.filter ?? ["==", ["geometry-type"], "Point"],
          ...(layer.minzoom != null ? { minzoom: layer.minzoom } : {}),
          ...(layer.maxzoom != null ? { maxzoom: layer.maxzoom } : {}),
          paint: {
            ...MapInteractivityLayers.point.paint,
            "circle-radius": selectionCircleRadius(["coalesce", ["feature-state", "selectionProgress"], 0]),
            "circle-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 0.6, 0],
          },
          layout: { visibility: layer.layout?.visibility || "visible" },
        }, layer.id);
      }
      if (generatedHalo) {
        this.#syncPointSelectionLayer(selection, layer);
      }
      this.map.setFeatureState(target, { selected: true, selectionProgress: 0 });
      selection.syncVisibility = () => this.#syncPointVisibility(selection, selectionLayer?.id || nativeHaloId);
      this.map.on("render", selection.syncVisibility);
    } else {
      this.#showPointCopy();
    }
    selection.cancelAnimation = animateSelection((progress) => {
      selection.radiusRatio = progress;
      if (target) {
        this.map.setFeatureState(target, { selectionProgress: progress });
      }
      if (this.map.getLayer(haloId)) {
        this.map.setPaintProperty(haloId, "circle-radius", selectionCircleRadius(progress));
      }
    });
  }

  #syncPointVisibility(selection, selectionLayerId) {
    if (this.selectedPoint !== selection) {
      return;
    }
    const layer = this.map.getLayer(selection.layer.id);
    if (!layer || this.map.getLayoutProperty(selection.layer.id, "visibility") === "none" || !this.map.getLayer(selectionLayerId)) {
      if (this.map.getLayer(selection.haloId)) {
        this.#removePointCopy(selection);
      }
      return;
    }
    const visible = this.map.queryRenderedFeatures({ layers: [selectionLayerId] })
      .find((feature) => feature.id === selection.target.id);
    if (visible) {
      selection.geometry = structuredClone(visible.geometry);
      if (this.map.getLayer(selection.haloId)) {
        this.#removePointCopy(selection);
      }
    } else if (!this.map.getLayer(selection.haloId)) {
      selection.copyFadePending = true;
      this.#showPointCopy();
    } else if (selection.copyFadePending && this.map.isSourceLoaded(this.configuration.pointsource)) {
      selection.copyFadePending = false;
      this.map.setPaintProperty(selection.haloId, "circle-opacity", MapInteractivityLayers.point.paint["circle-opacity"]);
    }
  }

  #syncPointSelectionLayer(selection, layer) {
    const id = selection.generatedHaloId;
    if (!id || !this.map.getLayer(id)) {
      return;
    }
    const halo = this.map.getStyle().layers.find((item) => item.id === id);
    const filter = layer.filter ?? ["==", ["geometry-type"], "Point"];
    if (JSON.stringify(halo.filter) !== JSON.stringify(filter)) {
      this.map.setFilter(id, filter);
    }
    const minzoom = layer.minzoom ?? 0;
    const maxzoom = layer.maxzoom ?? 24;
    if ((halo.minzoom ?? 0) !== minzoom || (halo.maxzoom ?? 24) !== maxzoom) {
      this.map.setLayerZoomRange(id, minzoom, maxzoom);
    }
    const visibility = layer.layout?.visibility || "visible";
    if ((halo.layout?.visibility || "visible") !== visibility) {
      this.map.setLayoutProperty(id, "visibility", visibility);
    }
    const layers = this.map.getStyle().layers;
    if (layers.findIndex((item) => item.id === id) !== layers.findIndex((item) => item.id === layer.id) - 1) {
      this.map.moveLayer(id, layer.id);
    }
  }

  #pointCopyBeforeId(selection, layers) {
    if (!selection.layer) {
      return undefined;
    }
    return layers.find((layer) => layer.source === selection.layer.source
      && ["circle", "symbol"].includes(layer.type)
      && layer.metadata?.state !== "selected")?.id;
  }

  #showPointCopy() {
    const selection = this.selectedPoint;
    const { feature, geometry, layer, haloId, overlayId } = selection;
    const sourceId = this.configuration.pointsource;
    if (!this.map.getSource(sourceId)) {
      this.map.addSource(sourceId, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
    }
    this.map.getSource(sourceId).setData({
      type: "Feature",
      ...(feature?.id != null ? { id: feature.id } : {}),
      properties: structuredClone(feature?.properties || {}),
      geometry: structuredClone(geometry),
    });
    const beforeId = this.#pointCopyBeforeId(selection, this.map.getStyle().layers);
    this.map.addLayer({
      ...MapInteractivityLayers.point,
      id: haloId,
      source: sourceId,
      metadata: { state: "selected" },
      layout: { visibility: layer?.layout?.visibility || "visible" },
      paint: {
        ...MapInteractivityLayers.point.paint,
        "circle-radius": selectionCircleRadius(selection.radiusRatio),
        ...(selection.target ? { "circle-opacity": 0, "circle-opacity-transition": { duration: 500, delay: 0 } } : {}),
      },
    }, beforeId);
    if (overlayId) {
      const symbol = structuredClone(layer);
      delete symbol["source-layer"];
      delete symbol.minzoom;
      delete symbol.maxzoom;
      symbol.metadata = { ...layer.metadata, state: "selected" };
      delete symbol.metadata.group;
      this.map.addLayer({
        ...symbol,
        id: overlayId,
        source: sourceId,
        layout: { ...layer.layout, "icon-allow-overlap": true, "text-allow-overlap": true },
      });
    }
  }

  #removePointCopy(selection) {
    const { haloId, overlayId } = selection;
    selection.copyFadePending = false;
    if (this.map.getLayer(haloId)) {
      this.map.removeLayer(haloId);
    }
    if (overlayId && this.map.getLayer(overlayId)) {
      this.map.removeLayer(overlayId);
    }
    const source = this.map.getSource(this.configuration.pointsource);
    if (source) {
      source.setData({ type: "FeatureCollection", features: [] });
    }
  }

  #clearSelection() {
    this.#clearSelectedPoint();
    if (this.selectedFeature) {
      if (this.map.getSource(this.selectedFeature.source)) {
        this.map.removeFeatureState(this.selectedFeature, "selected");
      }
      this.selectedFeature = null;
      this.selectedLayerId = null;
    }
  }

  #clearSelectedPoint() {
    if (!this.selectedPoint) {
      return;
    }
    const selection = this.selectedPoint;
    const { nativeHaloId, target, cancelAnimation, syncVisibility } = selection;
    this.selectedPoint = null;
    cancelAnimation?.();
    if (syncVisibility) {
      this.map.off("render", syncVisibility);
    }
    if (!target || this.map.getLayer(selection.haloId)) {
      this.#removePointCopy(selection);
    }
    if (nativeHaloId && this.map.getLayer(nativeHaloId)) {
      this.map.removeLayer(nativeHaloId);
    }
    if (target && this.map.getSource(target.source)) {
      this.map.removeFeatureState(target, "selected");
      this.map.removeFeatureState(target, "selectionProgress");
    }
  }

  #syncSelectedPoint() {
    if (!this.selectedPoint?.layer) {
      return;
    }
    const previous = this.selectedPoint.layer;
    const layers = this.map.getStyle().layers;
    const layer = layers.find((item) => item.id === previous.id);
    if (!layer) {
      this.#clearSelectedPoint();
      return;
    }
    const { overlayId, haloId } = this.selectedPoint;
    this.selectedPoint.layer = structuredClone(layer);
    this.#syncPointSelectionLayer(this.selectedPoint, layer);
    if (this.map.getLayer(haloId)) {
      const currentLayers = this.map.getStyle().layers;
      const beforeId = this.#pointCopyBeforeId(this.selectedPoint, currentLayers);
      if (beforeId && currentLayers.findIndex((item) => item.id === haloId) > currentLayers.findIndex((item) => item.id === beforeId)) {
        this.map.moveLayer(haloId, beforeId);
      }
    }
    const nativeHaloId = this.selectedPoint.nativeHaloId;
    if (nativeHaloId && layers.some((item) => item.id === nativeHaloId)) {
      const nativeIndex = layers.findIndex((item) => item.id === nativeHaloId);
      const layerIndex = layers.findIndex((item) => item.id === layer.id);
      if (nativeIndex !== layerIndex - 1) {
        this.map.moveLayer(nativeHaloId, layer.id);
      }
    }
    const visibility = layer.layout?.visibility || "visible";
    if (visibility !== (previous.layout?.visibility || "visible")) {
      for (const id of [haloId, this.selectedPoint.nativeHaloId]) {
        if (id && this.map.getLayer(id)) {
          this.map.setLayoutProperty(id, "visibility", visibility);
        }
      }
    }
    if (nativeHaloId && this.map.getLayer(nativeHaloId)) {
      if (JSON.stringify(previous.filter) !== JSON.stringify(layer.filter)) {
        this.map.setFilter(nativeHaloId, layer.filter ?? ["==", ["geometry-type"], "Point"]);
      }
      if (previous.minzoom !== layer.minzoom || previous.maxzoom !== layer.maxzoom) {
        this.map.setLayerZoomRange(nativeHaloId, layer.minzoom ?? 0, layer.maxzoom ?? 24);
      }
    }
    if (!overlayId || !this.map.getLayer(overlayId)) {
      return;
    }
    for (const section of ["layout", "paint"]) {
      const properties = new Set([...Object.keys(previous[section] || {}), ...Object.keys(layer[section] || {})]);
      for (const property of properties) {
        if (section === "layout" && ["icon-allow-overlap", "text-allow-overlap"].includes(property)) {
          continue;
        }
        if (JSON.stringify(previous[section]?.[property]) !== JSON.stringify(layer[section]?.[property])) {
          const value = layer[section]?.[property] ?? null;
          if (section === "layout") {
            this.map.setLayoutProperty(overlayId, property, value);
          } else {
            this.map.setPaintProperty(overlayId, property, value);
          }
        }
      }
    }
    if (JSON.stringify(previous.filter) !== JSON.stringify(layer.filter)) {
      this.map.setFilter(overlayId, layer.filter ?? null);
    }
  }

  /**
   * Ajoute à la carte la géométrie de la feature cliquée dans un GFI
   * @param {*} gfiGeom
   */
  async #highlightGFI(gfiGeom, convertCoords = true, feature = null) {
    this.#clearSources();
    if (convertCoords) {
      await this.#convertCoords(gfiGeom.coordinates);
    }
    if (["Point", "MultiPoint"].includes(gfiGeom.type)) {
      this.#highlightPoint(gfiGeom, feature);
      return;
    }
    if (gfiGeom.type === "LineString" || gfiGeom.type === "MultiLineString") {
      gfiGeom = Buffer(gfiGeom, 5, {units: "meters"});
    }
    this.map.getSource(this.configuration.polygonsource).setData(gfiGeom);
  }

  /**
   * Convertit les coordonnées d'une feature GFI de webmarcator à WGS 84 de manière recursive
   * @param {*} array geometry.coordinates
   * @param {*} proj4 proj4 instance (loaded once and passed through recursion)
   */
  async #convertCoords(array, proj4 = null) {
    if (proj4 === null) {
      proj4 = await getProj4();
    }
    if (typeof array[0] !== "number") {
      for (const elem of array) {
        await this.#convertCoords(elem, proj4);
      }
      return;
    }
    const convertedCoords = proj4(proj4.defs("EPSG:3857"), proj4.defs("EPSG:4326"), array);
    array[0] = convertedCoords[0];
    array[1] = convertedCoords[1];
  }

  /**
  * ajoute la source et le layer à la carte pour affichage du tracé
  */
  #addSourcesAndLayers() {
    this.map.addSource(this.configuration.polygonsource, {
      "type": "geojson",
      "data": {
        "type": "FeatureCollection",
        "features": []
      },
    });

    this.map.addSource(this.configuration.selectedsource, {
      "type": "geojson",
      "data": {
        "type": "FeatureCollection",
        "features": []
      },
    });
    MapInteractivityLayers["polygon"].source = this.configuration.polygonsource;
    this.map.addLayer(MapInteractivityLayers["polygon"]);
    MapInteractivityLayers["polygon-outline"].source = this.configuration.polygonsource;
    this.map.addLayer(MapInteractivityLayers["polygon-outline"]);

    MapInteractivityLayers["selected-poi"].source = this.configuration.selectedsource;
    MapInteractivityLayers["selected-poi-symbol"].source = this.configuration.selectedsource;
    this.map.addLayer(MapInteractivityLayers["selected-poi"]);
    this.map.addLayer(MapInteractivityLayers["selected-poi-symbol"]);
  }

  /**
   * Supprime les donnés dans les sources
   */
  #clearSources() {
    this.#clearSelection();
    this.map.off("moveend", this.handleUpdateHighlightedGeom);
    if (this.handleUpdateHighlightedGeom.cancel) {
      this.handleUpdateHighlightedGeom.cancel();
    }
    this.map.getSource(this.configuration.polygonsource).setData({
      "type": "FeatureCollection",
      "features": []
    });
  }

  /**
     * nettoyage de la mise en surbrillance
     * @public
     */
  clear () {
    if (this.loading) {
      this.abortController.abort();
      this.abortController = new AbortController();
      this.loading = false;
      DOM.$mapCenter.classList.remove("loading");
      DOM.$mapCenter.classList.add("d-none");
    }
    this.#clearSources();
  }
}

export default MapInteractivity;
