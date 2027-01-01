// Liquid glass for an ordinary page: its bars, menus, trays, floating buttons
// and dialogs bend the real page behind them. Content cards stay plain.
// What counts as glass on this site is listed in glass.js.
//
//   lens      each glass element gets an SVG displacement filter shaped to
//             it, used as its backdrop-filter. Only Chromium draws that;
//             elsewhere the CSS gives frosted glass with the same lit edges
//   shapes    a few flat shapes far apart behind the page, slowly turning
//   quality   the High and Low graphics setting
//
// Buttons that join, stretch and snap like drops are in glass-blobs.js.
// While it is on, <html> has the class "liquid-glass" and each element it
// shapes has data-lens.

import { startBlobs } from "./glass-blobs.js";

/* ---- graphics quality: high is liquid, low is the plain CSS glass ---- */

const QUALITY_KEY = "uwuqueens.glassQuality";
const listeners = new Set();
let quality = null;

// Returns "high" or "low". Read from storage once, then remembered.
export function getQuality() {
  if (quality) {
    return quality;
  }
  quality = "high";
  try {
    if (localStorage.getItem(QUALITY_KEY) === "low") {
      quality = "low";
    }
  } catch {
    // Storage is blocked, so stay on high.
    quality = "high";
  }
  return quality;
}

// Tells every listener what the quality now is.
function tellListeners(value) {
  listeners.forEach((listener) => {
    listener(value);
  });
}

// Saves a new choice, redraws the picker and tells the listeners.
export function setQuality(value) {
  if (value === "low") {
    quality = "low";
  } else {
    quality = "high";
  }
  try {
    localStorage.setItem(QUALITY_KEY, quality);
  } catch {
    // Storage is blocked: the choice is kept for this visit only.
  }
  renderQuality();
  tellListeners(quality);
}

// Adds a function to call whenever the quality changes.
export function onQuality(listener) {
  listeners.add(listener);
}

// Marks the chosen button. Call it again after drawing the picker in script.
export function renderQuality() {
  document.querySelectorAll("[data-glass-quality]").forEach((button) => {
    const isChosen = button.dataset.glassQuality === getQuality();
    button.classList.toggle("active", isChosen);
    button.setAttribute("aria-pressed", String(isChosen));
  });
}

// Makes the High and Low buttons work, and follows changes made in other tabs.
export function bindQuality() {
  document.addEventListener("click", (event) => {
    // Some click targets, such as the document, cannot be searched upwards.
    if (!event.target.closest) {
      return;
    }
    const picked = event.target.closest("[data-glass-quality]");
    if (picked) {
      setQuality(picked.dataset.glassQuality);
    }
  });
  addEventListener("storage", (event) => {
    if (event.key !== QUALITY_KEY) {
      return;
    }
    quality = null;
    renderQuality();
    tellListeners(getQuality());
  });
  renderQuality();
}

/* ---- the shapes: few, flat, slowly turning, in the theme's own tint ---- */

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const TILE_SIZE = 460; // CSS pixels between one shape and the next
// A hexagon, a square, a bar and a triangle. No circle: it would not seem to turn.
const SHAPES = [
  "M0-42 36-21V21L0 42-36 21V-21Z",
  "M-18-36H18A18 18 0 0 1 36-18V18A18 18 0 0 1 18 36H-18A18 18 0 0 1-36 18V-18A18 18 0 0 1-18-36Z",
  "M-36-18H36A18 18 0 0 1 36 18H-36A18 18 0 0 1-36-18Z",
  "M0-43 38 22H-38Z",
];

