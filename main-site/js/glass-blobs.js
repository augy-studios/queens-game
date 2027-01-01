// Buttons that behave like drops of liquid: close together they join by a
// curved neck, and pulled apart the neck stretches, snaps, and both spring back.
// Only while something is opened, pressed or chosen: at rest every button is
// its own plain self, and nothing ripples.
//
//   trays     an edge tray's buttons pour out of its tab, and back in
//   presses   a pressed button swells, follows the finger a little, and
//             joins the neighbour it is pushed towards
//   pickers   the highlight leaves as a drop and lands on the new choice
//
// The joined shape is drawn by the container's ::before, clipped to the
// outline worked out here. See "drops" in liquid-glass.css.
//
// A "drop" is a rounded rectangle: x and y of its middle, width, height and
// corner radius.

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const root = document.documentElement;

// True when the drops may play: liquid glass is on and motion is welcome.
function isGlassReady() {
  return root.classList.contains("liquid-glass") && !reducedMotion.matches;
}

const BULGE_ROOM = 28; // pixels the drops may bulge past their container
const JOIN_REACH = 30; // drops closer than half of this join
const MAXIMUM_PULL = 11; // the furthest a pressed button follows the finger

const BUTTON_SELECTOR = "button, a[href], [role=button], [role=radio]";
const PICKER_SELECTOR = ".mode-toggle, .segmented, [role=radiogroup]";
const CHOSEN_SELECTOR = ".active, .selected, [aria-pressed=true], [aria-checked=true], [aria-selected=true]";

/* ---- the outline round a set of drops ---- */

// How far a point is from the edge of a drop. Negative means inside it.
function distanceToDrop(drop, x, y) {
  const radius = Math.min(drop.radius, drop.width / 2, drop.height / 2);
  const cornerX = Math.abs(x - drop.x) - drop.width / 2 + radius;
  const cornerY = Math.abs(y - drop.y) - drop.height / 2 + radius;
  return Math.hypot(Math.max(cornerX, 0), Math.max(cornerY, 0)) + Math.min(Math.max(cornerX, cornerY), 0) - radius;
}

// Marching squares: a grid cell has four corners, each inside or outside.
// Inside corners add up to a case number (1 top left, 2 top right, 4 bottom
// right, 8 bottom left). For each case this lists the sides (0 top, 1 right,
// 2 bottom, 3 left) where the outline enters and then leaves the cell.
const CELL_SIDES = [
  [], [3, 0], [0, 1], [3, 1], [1, 2], [3, 0, 1, 2], [0, 2], [3, 2],
  [2, 3], [2, 0], [0, 1, 2, 3], [2, 1], [1, 3], [1, 0], [0, 3], [],
];

// The distance from a point to all the drops blended together. Drops nearer
// to each other than "reach" pull the value down, which makes the curved neck.
function blendedDistance(drops, reach, x, y) {
  let nearest = 1e3;
  for (const drop of drops) {
    const next = distanceToDrop(drop, x, y);
    let blend = 0;
    if (reach > 0.5) {
      blend = Math.max(reach - Math.abs(nearest - next), 0) / reach;
    }
    nearest = Math.min(nearest, next) - (blend * blend * reach) / 4;
  }
  return nearest;
}

// Works out the blended distance at every point of a grid over the area.
function distanceGrid(drops, reach, width, height, spacing) {
  const columnCount = Math.ceil(width / spacing) + 1;
  const rowCount = Math.ceil(height / spacing) + 1;
  const values = new Float32Array(columnCount * rowCount);
  for (let row = 0; row < rowCount; row++) {
    for (let column = 0; column < columnCount; column++) {
      let value = blendedDistance(drops, reach, column * spacing, row * spacing);
      // The outer ring stays outside, so every outline closes.
      if (row === 0 || column === 0 || column >= columnCount - 1 || row >= rowCount - 1) {
        value = Math.max(value, 0.01);
      }
      values[row * columnCount + column] = value;
    }
  }
  return { values, columnCount, rowCount, spacing };
}

// How far along a cell side (0 to 1) the outline crosses it.
function crossing(level, startValue, endValue) {
  let difference = endValue - startValue;
  if (!difference) {
    difference = 1e-6;
  }
  return (level - startValue) / difference;
}

// Where on the grid the outline crosses one side of the cell at column, row.
function crossingPoint(side, column, row, corners, level) {
  const { topLeft, topRight, bottomRight, bottomLeft } = corners;
  if (side === 0) {
    return { x: column + crossing(level, topLeft, topRight), y: row };
  }
  if (side === 1) {
    return { x: column + 1, y: row + crossing(level, topRight, bottomRight) };
  }
  if (side === 2) {
    return { x: column + crossing(level, bottomLeft, bottomRight), y: row + 1 };
  }
  return { x: column, y: row + crossing(level, topLeft, bottomLeft) };
}

