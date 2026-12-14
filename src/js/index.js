/**
 * Copyright (c) Institut national de l'information géographique et forestière
 *
 * This program and the accompanying materials are made available under the terms of the GPL License, Version 3.0.
 */

import * as maplibregl from "maplibre-gl";

import Globals from "./globals";

import MapButtonsListeners from "./map-buttons-listeners";
import MapListeners from "./map-listeners";
import EventListeners from "./event-listeners";
import LayerManager from "./layer-manager/layer-manager";
import LayersConfig from "./layer-manager/layer-config";
import Controls from "./controls";
import RecentSearch from "./search-recent";
import MenuNavigation from "./nav";
import InteractivityIndicator from "./map-interactivity/interactivity-indicator";
import StatusPopups from "./status-popups";
import DOM from "./dom";

import { Capacitor, SystemBars, SystemBarsStyle } from "@capacitor/core";
import { App } from "@capacitor/app";
import { SplashScreen } from "@capacitor/splash-screen";
import { TextZoom } from "@capacitor/text-zoom";

import { Protocol } from "pmtiles";
import PinchZoom from "pinch-zoom-js";

import { loadImagesFromFolder } from "./utils/image-loader";
import { handleIncomingUrl } from "./utils/url-intent-handler";
import { initAnalytics } from "./analytics";

initAnalytics(process.env.MATOMO_URL, process.env.MATOMO_SITE_ID);

maplibregl.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);

/**
 * Factory function to lazily initialize comparison maps
 * Only called when user activates comparison mode
 */
function initComparisonMaps() {
  if (Globals.mapRLT1 && Globals.mapRLT2) {
    return; // Already initialized
  }

  // Secondary maps for RLT
  const mapRLT1 = new maplibregl.Map({
    container: "mapRLT1",
    zoom: 5,
    center: [2.0, 47.33],
    attributionControl: false,
    maxZoom: 21,
    locale: "fr",
    maxPitch: 0,
    touchPitch: false,
  });
  // disable map rotation using right click + drag
  mapRLT1.dragRotate.disable();
  // disable map rotation using touch rotation gesture
  mapRLT1.touchZoomRotate.disableRotation();

  const mapRLT2 = new maplibregl.Map({
    container: "mapRLT2",
    zoom: 5,
    center: [2.0, 47.33],
    attributionControl: false,
    maxZoom: 21,
    locale: "fr",
    maxPitch: 0,
    touchPitch: false,
  });
  // disable map rotation using right click + drag
  mapRLT2.dragRotate.disable();
  // disable map rotation using touch rotation gesture
  mapRLT2.touchZoomRotate.disableRotation();

  // Store in globals
  Globals.mapRLT1 = mapRLT1;
  Globals.mapRLT2 = mapRLT2;

  Globals.mapRLT1.addControl(new maplibregl.ScaleControl({
    maxWidth: 150,
    unit: "metric"
  }), "bottom-left");

  Globals.mapRLT2.addControl(new maplibregl.ScaleControl({
    maxWidth: 150,
    unit: "metric"
  }), "bottom-left");

  // Add RLT layer sources to comparison maps
  for (let layer in LayersConfig.rltLayerSources) {
    const source = LayersConfig.rltLayerSources[layer];
    if (source.type !== "vector") {
      mapRLT1.addSource(layer, source);
      mapRLT2.addSource(layer, source);
    }
  }

  console.debug("[Comparison Maps] Initialized lazily");
}

// Export for use in Compare class
Globals.initComparisonMaps = initComparisonMaps;

// import CSS
import "@maplibre/maplibre-gl-compare/dist/maplibre-gl-compare.css";
import "maplibre-gl/dist/maplibre-gl.css";
import "../css/app.scss";

// Affichage des éléments PWA en mode WE (Toast et ActionSheet)
import { defineCustomElements } from "@ionic/pwa-elements/loader";
import domUtils from "./utils/dom-utils";
defineCustomElements(window);

/**
 * Fonction définissant l'application
 */