// Builds the one shape that belongs to a tile of the background grid.
function createShape(row, column) {
  // A number that differs from tile to tile, used to vary place, pace and angle.
  const variation = column * 7 + row * 13;
  // One to a tile, every other row half a tile along, none in line.
  let rowShift = 0.55;
  if (row % 2 === 1) {
    rowShift = 0.05;
  }
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "-60 -60 120 120");
  svg.style.left = `${(column + rowShift + ((variation * 5) % 9) / 40) * TILE_SIZE}px`;
  svg.style.top = `${(row + 0.3 + ((variation * 3) % 8) / 32) * TILE_SIZE}px`;
  // Each at its own pace and angle, every other one backwards.
  svg.style.animationDuration = `${45 + (variation % 4) * 8}s`;
  svg.style.animationDelay = `${-(variation % 12) * 4}s`;
  if (variation % 2 === 1) {
    svg.style.animationDirection = "reverse";
  }
  const path = document.createElementNS(SVG_NAMESPACE, "path");
  path.setAttribute("d", SHAPES[(column + row * 3) % 4]);
  svg.append(path);
  return svg;
}

// Puts the layer of background shapes on the page and keeps it filled.
function createShapes() {
  const layer = document.createElement("div");
  layer.className = "glass-backdrop";
  layer.setAttribute("aria-hidden", "true");
  document.documentElement.append(layer); // after body, so its sibling rules still hold
  const madeTiles = new Set();

  // Adds what a larger window needs. The CSS colours and turns them.
  function fill() {
    for (let row = 0; (row - 0.5) * TILE_SIZE < innerHeight; row++) {
      for (let column = 0; (column - 1) * TILE_SIZE < innerWidth; column++) {
        const tile = `${row},${column}`;
        if (madeTiles.has(tile)) {
          continue;
        }
        madeTiles.add(tile);
        layer.append(createShape(row, column));
      }
    }
  }
  addEventListener("resize", fill);
  fill();
}

/* ---- the lens ---- */

// Other browsers accept an SVG filter behind an element and then draw nothing.
// The pattern matches "Chrome/" followed by a version number.
const CAN_BEND = /Chrome\/\d/.test(navigator.userAgent);
const LARGE_SIZE = 150; // pixels; glass this deep and wide counts as large

let filterSheet = null; // the <svg> the filters live in
const filters = new Map(); // size and shape to { id, node }
let filterCount = 0;

// The rounded rectangle the bend map is worked out for. A bar flush with the
// screen's sides only bends along its free edge, so its other edges are
// pretended to be 200 pixels further out.
function bendShape(width, height, radius, bezel, flush) {
  let extraSides = 0;
  if (flush) {
    extraSides = 200;
  }
  let extraTop = 0;
  if (flush === "top") {
    extraTop = 200;
  }
  let extraBottom = 0;
  if (flush === "bottom") {
    extraBottom = 200;
  }
  const halfWidth = width / 2 + extraSides;
  const halfHeight = (height + extraTop + extraBottom) / 2;
  return { halfWidth, halfHeight, extraTop, radius, bezel };
}

// How the light bends at one point of the shape, measured from its middle:
// the direction straight out to the nearest edge, and how strong the bend is.
function bendAt(pointX, pointY, shape) {
  const { halfWidth, halfHeight, radius, bezel } = shape;
  // Distance to the edge of a rounded rectangle, split into its parts.
  const cornerX = Math.abs(pointX) - halfWidth + radius;
  const cornerY = Math.abs(pointY) - halfHeight + radius;
  const outsideX = Math.max(cornerX, 0);
  const outsideY = Math.max(cornerY, 0);
  const outside = Math.hypot(outsideX, outsideY);
  // How far in from the rim this pixel is: 0 at the rim, 1 past the bezel.
  const depth = Math.min(1, Math.max(0, -(Math.min(Math.max(cornerX, cornerY), 0) + outside - radius) / bezel));

  // The direction pointing straight out to the nearest edge.
  let normalX = 0;
  let normalY = 0;
  if (outside > 0) {
    normalX = (outsideX / outside) * Math.sign(pointX);
    normalY = (outsideY / outside) * Math.sign(pointY);
  } else if (cornerX > cornerY) {
    normalX = Math.sign(pointX);
  } else {
    normalY = Math.sign(pointY);
  }

  // The slope of a squircle shaped surface: steep at the rim, level inside.
  const remaining = 1 - depth;
  const bend = Math.min(1, (remaining * remaining * remaining) / Math.max(1 - remaining ** 4, 1e-3) ** 0.75 / 2.2);
  return { normalX, normalY, bend };
}