// Joins the crossing points end to end into closed SVG path loops.
function joinLoops(nextPoint, pointText) {
  let path = "";
  while (nextPoint.size) {
    const [start] = nextPoint.keys();
    let here = start;
    let line = "";
    while (nextPoint.has(here)) {
      if (line) {
        line += "L";
      } else {
        line += "M";
      }
      line += pointText.get(here);
      const following = nextPoint.get(here);
      nextPoint.delete(here);
      here = following;
    }
    path += `${line}Z`;
  }
  return path;
}

// Traces the line where the grid's value equals "level", as SVG path data.
function outline({ values, columnCount, rowCount, spacing }, level) {
  const nextPoint = new Map(); // side id to the side id the line goes to
  const pointText = new Map(); // side id to its "x y" text
  for (let row = 0; row < rowCount - 1; row++) {
    for (let column = 0; column < columnCount - 1; column++) {
      const index = row * columnCount + column;
      const corners = {
        topLeft: values[index],
        topRight: values[index + 1],
        bottomRight: values[index + columnCount + 1],
        bottomLeft: values[index + columnCount],
      };
      let caseNumber = 0;
      if (corners.topLeft < level) {
        caseNumber += 1;
      }
      if (corners.topRight < level) {
        caseNumber += 2;
      }
      if (corners.bottomRight < level) {
        caseNumber += 4;
      }
      if (corners.bottomLeft < level) {
        caseNumber += 8;
      }
      const sides = CELL_SIDES[caseNumber];
      if (!sides.length) {
        continue;
      }
      // One id for each side, shared with the neighbouring cell. Even numbers
      // are flat sides and odd numbers are upright sides.
      const sideIds = [index * 2, (index + 1) * 2 + 1, (index + columnCount) * 2, index * 2 + 1];
      for (let pair = 0; pair < sides.length; pair += 2) {
        for (const side of [sides[pair], sides[pair + 1]]) {
          if (pointText.has(sideIds[side])) {
            continue;
          }
          const point = crossingPoint(side, column, row, corners, level);
          pointText.set(sideIds[side], `${(point.x * spacing).toFixed(1)} ${(point.y * spacing).toFixed(1)}`);
        }
        nextPoint.set(sideIds[sides[pair]], sideIds[sides[pair + 1]]);
      }
    }
  }
  return joinLoops(nextPoint, pointText);
}

/* ---- springs ---- */

// A value that moves towards "to" as if pulled by a spring. "stiffness" is the
// strength of the pull and "damping" is how quickly the bouncing dies down.
function createSpring(value, stiffness = 380) {
  return { value: value, to: value, speed: 0, stiffness, damping: 0.5 };
}

// Gives a spring a new target. The further it has to go, the more it is held
// back, so that nothing overshoots by more than about "overshoot".
function aim(spring, to, overshoot = 7) {
  const travel = Math.abs(to - spring.value);
  // The usual formula for the damping that gives a chosen overshoot.
  const logarithm = Math.log(Math.min(0.35, overshoot / Math.max(travel, 1)));
  spring.to = to;
  spring.damping = Math.min(0.9, -logarithm / Math.sqrt(Math.PI ** 2 + logarithm * logarithm));
}

// Moves a spring forward in time, in slices of at most 8 milliseconds.
function stepSpring(spring, seconds) {
  const sliceCount = Math.max(4, Math.ceil(seconds / 0.008));
  for (let slice = 0; slice < sliceCount; slice++) {
    const sliceSeconds = seconds / sliceCount;
    // Pull towards the target, less the drag that slows it down.
    const pull = (spring.to - spring.value) * spring.stiffness;
    const drag = spring.speed * 2 * spring.damping * Math.sqrt(spring.stiffness);
    spring.speed += (pull - drag) * sliceSeconds;
    spring.value += spring.speed * sliceSeconds;
  }
}

// True when a spring is close to its target and hardly moving.
function isResting(spring, closeness) {
  return Math.abs(spring.to - spring.value) < closeness && Math.abs(spring.speed) < closeness * 12;
}

/* ---- one container's drops, while they move ---- */

// A "scene" is one running animation: frame(seconds) returns false when it is
// done, and end() puts everything back.
const playingScenes = new Map(); // container to the scene playing in it
let tickingFrame = 0;
let lastTickTime = 0;

// Draws the next frame of every scene.
function tick(now) {
  const seconds = Math.min(0.1, Math.max(0.004, (now - lastTickTime) / 1000));
  lastTickTime = now;
  for (const [container, scene] of playingScenes) {
    if (!container.isConnected || !isGlassReady() || scene.frame(seconds) === false) {
      scene.end();
    }
  }
  if (playingScenes.size) {
    tickingFrame = requestAnimationFrame(tick);
  } else {
    tickingFrame = 0;
  }
}