function app() {
  let splashHidden = false;
  const hideSplash = () => {
    if (splashHidden) {
      return;
    }
    splashHidden = true;
    SplashScreen.hide();
    StatusPopups.getEditoPopup(map);
  };
  const splashTimeout = setTimeout(hideSplash, 6000);

  // Ajout du protocole PM Tiles
  let protocol = new Protocol();
  maplibregl.addProtocol("pmtiles", protocol.tile);

  // Ecouteur sur le chargement total des contrôles
  window.addEventListener("controlsloaded", async () => {
    clearTimeout(splashTimeout);
    // Ajout d'autres ecouteurs
    EventListeners.addListeners();
    hideSplash();
    StatusPopups.getNetworkPopup(map);
    App.getLaunchUrl().then((launchData) => {
      handleIncomingUrl({
        url: launchData && launchData.url,
        map,
        moveTo: ({ map, center, zoom }) => {
          map.setCenter(center);
          map.setZoom(zoom);
        },
        allowGeo: true,
        canOpenNewsfeed: () => !document.querySelector("#newsfeed").classList.contains("d-none"),
      });
    });
    setTimeout( async () => {
      SystemBars.setStyle({ style: SystemBarsStyle.Light });
    }, 500);
    if (Capacitor.isNativePlatform()) {
      TextZoom.getPreferred().then(value => {
        const newValue = Math.min(1.5, value.value);
        TextZoom.set({
          value: newValue
        });
        document.documentElement.style.fontSize = `calc(13px * ${newValue})`;
        document.documentElement.style.setProperty("--text-zoom", newValue);
      });
    }
    if (!localStorage.getItem("hasBeenLaunched")) {
      document.getElementById("geolocateBtn").click();
      localStorage.setItem("hasBeenLaunched", true);
    }
    const tempLayers = LayersConfig.getTempLayers();
    if (tempLayers.length > 0) {
      const layers = tempLayers;
      let tempOnboarding = false;
      for (let i = 0; i < layers.length; i++) {
        const layer = layers[i];
        if (layer.onBoardingCfg) {
          const result = StatusPopups.getOnboardingModal(layer.id, layer.onBoardingCfg.html);
          if (result === 1) {
            tempOnboarding = true;
            break;
          }
        }
      }
      if (!tempOnboarding) {
        StatusPopups.getOnboardingModal();
      }
    } else {
      StatusPopups.getOnboardingModal();
    }

    // Pour charger un fichier partagé depuis une autre app au démarrage de l'appli
    if (Capacitor.getPlatform() === "android") {
      if (window.AndroidInterface && window.AndroidInterface.getSharedFileUrl) {
        window.dispatchEvent(new CustomEvent("sendIntentReceived", {detail: {url: window.AndroidInterface.getSharedFileUrl()}}));
      }
    }

    // Mise en place du bouton évènements
    const eventLayer = tempLayers.find((tempLayer) => tempLayer.mainScreenBtn);
    const eventButton = document.getElementById("eventMapBtn");
    if (!eventLayer) {
      eventButton.remove();
    } else {
      eventButton.classList.remove("d-none");
      eventButton.title = eventLayer.mainScreenBtn.title;
      eventButton.style.backgroundImage = `url(${eventLayer.mainScreenBtn.iconUrl})`;
      const eventMapLayerId = `${eventLayer.id}$$$${eventLayer.id}`;
      let eventButtonPending = false;
      eventButton.addEventListener("click", () => {
        // Le bouton reste inactif tant que la carte n'a pas fini d'appliquer le changement de couche
        if (eventButtonPending) {
          return;
        }
        eventButtonPending = true;
        eventButton.setAttribute("aria-disabled", "true");
        const wasDisplayed = !!Globals.map.getLayer(eventMapLayerId);
        Globals.map.once("idle", () => {
          if (!wasDisplayed && Globals.map.getLayer(eventMapLayerId) &&
            Globals.map.queryRenderedFeatures({ layers: [eventMapLayerId] }).length === 0) {
            Globals.map.flyTo({ zoom: 4, center: [2.0, 47.33] });
          }
          eventButtonPending = false;
          eventButton.removeAttribute("aria-disabled");
        });
        document.querySelector(`#${eventLayer.id}`).click();
      });
      const syncEventButtonState = () => {
        const layerElement = document.getElementById(eventLayer.id);
        eventButton.classList.toggle("active", !!layerElement && layerElement.classList.contains("selectedLayer"));
      };
      syncEventButtonState();
      Globals.manager.addEventListener("addlayer", syncEventButtonState);
      Globals.manager.addEventListener("removelayer", syncEventButtonState);
      if (eventLayer.colors) {
        document.documentElement.style.setProperty("--event-main", eventLayer.colors.main);
        document.documentElement.style.setProperty("--event-light", eventLayer.colors.light);
        document.documentElement.style.setProperty("--event-dark", eventLayer.colors.dark);
      }
    }
  });

  // Définition des icones
  Globals.myPositionIcon = document.createElement("div");
  Globals.myPositionIcon.className = "myPositionIcon";

  Globals.myPositionIconGrey = document.createElement("div");
  Globals.myPositionIconGrey.className = "myPositionIconGrey";

  Globals.searchResultIcon = document.createElement("div");
  Globals.searchResultIcon.className = "searchResultIcon";

  // Main map
  const map = new maplibregl.Map({
    container: "map",
    zoom: 5,
    center: [2.0, 47.33],
    attributionControl: false,
    maxZoom: 21,
    locale: "fr",
    maxPitch: 60,
    crossSourceCollisions: false,
    fadeDuration: 0,
  });

  // Enregistrement de la carte
  Globals.map = map;
  // Comparison maps will be initialized lazily when Compare mode is activated
  Globals.mapRLT1 = null;
  Globals.mapRLT2 = null;

  window.scroll({
    top: 0,
    left: 0,
    behavior: "smooth"
  });
  Globals.currentScrollIndex = 0;

  // Ajout des contrôles
  Controls.addControls();

  // HACK: déplacement de l'échelle hors de la div map pour qu'elle bouge librement
  var mapLibreControls = document.querySelectorAll(".maplibregl-ctrl-bottom-left")[0];
  var parent = document.getElementById("bottomButtons");
  DOM.$mapScale = mapLibreControls;
  parent.appendChild(mapLibreControls);

  // Ajout des ecouteurs des boutons de la carte
  MapButtonsListeners.addListeners();

  // Ajout des ecouteurs de la carte
  MapListeners.addListeners();

  // Ajout des recherches recentes issues du localStorage
  RecentSearch.create();

  // Ajout des sources definies dans la configuration à la carte
  // (les couches de fonds, rlt et thématiques sont pre chargées)
  // Les sources des couches tuiles vectorielles ne sont pas pré chargées
  // car on ne connait pas la liste des sources disponible dans le fichier de style.
  for (let layer in LayersConfig.baseLayerSources) {
    var source = LayersConfig.baseLayerSources[layer];
    if (source.type !== "vector") {
      map.addSource(layer, source);
    }
  }
  // RLT layer sources will be added when comparison maps are initialized
  for (let layer in LayersConfig.thematicLayerSources) {
    source = LayersConfig.thematicLayerSources[layer];
    if (source.type !== "vector") {
      map.addSource(layer, source);
    }
  }
  for (let layer in LayersConfig.tempLayerSources) {
    source = LayersConfig.tempLayerSources[layer];
    if (source.url.includes("pmtiles://")) {
      if (source.url.includes("?")) {
        source.url = source.url + "&nocachetoken=" + Date.now();
      } else {
        source.url = source.url + "?nocachetoken=" + Date.now();
      }
    }
    if (!map.getSource(layer)) {
      map.addSource(layer, source);
    }

    const imageUrl = LayersConfig.getTempLayers().filter((config) => config.id === layer)[0].iconUrl;
    // Chargement de l'image d'évènement temporaire
    map.loadImage(imageUrl).then((image) => {
      if (!map.hasImage(layer)) {
        map.addImage(layer, image.data);
      }
      // L'image d'évènement temporaire est ensuite chargée en noir et blanc pour le passage en noir et blanc via le layserSwitcher
      domUtils.convertToGreyscaleCanvas(image.data).then( (data) => {
        map.addImage(layer + "__bw", data);
      });
    });
  }

  // Ajout de la source pour le cercle de précision
  map.addSource("location-precision", {
    "type": "geojson",
    "data": {
      "type": "FeatureCollection",
      "features": []
    },
  });

  // Load all images from a folder using require.context
  const mapAssetsCtx = require.context("../map-assets/", false, /\.(png|svg|json)$/);
  loadImagesFromFolder(map, mapAssetsCtx).catch((err) => {
    console.warn("Error loading compare landmark images:", err);
  });


  // Chargement de la position précédente
  if (localStorage.getItem("lastMapLat") && localStorage.getItem("lastMapLng") && localStorage.getItem("lastMapZoom")) {
    map.setCenter([localStorage.getItem("lastMapLng"), localStorage.getItem("lastMapLat")]);
    map.setZoom(localStorage.getItem("lastMapZoom") || map.getZoom());
  }

  // Chargement des couches par defaut dans le localStorage
  // En premier lieu : on ne garde que les layers bien présents dans l'appli (peut arriver lors d'un màj si on supprime ou remplace une couche)
  const newLayersDisplayed = [];
  Globals.layersDisplayed.forEach( (layer) => {
    if (
      layer &&
      typeof layer.id === "string" &&
      (
        layer.id in LayersConfig.thematicLayerSources ||
        layer.id in LayersConfig.baseLayerSources ||
        layer.id in LayersConfig.tempLayerSources
      )
    ) {
      newLayersDisplayed.push(layer);
    }
  });
  if (!newLayersDisplayed.length) {
    newLayersDisplayed.push(
      {
        id: "PLAN.IGN.INTERACTIF$TMS",
        opacity: 100,
        visible: true,
        gray: false,
      }
    );
  }
  Globals.layersDisplayed = newLayersDisplayed;
  Globals.manager = new LayerManager({
    layers : Globals.layersDisplayed,
  });

  // INFO
  // Indicateur d'activité du Plan IGN interactif sur la carte
  // (il doit être placé après le LayerManager afin de connaitre les couches ajoputées par défaut !)
  Globals.interactivityIndicator = new InteractivityIndicator(map, {});

  // Initialisation du menu de navigation
  Globals.menu = new MenuNavigation();
  Globals.menu.show();
  // HACK: Nécessaire pour iOS qui ne met pas à jour la taille de l'écran au lancement...
  if (Capacitor.getPlatform() === "ios") {
    map.once("load", () => {
      Globals.map.resize();
    });
  }
  setTimeout(() => {
    if (!Globals.mapLoaded) {
      map.flyTo(map.getCenter());
      StatusPopups.getNetworkPopup(map);
    }
  }, 4000);

  // Pich zoom sur img overlay
  new PinchZoom(document.getElementById("imgOverlayImage"), {"draggableUnzoomed": false});
}

app();