// Draws the bend map: a picture the size of the element that tells the filter
// how far to bend the light at each pixel. Red is the bend across and green the
// bend down, where 128 means none. The middle is flat and the rim bends hard.
function bendMap(width, height, radius, bezel, flush) {
  // Big maps are drawn smaller, to at most about 160000 pixels.
  const scale = Math.min(1, Math.sqrt(160000 / (width * height)));
  const canvasWidth = Math.max(1, Math.round(width * scale));
  const canvasHeight = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const context = canvas.getContext("2d");
  const image = context.createImageData(canvasWidth, canvasHeight);
  const shape = bendShape(width, height, radius, bezel, flush);

  for (let row = 0; row < canvasHeight; row++) {
    for (let column = 0; column < canvasWidth; column++) {
      // Where this pixel is, measured from the middle of the shape.
      const pointX = (column + 0.5) / scale - width / 2;
      const pointY = (row + 0.5) / scale + shape.extraTop - shape.halfHeight;
      const { normalX, normalY, bend } = bendAt(pointX, pointY, shape);

      const byteIndex = (row * canvasWidth + column) * 4;
      image.data[byteIndex] = 128 - normalX * bend * 127;
      image.data[byteIndex + 1] = 128 - normalY * bend * 127;
      image.data[byteIndex + 2] = 128;
      image.data[byteIndex + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

// Sets several attributes on an element and hands the element back.
function setAttributes(element, attributes) {
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  return element;
}

// Makes the hidden <svg> that holds all the filters, the first time it is needed.
function createFilterSheet() {
  if (filterSheet) {
    return;
  }
  filterSheet = document.createElementNS(SVG_NAMESPACE, "svg");
  filterSheet.setAttribute("aria-hidden", "true");
  filterSheet.setAttribute("width", "0");
  filterSheet.setAttribute("height", "0");
  filterSheet.style.position = "absolute";
  document.body.append(filterSheet);
}

// Returns the id of the filter for this size and shape, making it if new.
function filterFor(width, height, radius, flush) {
  const key = [width, height, radius, flush].join();
  const existing = filters.get(key);
  if (existing) {
    return existing.id;
  }
  // Thickness runs from 0 to 1 as the shorter side grows from 40 to 240 pixels.
  const thickness = Math.min(1, Math.max(0, (Math.min(width, height) - 40) / 200));
  // The bezel is the width of the curved rim.
  const bezel = Math.max(4, Math.min(Math.min(width, height) / 2, 12 + 14 * thickness));
  createFilterSheet();
  const node = document.createElementNS(SVG_NAMESPACE, "filter");
  filterCount += 1;
  const id = `lens-${filterCount}`;
  const area = { x: 0, y: 0, width: width, height: height };
  setAttributes(node, {
    id,
    ...area,
    filterUnits: "userSpaceOnUse",
    primitiveUnits: "userSpaceOnUse",
    "color-interpolation-filters": "sRGB",
  });
  // First the bend map is loaded, then the page behind is shifted by it.
  const mapImage = setAttributes(document.createElementNS(SVG_NAMESPACE, "feImage"), {
    href: bendMap(width, height, radius, bezel, flush),
    ...area,
    preserveAspectRatio: "none",
    result: "bend",
  });
  const displacement = setAttributes(document.createElementNS(SVG_NAMESPACE, "feDisplacementMap"), {
    in: "SourceGraphic",
    in2: "bend",
    scale: 34 + 40 * thickness,
    xChannelSelector: "R",
    yChannelSelector: "G",
  });
  node.append(mapImage, displacement);
  filterSheet.append(node);
  filters.set(key, { id, node });
  return id;
}

// Takes the glass off one element.
function removeLens(element) {
  element.removeAttribute("data-lens");
  element.style.removeProperty("--lens-bend");
}

// Says which edge of the screen a square cornered full width bar sits against.
// Returns "" for anything else.
function flushEdge(element, radius, width, height) {
  const box = element.getBoundingClientRect();
  if (radius !== 0 || width < innerWidth - 20) {
    return "";
  }
  if (box.top + height / 2 > innerHeight / 2) {
    return "bottom";
  }
  return "top";
}

// The words put in data-lens: "on", then "large" and "under" where they apply.
function lensWords(width, height, under) {
  const words = ["on"];
  if (width >= LARGE_SIZE && height >= LARGE_SIZE) {
    words.push("large");
  }
  if (under) {
    words.push("under");
  }
  return words.join(" ");
}

// The corner radius of an element, no more than half its width or height.
function cornerRadiusOf(element, width, height) {
  let cornerRadius = parseFloat(getComputedStyle(element).borderTopLeftRadius);
  if (Number.isNaN(cornerRadius)) {
    cornerRadius = 0;
  }
  return Math.min(cornerRadius, width / 2, height / 2);
}

// Marks an element as glass and gives it a filter of its current size.
function fitLens(element, item) {
  const width = element.offsetWidth;
  const height = element.offsetHeight;
  if (!item || !width || !height) {
    return;
  }
  element.setAttribute("data-lens", lensWords(width, height, item.under));
  if (!CAN_BEND) {
    return;
  }
  const radius = cornerRadiusOf(element, width, height);
  const flush = flushEdge(element, radius, width, height);
  item.id = filterFor(width, height, Math.round(radius), flush);
  element.style.setProperty("--lens-bend", `url(#${item.id})`);
}

// Every element on the page that the list names, with its under setting.
function listedElements(list) {
  const found = new Map();
  for (const entry of list) {
    let spec = entry;
    if (typeof entry === "string") {
      spec = { select: entry };
    }
    const { select, under = false } = spec;
    document.querySelectorAll(select).forEach((element) => {
      found.set(element, under);
    });
  }
  return found;
}

// Finds which elements are glass now, dropping the gone and adding the new.
function rescanLenses(list, items, sizes) {
  const found = listedElements(list);
  for (const element of items.keys()) {
    if (found.has(element)) {
      continue;
    }
    items.delete(element);
    sizes.unobserve(element);
    removeLens(element);
  }
  for (const [element, under] of found) {
    if (items.has(element)) {
      continue;
    }
    items.set(element, { under, id: "" });
    sizes.observe(element); // calls back at once, which fits it
  }
}

// Once there are many filters, removes the ones no element uses.
function pruneFilters(items) {
  if (filters.size <= 80) {
    return;
  }
  const used = new Set([...items.values()].map((item) => {
    return item.id;
  }));
  for (const [key, filter] of filters) {
    if (!used.has(filter.id)) {
      filter.node.remove();
      filters.delete(key);
    }
  }
}

// Calls back when elements (node type 1) are added to or removed from the page.
function watchElements(onChange) {
  new MutationObserver((changes) => {
    const elementsChanged = changes.some((change) => {
      return [...change.addedNodes, ...change.removedNodes].some((node) => {
        return node.nodeType === 1;
      });
    });
    if (elementsChanged) {
      onChange();
    }
  }).observe(document.body, { childList: true, subtree: true });
}

// Fits the glass to every waiting element, then forgets them.
function fitWaiting(waiting, items) {
  waiting.forEach((element) => {
    fitLens(element, items.get(element));
  });
  waiting.clear();
}

// Watches the page for the listed elements and keeps each one's glass fitted.
// Returns a function that turns all of it on or off.
function createLens(list) {
  const items = new Map(); // element to { under, id }
  const waiting = new Set(); // elements whose glass needs fitting
  let queuedFrame = 0;
  let needsRescan = true;
  let isOn = false;

  // Asks for one round of work on the next frame.
  function queue() {
    if (!queuedFrame) {
      queuedFrame = requestAnimationFrame(work);
    }
  }

  const sizes = new ResizeObserver((entries) => {
    entries.forEach((entry) => {
      waiting.add(entry.target);
    });
    queue();
  });

  // One round of work: rescan if needed, fit what waits, tidy the filters.
  function work() {
    queuedFrame = 0;
    if (!isOn) {
      return;
    }
    if (needsRescan) {
      needsRescan = false;
      rescanLenses(list, items, sizes);
    }
    fitWaiting(waiting, items);
    pruneFilters(items);
  }

  watchElements(() => {
    needsRescan = true;
    queue();
  });

  return (wanted) => {
    isOn = wanted;
    items.forEach((item, element) => {
      if (isOn) {
        waiting.add(element);
      } else {
        removeLens(element);
      }
    });
    needsRescan = true;
    queue();
  };
}

/* ---- starting it ---- */

// Adds one gap between frames to the measure of how slow drawing has been.
function addFrameGap(meter, gap) {
  // Gaps of a second or more are pauses, not slow drawing.
  if (gap >= 1000) {
    return;
  }
  meter.averageGap += (gap - meter.averageGap) * 0.05;
  if (meter.averageGap > 40) {
    meter.slowFor += gap;
  } else {
    meter.slowFor = 0;
  }
}

// Notices a slow device: two seconds of scrolling under about 25 frames a
// second. Calls onSlow then. reset() forgets it, so that it is tried again.
function createSpeedMeter(onSlow) {
  let isSlowDevice = false;
  let lastFrameTime = 0;
  // Smoothed milliseconds between frames, and how long that has been slow.
  const meter = { averageGap: 0, slowFor: 0 };
  let measureUntil = 0;
  let timingFrame = 0;

  // Measures one frame while the page is scrolling.
  function measureFrame(now) {
    let gap = 16;
    if (lastFrameTime) {
      gap = now - lastFrameTime;
    }
    lastFrameTime = now;
    addFrameGap(meter, gap);
    if (meter.slowFor > 2000) {
      isSlowDevice = true;
      onSlow();
    }
    if (now < measureUntil && !isSlowDevice) {
      timingFrame = requestAnimationFrame(measureFrame);
    } else {
      timingFrame = 0;
    }
  }

  // Each scroll keeps the measuring going for another 200 milliseconds.
  addEventListener("scroll", () => {
    if (isSlowDevice || !document.documentElement.classList.contains("liquid-glass")) {
      return;
    }
    measureUntil = performance.now() + 200;
    if (!timingFrame) {
      lastFrameTime = 0;
      timingFrame = requestAnimationFrame(measureFrame);
    }
  }, { passive: true, capture: true });

  return {
    isSlow() {
      return isSlowDevice;
    },
    reset() {
      isSlowDevice = false;
      meter.averageGap = 0;
      meter.slowFor = 0;
    },
  };
}

// lens    selectors of what is glass, or { select, under: true } for a bar
//         that has menus inside it
// shapes  false for a page with a background of its own
// chosen  for an app with a quality setting of its own: { get, on }
export function startGlass({ lens, shapes = true, chosen = null }) {
  // Settings of the device that ask for no see-through surfaces.
  const clearerSettings = [
    matchMedia("(prefers-reduced-transparency: reduce)"),
    matchMedia("(forced-colors: active)"),
  ];
  const setLens = createLens(lens);
  let readQuality = getQuality;
  if (chosen && chosen.get) {
    readQuality = chosen.get;
  }
  let shapesDrawn = false;
  const speedMeter = createSpeedMeter(follow);

  // Turns the liquid glass on or off to match the settings.
  function follow() {
    const askedForClearer = clearerSettings.some((setting) => {
      return setting.matches;
    });
    const isOn = readQuality() !== "low" && !speedMeter.isSlow() && !askedForClearer;
    if (isOn && shapes && !shapesDrawn) {
      shapesDrawn = true;
      createShapes();
    }
    document.documentElement.classList.toggle("liquid-glass", isOn);
    setLens(isOn);
  }

  // A new choice of quality forgets that the device was slow.
  function qualityChanged() {
    speedMeter.reset();
    follow();
  }
  if (chosen) {
    chosen.on(qualityChanged);
  } else {
    bindQuality();
    onQuality(qualityChanged);
  }
  clearerSettings.forEach((setting) => {
    setting.addEventListener("change", follow);
  });
  follow();
  startBlobs();
}