// Ends the scene playing in a container, if there is one.
function endScene(container) {
  const scene = playingScenes.get(container);
  if (scene) {
    scene.end();
  }
}

// Starts a scene in a container, replacing any other.
function play(container, scene) {
  endScene(container);
  playingScenes.set(container, scene);
  if (!tickingFrame) {
    lastTickTime = performance.now();
    tickingFrame = requestAnimationFrame(tick);
  }
}

// Reading a size makes the browser apply pending style changes right away.
function applyStyleNow(element) {
  return element.offsetWidth;
}

// Gets the container and its buttons ready to wear the joined shape.
function wearShape(container, kind, members, fill, plainMember) {
  if (getComputedStyle(container).position === "static") {
    container.style.position = "relative";
  }
  container.style.isolation = "isolate";
  const paints = members.map((member) => {
    return getComputedStyle(member).backgroundColor;
  });
  let shapeFill = fill;
  if (!shapeFill) {
    shapeFill = paints[0];
  }
  container.style.setProperty("--drop-fill", shapeFill);
  members.forEach((member, index) => {
    // A button with a colour of its own keeps it, on top of the joined shape.
    let role = "";
    if (member === plainMember) {
      role = "keep";
    } else if (kind === "glass" && paints[index] !== paints[0]) {
      role = "own";
    }
    member.setAttribute("data-drop", role);
  });
}

// Draws the outline of the drops as the container's clip path.
function drawShape(container, kind, drops, reach, width, height) {
  const shifted = drops.map((drop) => {
    return { ...drop, x: drop.x + BULGE_ROOM, y: drop.y + BULGE_ROOM };
  });
  // A coarser grid for a big area, to keep it quick.
  let spacing = 3;
  if (width * height > 60000) {
    spacing = 4;
  }
  const grid = distanceGrid(shifted, reach, width + BULGE_ROOM * 2, height + BULGE_ROOM * 2, spacing);
  const whole = outline(grid, 0);
  let shapePath = "inset(50%)";
  if (whole) {
    shapePath = `path("${whole}")`;
  }
  container.style.setProperty("--drop-path", shapePath);
  if (kind === "glass") {
    // The rim is the ring between the outline and a line just inside it.
    let rimPath = "inset(50%)";
    if (whole) {
      rimPath = `path(evenodd, "${whole}${outline(grid, -1.3)}")`;
    }
    container.style.setProperty("--drop-rim", rimPath);
  }
}

// Turns on the container's joined shape. kind: "glass" or "fill". A shape
// over a full-screen canvas is joined by another script, so "move" only.
function dress(container, kind, members, fill, plainMember) {
  const styleBefore = { position: container.style.position, isolation: container.style.isolation };
  if (kind !== "move") {
    wearShape(container, kind, members, fill, plainMember);
  }
  container.setAttribute("data-drops", kind);
  return {
    // Shows the drops where they are now.
    draw(drops, reach, width, height) {
      if (kind === "move") {
        container.setAttribute("data-drop-reach", reach.toFixed(1));
        return;
      }
      drawShape(container, kind, drops, reach, width, height);
    },
    // Back to the buttons' own looks at once; only their shadows fade in.
    off() {
      members.forEach((member) => {
        member.style.transition = "none";
      });
      applyStyleNow(container);
      members.forEach((member) => {
        member.style.transition = "box-shadow 0.25s";
      });
      const fadeTransition = members[0].style.transition; // as this browser writes it
      setTimeout(() => {
        members.forEach((member) => {
          if (member.style.transition === fadeTransition) {
            member.style.transition = "";
          }
        });
      }, 280);
      container.removeAttribute("data-drops");
      container.removeAttribute("data-drop-reach");
      members.forEach((member) => {
        member.removeAttribute("data-drop");
      });
      for (const property of ["--drop-path", "--drop-rim", "--drop-fill"]) {
        container.style.removeProperty(property);
      }
      Object.assign(container.style, styleBefore);
    },
  };
}

// Where an element sits in its container with nothing moving it, as a drop.
function restingDrop(element, container) {
  const outer = container.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  let radius = parseFloat(getComputedStyle(element).borderTopLeftRadius);
  if (Number.isNaN(radius)) {
    radius = 0;
  }
  return {
    x: box.left - outer.left - container.clientLeft + box.width / 2,
    y: box.top - outer.top - container.clientTop + box.height / 2,
    width: box.width,
    height: box.height,
    radius: radius,
  };
}

// True when the element takes up room on the page.
function isShown(element) {
  return element.offsetWidth > 0 && element.offsetHeight > 0;
}

// Which sort of surface a button is: canvas glass, lens glass or plain fill.
function kindOf(element) {
  if (element.hasAttribute("data-lg")) {
    return "move";
  }
  if (element.hasAttribute("data-lens")) {
    return "glass";
  }
  return "fill";
}

