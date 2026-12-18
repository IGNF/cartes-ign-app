/**
 * Copyright (c) Institut national de l'information géographique et forestière
 *
 * This program and the accompanying materials are made available under the terms of the GPL License, Version 3.0.
 */

/**
 * Loads all images from a folder and adds them to the map sprite
 * @param {maplibregl.Map} map - The map instance
 * @param {Function} requireContext - The webpack require.context function
 * @param {Object} options - Options for image loading
 * @param {string} options.imageNamePrefix - Optional prefix to add to image names (default: empty string)
 * @param {Array<string>} options.fileExtensions - File extensions to load (default: ['.png', '.svg'])
 * @returns {Promise<void>} - Resolves when all images are loaded
 */
export async function loadImagesFromFolder(map, requireContext, options = {}) {
  const {
    imageNamePrefix = "",
    fileExtensions = [".png", ".svg"]
  } = options;

  const keys = requireContext.keys();
  const promises = [];

  for (const key of keys) {
    // Check if the file has a supported extension
    const hasValidExtension = fileExtensions.some(ext => key.endsWith(ext));
    if (!hasValidExtension) continue;

    // Extract the filename without extension
    const filename = key.split("/").pop().split(".")[0];
    const imageName = imageNamePrefix ? `${imageNamePrefix}-${filename}` : filename;
    const imageUrl = requireContext(key);

    // Look for a matching JSON file
    const jsonKey = key.replace(/\.[^.]+$/, ".json");
    let imageOptions = {};
    if (keys.includes(jsonKey)) {
      try {
        const jsonModule = requireContext(jsonKey);

        // Handle different bundler outputs
        imageOptions =
          jsonModule?.default ??
          jsonModule ??
          {};
      } catch (err) {
        console.warn(`Failed to load options for "${imageName}":`, err);
      }
    }

    // Load and add the image to the map
    const imagePromise = key.endsWith(".svg")
      ? new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error(`Failed to load SVG image: ${imageUrl}`));
        image.src = imageUrl;
      })
      : map.loadImage(imageUrl).then((image) => image.data);
    const promise = imagePromise.then((image) => {
      map.addImage(imageName, image, imageOptions);
    }).catch((err) => {
      console.warn(`Failed to load image "${imageName}":`, err);
    });

    promises.push(promise);
  }

  await Promise.all(promises);
}