// True for a fully see-through colour. The pattern matches the word
// "transparent", or a colour ending in ", 0)" or "/ 0)" (no opacity).
function isSeeThrough(color) {
  return /^transparent$|, 0\)$|\/ 0\)$/.test(color);
}

// True when the element draws something with ::before or ::after.
function usesPseudoElements(element) {
  return ["::before", "::after"].some((pseudo) => {
    // The pattern matches a content value that draws nothing.
    return !/^(none|normal)$/.test(getComputedStyle(element, pseudo).content);
  });
}

// True when an absolute element is placed against something above the container.
function isHungFromOutside(element, container) {
  if (getComputedStyle(element).position !== "absolute") {
    return false;
  }
  let ancestor = element.parentElement;
  while (ancestor !== container && getComputedStyle(ancestor).position === "static") {
    ancestor = ancestor.parentElement;
  }
  // Reaching the container means nothing in between holds the element.
  return ancestor === container;
}

// True where the joined shape would get in the way: the container already
// draws something with ::before or ::after, or making it positioned would
// move a menu that hangs from something further out.
function isTaken(container, kind) {
  if (kind === "move") {
    return false;
  }
  if (usesPseudoElements(container)) {
    return true;
  }
  if (getComputedStyle(container).position !== "static") {
    return false;
  }
  const descendants = container.querySelectorAll("*");
  // Very large containers are left alone without checking each element.
  if (descendants.length > 300) {
    return true;
  }
  return [...descendants].some((element) => {
    return isHungFromOutside(element, container);
  });
}

/* ---- trays ---- */

// The wrappers between the buttons and the tray. They hold still.
function buttonGroups(tray, buttons) {
  const groups = new Set();
  for (const button of buttons) {
    let ancestor = button.parentElement;
    while (ancestor !== tray && !ancestor.matches(".tray-buttons")) {
      groups.add(ancestor);
      ancestor = ancestor.parentElement;
    }
  }
  return groups;
}

// Where a closed tray's buttons hide: the tab at the screen's edge, and the
// other buttons just inside it. "home" is where the tab rests when open.
function trayHidingPlaces(tray, home) {
  const box = tray.getBoundingClientRect();
  const isOnRight = box.left + box.width / 2 > innerWidth / 2;
  // The screen's edge, measured from the tray, and where things hide there.
  let edge = -box.left;
  let tuckedX = home.width / 2;
  let insideX = -6;
  if (isOnRight) {
    edge = innerWidth - box.left;
    tuckedX = -home.width / 2;
    insideX = 6;
  }
  return {
    tucked: { x: edge + tuckedX, y: home.y },
    inside: { x: edge + insideX, y: home.y },
  };
}

// Where one tray button starts and where it is going, with its size at each.
// The tab keeps its full size. The others shrink away when the tray closes.
function trayJourney(rest, isTab, open, hidingPlaces) {
  let shut = hidingPlaces.inside;
  if (isTab) {
    shut = hidingPlaces.tucked;
  }
  const openPlace = { x: rest.x, y: rest.y, scale: 1 };
  if (open) {
    let startScale = 0.45;
    if (isTab) {
      startScale = 1;
    }
    return { from: { ...shut, scale: startScale }, to: openPlace };
  }
  let endScale = 0;
  if (isTab) {
    endScale = 1;
  }
  return { from: openPlace, to: { ...shut, scale: endScale } };
}

// Seconds before a button sets off, so they leave one after another.
function trayDelay(index, open) {
  if (index === 0) {
    if (open) {
      return 0;
    }
    return 0.07;
  }
  if (open) {
    return 0.03 + (index - 1) * 0.022;
  }
  return (index - 1) * 0.012;
}

// Gives each button of a tray its springs, its start, its target and its delay.
function trayDrops(tray, members, previousPlaces, open) {
  const rests = members.map((member) => {
    return restingDrop(member, tray);
  });
  const hidingPlaces = trayHidingPlaces(tray, rests[0]);

  return rests.map((rest, index) => {
    const isTab = index === 0;
    const journey = trayJourney(rest, isTab, open, hidingPlaces);
    let from = journey.from;
    // A tray turned round halfway carries on from where it was.
    if (previousPlaces && previousPlaces[index]) {
      from = previousPlaces[index];
    }
    let stiffness = 300;
    if (isTab) {
      stiffness = 380;
    }
    return {
      rest,
      element: members[index],
      x: createSpring(from.x, stiffness),
      y: createSpring(from.y, 300),
      scale: createSpring(from.scale, 300),
      to: journey.to,
      wait: trayDelay(index, open),
      sent: false,
    };
  });
}

// The drop to draw for one moving tray button, stretched along its way.
function stretchedDrop(mover) {
  const across = Math.min(0.35, Math.abs(mover.x.speed) / 2600);
  const down = Math.min(0.35, Math.abs(mover.y.speed) / 2600);
  const scale = mover.scale.value;
  return {
    x: mover.x.value,
    y: mover.y.value,
    radius: mover.rest.radius * scale,
    width: mover.rest.width * scale * (1 + across - down * 0.6),
    height: mover.rest.height * scale * (1 + down - across * 0.6),
  };
}

// Moves one tray button along. Returns true while it is still on its way.
function advanceMover(mover, seconds, age) {
  if (age < mover.wait) {
    return true;
  }
  if (!mover.sent) {
    mover.sent = true;
    aim(mover.x, mover.to.x, 5);
    aim(mover.y, mover.to.y, 7);
    aim(mover.scale, mover.to.scale, 0.08);
  }
  stepSpring(mover.x, seconds);
  stepSpring(mover.y, seconds);
  stepSpring(mover.scale, seconds);
  return !isResting(mover.x, 0.4) || !isResting(mover.y, 0.4) || !isResting(mover.scale, 0.01);
}

// Stops whatever the tray is doing. Returns where its buttons were if they
// were already pouring, so a new pour can carry on from there.
function takeOverTray(tray) {
  let previousPlaces = null;
  const previousScene = playingScenes.get(tray);
  if (previousScene && previousScene.places) {
    previousPlaces = previousScene.places();
  }
  endScene(tray);
  tray.style.transition = "none";
  tray.style.transform = "none";
  return previousPlaces;
}

// Holds elements open and still, so they can be measured and moved by springs.
function holdStill(elements) {
  elements.forEach((element) => {
    Object.assign(element.style, { transition: "none", translate: "none", scale: "none", opacity: "1" });
  });
}

// Puts the buttons and the joined shape where the springs are now.
function placeMovers(movers, look, reach, box) {
  for (const mover of movers) {
    const shiftX = (mover.x.value - mover.rest.x).toFixed(2);
    const shiftY = (mover.y.value - mover.rest.y).toFixed(2);
    mover.element.style.translate = `${shiftX}px ${shiftY}px`;
    mover.element.style.scale = mover.scale.value.toFixed(3);
    // All but the tab fade in as they grow.
    if (mover !== movers[0]) {
      mover.element.style.opacity = Math.max(0, Math.min(1, (mover.scale.value - 0.5) * 2.4)).toFixed(2);
    }
  }
  const visible = movers.filter((mover) => {
    return mover.scale.value > 0.05;
  });
  look.draw(visible.map(stretchedDrop), reach, box.width, box.height);
}

// How far the buttons still reach for each other. The necks thin out once
// they have had their stretch, and snap.
function trayReach(age, open) {
  let holdSeconds = 0.3;
  let thinningSeconds = 0.2;
  if (open) {
    holdSeconds = 0.2;
    thinningSeconds = 0.42;
  }
  const slack = Math.max(0, 1 - Math.max(0, age - holdSeconds) / thinningSeconds);
  return JOIN_REACH * slack;
}

// Takes every trace of the animation off a tray and its buttons.
function restoreTray(tray, groups, members) {
  tray.style.removeProperty("transform");
  [...groups, ...members].forEach((element) => {
    element.style.removeProperty("translate");
    element.style.removeProperty("scale");
    element.style.removeProperty("opacity");
  });
  applyStyleNow(tray); // lands on the tray's own CSS with no transition
  [tray, ...groups].forEach((element) => {
    element.style.removeProperty("transition");
  });
}

// Runs the springs of a pouring tray until its buttons have settled.
function playTray(tray, open, movers, look, groups, members, box) {
  let age = 0;
  let reach = JOIN_REACH;
  play(tray, {
    // Where every button is now, for a tray that is turned round halfway.
    places() {
      return movers.map((mover) => {
        return { x: mover.x.value, y: mover.y.value, scale: mover.scale.value };
      });
    },
    frame(seconds) {
      age += seconds;
      let moving = false;
      for (const mover of movers) {
        if (advanceMover(mover, seconds, age)) {
          moving = true;
        }
      }
      reach = trayReach(age, open);
      placeMovers(movers, look, reach, box);
      return (moving || reach > 0.5) && age < 1.6;
    },
    end() {
      playingScenes.delete(tray);
      look.off();
      restoreTray(tray, groups, members);
    },
  });
  placeMovers(movers, look, reach, box);
}

// Animates a tray opening or closing as drops.
function pour(tray, open) {
  const tab = tray.querySelector(".tray-tab");
  const buttons = [...tray.querySelectorAll(".tray-buttons :is(button, a)")].filter(isShown);
  if (!tab || !isShown(tab) || !buttons.length) {
    return;
  }
  if (!playingScenes.has(tray) && isTaken(tray, kindOf(tab))) {
    return;
  }
  // Measured open and still, whatever the tray's own CSS is halfway through.
  const members = [tab, ...buttons];
  const previousPlaces = takeOverTray(tray);
  // Buttons in a group of their own: the group holds still, and they move.
  const groups = buttonGroups(tray, buttons);
  holdStill([...groups, ...members]);
  const box = tray.getBoundingClientRect();

  const look = dress(tray, kindOf(tab), members);
  const movers = trayDrops(tray, members, previousPlaces, open);
  playTray(tray, open, movers, look, groups, members, box);
}

// Pours a tray whenever its "collapsed" class is added or removed.
function watchTrays() {
  document.querySelectorAll(".tray").forEach((tray) => {
    let isShut = tray.classList.contains("collapsed");
    new MutationObserver(() => {
      const shutNow = tray.classList.contains("collapsed");
      if (shutNow === isShut) {
        return;
      }
      isShut = shutNow;
      if (isGlassReady() && !root.classList.contains("tray-start-collapsed")) {
        pour(tray, !shutNow);
      }
    }).observe(tray, { attributes: true, attributeFilter: ["class"] });
  });
}

/* ---- presses ---- */

// Small buttons side by side: in a tray, a bar, or floating as glass.
// Returns the pressed button's group, or null if it has none.
function groupOf(element) {
  if (element.closest(PICKER_SELECTOR) || !element.closest(".tray, header, nav, .topbar, [data-lens], [data-lg]")) {
    return null;
  }
  if (element.closest("dialog, [role=dialog], .modal")) {
    return null;
  }
  const tray = element.closest(".tray");
  let container = tray;
  let candidateSelector = ".tray-tab, .tray-buttons :is(button, a)";
  if (!tray) {
    container = element.parentElement;
    candidateSelector = `:scope > :is(${BUTTON_SELECTOR})`;
  }
  const kind = kindOf(element);
  const paint = getComputedStyle(element).backgroundColor;
  if (kind === "fill" && isSeeThrough(paint)) {
    return null;
  }
  // Only small buttons of the same sort can join.
  const list = [...container.querySelectorAll(candidateSelector)].filter((button) => {
    if (!isShown(button) || button.offsetHeight > 70 || button.offsetWidth > 260 || kindOf(button) !== kind) {
      return false;
    }
    const style = getComputedStyle(button);
    // Put on a layer of its own by the site: leave its stacking alone.
    if (style.zIndex !== "auto" && style.position !== "static") {
      return false;
    }
    return kind !== "fill" || style.backgroundColor === paint;
  });
  if (list.length > 1 && list.includes(element) && !isTaken(container, kind)) {
    return { container, kind, list, paint };
  }
  return null;
}

// Softens a finger's movement so it can never exceed MAXIMUM_PULL.
function softenPull(distance) {
  return MAXIMUM_PULL * Math.tanh(distance / 42);
}

// Follows the finger that pressed a button until it lets go. "held" is updated
// as it happens. Returns a function that stops listening.
function followPointer(downEvent, springs, held) {
  // The button follows the finger a little.
  function handleMove(event) {
    if (event.pointerId !== downEvent.pointerId) {
      return;
    }
    aim(springs.shiftX, softenPull(event.clientX - downEvent.clientX), 4);
    aim(springs.shiftY, softenPull(event.clientY - downEvent.clientY), 4);
  }
  // Letting go sends everything back.
  function handleRelease(event) {
    if (event.pointerId !== downEvent.pointerId || !held.isHeld) {
      return;
    }
    held.isHeld = false;
    held.sinceSeconds = 0;
    aim(springs.shiftX, 0, 4);
    aim(springs.shiftY, 0, 4);
    aim(springs.swell, 1, 0.06);
    stopListening();
  }
  // Stops a link from being picked up and dragged instead.
  function blockDrag(event) {
    event.preventDefault();
  }
  // Removes the listeners added for this press.
  function stopListening() {
    removeEventListener("pointermove", handleMove, true);
    removeEventListener("pointerup", handleRelease, true);
    removeEventListener("pointercancel", handleRelease, true);
    removeEventListener("dragstart", blockDrag, true);
  }
  addEventListener("pointermove", handleMove, true);
  addEventListener("pointerup", handleRelease, true);
  addEventListener("pointercancel", handleRelease, true);
  addEventListener("dragstart", blockDrag, true);
  return stopListening;
}

// The drops of a group, with the pressed one moved and swollen.
function pressedDrops(rests, pressedIndex, springs) {
  const { shiftX, shiftY, swell } = springs;
  return rests.map((rest, index) => {
    if (index !== pressedIndex) {
      return rest;
    }
    return {
      ...rest,
      x: rest.x + shiftX.value,
      y: rest.y + shiftY.value,
      width: rest.width * swell.value,
      height: rest.height * swell.value,
      radius: rest.radius * swell.value,
    };
  });
}

// True while any of a press's springs is still on the move.
function isPressMoving(springs) {
  return !isResting(springs.shiftX, 0.3) || !isResting(springs.shiftY, 0.3) || !isResting(springs.swell, 0.008);
}

// Runs the springs of a pressed button until it is let go and has settled.
function playPress(pressed, look, springs, held, stopListening) {
  const { element, container, rests, index, area, styleBefore } = pressed;
  let reach = 0;
  play(container, {
    frame(seconds) {
      held.sinceSeconds += seconds;
      stepSpring(springs.shiftX, seconds);
      stepSpring(springs.shiftY, seconds);
      stepSpring(springs.swell, seconds);
      // The reach to neighbours grows while held and fades after.
      if (held.isHeld) {
        reach = Math.min(JOIN_REACH, reach + seconds * 220);
      } else {
        reach = reach * Math.exp(-seconds * 7);
      }
      element.style.translate = `${springs.shiftX.value.toFixed(2)}px ${springs.shiftY.value.toFixed(2)}px`;
      element.style.scale = springs.swell.value.toFixed(3);
      look.draw(pressedDrops(rests, index, springs), reach, area.width, area.height);
      if (!element.isConnected || held.sinceSeconds >= 12) {
        return false;
      }
      return held.isHeld || reach > 0.5 || isPressMoving(springs);
    },
    end() {
      playingScenes.delete(container);
      stopListening();
      look.off();
      element.style.translate = styleBefore.translate;
      element.style.scale = styleBefore.scale;
    },
  });
}

// Animates a pressed button for as long as it is held, and its return.
function press(element, downEvent) {
  const group = groupOf(element);
  if (!group || playingScenes.has(group.container)) {
    return;
  }
  const { container, kind, list, paint } = group;
  const area = container.getBoundingClientRect();
  if (area.width * area.height > 260000) {
    return;
  }
  const rests = list.map((button) => {
    return restingDrop(button, container);
  });
  let fill = "";
  if (kind === "fill") {
    fill = paint;
  }
  const look = dress(container, kind, list, fill);
  const springs = { shiftX: createSpring(0, 420), shiftY: createSpring(0, 420), swell: createSpring(1, 420) };
  const styleBefore = { translate: element.style.translate, scale: element.style.scale };
  element.style.transition = "none";
  let swollenSize = 1.16;
  if (kind === "move") {
    swollenSize = 1.08; // a canvas swells it as well
  }
  aim(springs.swell, swollenSize, 0.05);
  const held = { isHeld: true, sinceSeconds: 0 };
  const pressed = { element, container, rests, index: list.indexOf(element), area, styleBefore };
  playPress(pressed, look, springs, held, followPointer(downEvent, springs, held));
}

/* ---- pickers ---- */

// The buttons inside a container that are on show.
function shownButtons(container) {
  return [...container.querySelectorAll(BUTTON_SELECTOR)].filter(isShown);
}

// Any row of buttons with exactly one chosen, whatever the site calls it.
function pickerOf(element) {
  let container = element.closest(PICKER_SELECTOR);
  if (!container) {
    container = element.parentElement;
  }
  const buttons = shownButtons(container);
  if (buttons.length <= 1 || buttons.length >= 25) {
    return null;
  }
  const chosenButtons = buttons.filter((button) => {
    return button.matches(CHOSEN_SELECTOR);
  });
  if (chosenButtons.length !== 1) {
    return null;
  }
  return container;
}

// The chosen button of a picker.
function chosenIn(container) {
  return shownButtons(container).find((button) => {
    return button.matches(CHOSEN_SELECTOR);
  });
}

// The colour it is going to have, past the site's own fade.
function paintOf(element) {
  const heldTransition = element.style.transition;
  element.style.transition = "none";
  const { backgroundColor: fill, borderTopColor: borderColor, borderTopWidth: borderWidth } = getComputedStyle(element);
  element.style.transition = heldTransition;
  // "bare" means neither a fill nor a border can be seen.
  const bare = isSeeThrough(fill) && (isSeeThrough(borderColor) || borderWidth === "0px");
  return { fill, bare };
}

// The springs of the drop that leads the way from the old choice to the new.
function createLeadDrop(start, goal) {
  const lead = {
    x: createSpring(start.x, 330),
    y: createSpring(start.y, 330),
    width: createSpring(start.width, 330),
    height: createSpring(start.height, 330),
  };
  aim(lead.x, goal.x, 6);
  aim(lead.y, goal.y, 4);
  aim(lead.width, goal.width, 6);
  aim(lead.height, goal.height, 4);
  return lead;
}

// What is left behind draws up into a small drop, then follows.
function createTailDrop(start) {
  const beadSize = Math.min(start.height, start.width) * 0.42;
  const tail = {
    x: createSpring(start.x, 240),
    y: createSpring(start.y, 240),
    width: createSpring(start.width * 0.8, 420),
    height: createSpring(start.height * 0.86, 420),
  };
  aim(tail.width, beadSize, 2);
  aim(tail.height, beadSize, 2);
  return tail;
}

// The leading drop as drawn now: the faster it goes, the longer and thinner.
function rushingDrop(lead, radius) {
  const rush = Math.min(0.22, Math.hypot(lead.x.speed, lead.y.speed) / 5000);
  let widthStretch = 1 - rush * 0.5;
  let heightStretch = 1 + rush;
  if (Math.abs(lead.x.speed) >= Math.abs(lead.y.speed)) {
    widthStretch = 1 + rush;
    heightStretch = 1 - rush;
  }
  return {
    x: lead.x.value,
    y: lead.y.value,
    radius: radius,
    width: lead.width.value * widthStretch,
    height: lead.height.value * heightStretch,
  };
}

// Runs the two drops of a picker until the highlight has settled.
function playHop(container, look, lead, tail, goal, area) {
  let age = 0;
  let sent = false;
  let joined = false;

  play(container, {
    frame(seconds) {
      age += seconds;
      if (age > 0.13 && !sent) {
        sent = true;
        aim(tail.x, goal.x, 1);
        aim(tail.y, goal.y, 1);
      }
      const gap = Math.hypot(tail.x.value - lead.x.value, tail.y.value - lead.y.value);
      if (sent && !joined && gap < Math.max(goal.width, goal.height) / 2) {
        joined = true; // it lands, and the drop wobbles
        lead.width.speed += 150;
        lead.height.speed -= 60;
        lead.width.damping = 0.32;
        lead.height.damping = 0.32;
      }
      for (const spring of [...Object.values(lead), ...Object.values(tail)]) {
        stepSpring(spring, seconds);
      }
      const drops = [rushingDrop(lead, goal.radius)];
      let reach = 0;
      if (!joined) {
        reach = 24;
        drops.push({ x: tail.x.value, y: tail.y.value, width: tail.width.value, height: tail.height.value, radius: 99 });
      }
      look.draw(drops, reach, area.width, area.height);
      const hasSettled = joined && Object.values(lead).every((spring) => {
        return isResting(spring, 0.4);
      });
      return age < 1.4 && !hasSettled;
    },
    end() {
      playingScenes.delete(container);
      look.off();
    },
  });
}

// Moves a picker's highlight from the old choice to the new one as a drop.
function hop(container, from, to, fillBefore) {
  const { fill } = paintOf(to);
  const leftPaint = paintOf(from);
  // Colour swatches keep their colour, so there is no highlight to move.
  if (isSeeThrough(fill) || leftPaint.fill === fillBefore) {
    return;
  }
  endScene(container);
  if (isTaken(container, "fill")) {
    return;
  }
  const area = container.getBoundingClientRect();
  if (!area.width || area.height > 420) {
    return;
  }
  const start = restingDrop(from, container);
  const goal = restingDrop(to, container);
  let plainMember = from;
  if (leftPaint.bare) {
    plainMember = null;
  }
  const look = dress(container, "fill", [from, to], fill, plainMember);
  playHop(container, look, createLeadDrop(start, goal), createTailDrop(start), goal, area);
}

/* ---- starting it ---- */

// The button a pointer or click event landed on, or null.
function buttonOf(event) {
  if (!event.target.closest) {
    return null;
  }
  return event.target.closest(BUTTON_SELECTOR);
}

// Starts a press animation for the main button of the main pointer.
function handlePointerDown(event) {
  if (!isGlassReady() || event.button || !event.isPrimary) {
    return;
  }
  const element = buttonOf(event);
  if (element && !element.disabled) {
    press(element, event);
  }
}

// Notes the old choice of a picker, then hops once the new one is chosen.
function handleClick(event) {
  if (!isGlassReady()) {
    return;
  }
  const element = buttonOf(event);
  if (!element) {
    return;
  }
  const container = pickerOf(element);
  if (!container) {
    return;
  }
  const from = chosenIn(container);
  const fillBefore = paintOf(from).fill;
  // Once the site's own click handlers have run.
  setTimeout(() => {
    if (!container.isConnected) {
      return;
    }
    const to = chosenIn(container);
    if (from && to && from !== to && from.isConnected && isGlassReady()) {
      hop(container, from, to, fillBefore);
    }
  });
}

// Works out the rest from the page. On Low, or with reduced motion, the
// site's own CSS transitions play instead.
export function startBlobs() {
  watchTrays();
  addEventListener("pointerdown", handlePointerDown, true);
  addEventListener("click", handleClick, true);
}
