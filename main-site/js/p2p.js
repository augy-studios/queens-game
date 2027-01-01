// Pairs devices with a short code over PeerJS so that they can talk directly.
// One device is the Host and the others are Guests. A guest tries a direct
// (STUN only) path first, then retries once through a relay from /api/turn.
// Relay addresses and passwords only arrive at runtime; none are written here.

const PEERJS_URL = "https://cdnjs.cloudflare.com/ajax/libs/peerjs/1.5.4/peerjs.min.js";
// The pairing service is shared by many apps, so every host id starts with this.
const PEER_PREFIX = "uwuqueens-";
// No vowels (a code cannot spell a word) and no 0, O, 1 or I (easy to misread).
const CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXYZ23456789";
export const CODE_LENGTH = 6;
export const PROTOCOL_VERSION = 1;
const CONNECT_TIMEOUT_MILLISECONDS = 15000;
export const RELAY_TIMEOUT_MILLISECONDS = 20000;

// Passing our own list replaces the PeerJS default, which includes a public relay.
const STUN_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];
const TURN_ENDPOINT = "/api/turn";
const TURN_FETCH_TIMEOUT_MILLISECONDS = 5000;
// Relay credentials are thrown away this long before they expire.
const RELAY_EXPIRY_MARGIN_SECONDS = 10 * 60;

const FIRST_RECONNECT_DELAY_MILLISECONDS = 1000;
const LONGEST_RECONNECT_DELAY_MILLISECONDS = 30000;
// Time given to a last message to leave before the connection is destroyed.
const FLUSH_DELAY_MILLISECONDS = 1000;
// The pairing service takes about five seconds to say that a code is wrong.
// Waiting a little longer keeps wrong codes from asking for the relay.
const PREFETCH_AFTER_MILLISECONDS = 7000;

const LAST_CODE_KEY = "uwuqueens.lastCode";
const RELAY_CODE_KEY = "uwuqueens.relayCode";

// Problems with the pairing service that an already open channel can ignore.
const BROKER_ERRORS = new Set([
  "network",
  "server-error",
  "socket-error",
  "socket-closed",
  "disconnected",
]);

const LOAD_FAILED_MESSAGE = "Could not load pairing. Check your connection.";
const UNREACHABLE_MESSAGE = "Could not reach the other device. Try joining the same wifi, or turn on a hotspot on one and join it from the other. Check the code is still the one on screen.";
const RELAY_CONNECTING_MESSAGE = "Trying another route...";
const FULL_MESSAGE = "This session is full.";

// Makes a new random pairing code.
export function generateCode() {
  // Random bytes at or above this limit are skipped, because using them would
  // make some characters more likely than others.
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let code = "";
  while (code.length < CODE_LENGTH) {
    const randomByte = crypto.getRandomValues(new Uint8Array(1))[0];
    if (randomByte < limit) {
      code += CODE_ALPHABET[randomByte % CODE_ALPHABET.length];
    }
  }
  return code;
}

// Tidies up whatever was typed: uppercase, letters and digits only, right length.
export function normaliseCode(input) {
  let text = "";
  if (input) {
    text = String(input);
  }
  // The pattern matches every character that is not a capital letter or a digit.
  return text.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LENGTH);
}

// Says whether the input is a complete code made of allowed characters.
export function isValidCode(input) {
  const code = normaliseCode(input);
  if (code.length !== CODE_LENGTH) {
    return false;
  }
  return Array.from(code).every((character) => {
    return CODE_ALPHABET.includes(character);
  });
}

// Turns a PeerJS error into a sentence a player can understand.
export function describePeerError(error) {
  let errorType = "";
  if (error) {
    errorType = error.type;
  }
  switch (errorType) {
    case "peer-unavailable":
      return "Nobody is hosting with that code. Check it and try again.";
    case "unavailable-id":
      return "That code is already in use. Generate a new one.";
    case "network":
    case "server-error":
    case "socket-error":
    case "socket-closed":
      return "Cannot reach the pairing service. Everything else still works.";
    case "browser-incompatible":
      return "This browser cannot make peer-to-peer connections.";
    default:
      return "The connection failed.";
  }
}

// Relay credentials kept in memory only, never in storage: { iceServers, expiresAt }.
let relayCache = null;

// Says whether a server list from the endpoint really contains a relay.
function hasRelayServer(iceServers) {
  return iceServers.some((server) => {
    if (!server) {
      return false;
    }
    // "urls" may be one address or a list of them.
    const addresses = [].concat(server.urls);
    return addresses.some((address) => {
      // The pattern matches an address whose scheme is "turn" or "turns".
      return /^turns?:/.test(address);
    });
  });
}

// Returns the direct and relay servers together, or null if no relay is
// available for any reason (refused, rate limited, switched off, too slow).
export async function getRelayIceServers() {
  if (relayCache && Date.now() < relayCache.expiresAt) {
    return relayCache.iceServers;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, TURN_FETCH_TIMEOUT_MILLISECONDS);
  try {
    const response = await fetch(TURN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }
    const { iceServers, ttl } = await response.json();
    if (!Array.isArray(iceServers) || !hasRelayServer(iceServers)) {
      return null;
    }

    // The STUN servers stay in the list, so a direct path can still win.
    const combinedServers = [...STUN_SERVERS, ...iceServers];
    let usableSeconds = Number(ttl) - RELAY_EXPIRY_MARGIN_SECONDS;
    if (!(usableSeconds > 0)) {
      usableSeconds = 0;
    }
    relayCache = {
      iceServers: combinedServers,
      expiresAt: Date.now() + usableSeconds * 1000,
    };
    return combinedServers;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Says whether a link is currently going through a relay.
export async function isRelayed(link) {
  if (!link || !link.peerConnection) {
    return false;
  }
  const statistics = await link.peerConnection.getStats();

  // Find the pair of addresses that the browser chose.
  let chosenPair = null;
  statistics.forEach((report) => {
    if (report.type === "transport" && report.selectedCandidatePairId) {
      chosenPair = statistics.get(report.selectedCandidatePairId);
    }
  });
  // Some browsers have no transport report, so look for the nominated pair.
  if (!chosenPair) {
    statistics.forEach((report) => {
      if (report.type === "candidate-pair" && report.nominated && report.state === "succeeded") {
        chosenPair = report;
      }
    });
  }
  if (!chosenPair) {
    return false;
  }

  const candidateIds = [chosenPair.localCandidateId, chosenPair.remoteCandidateId];
  return candidateIds.some((candidateId) => {
    const candidate = statistics.get(candidateId);
    return Boolean(candidate) && candidate.candidateType === "relay";
  });
}

// Remembers the download so that the library is only fetched once.
let peerLibraryPromise = null;

// Adds the PeerJS script to the page the first time pairing is used.
function loadPeerJs() {
  if (window.Peer) {
    return Promise.resolve(window.Peer);
  }
  if (peerLibraryPromise) {
    return peerLibraryPromise;
  }

  peerLibraryPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    // Removes a failed script so that a later try can download it again.
    function fail(reason) {
      script.remove();
      peerLibraryPromise = null;
      reject(new Error(reason));
    }
    script.setAttribute("src", PEERJS_URL);
    script.async = true;
    script.onload = () => {
      if (window.Peer) {
        resolve(window.Peer);
      } else {
        fail("PeerJS did not define Peer");
      }
    };
    script.onerror = () => {
      fail("Could not load PeerJS");
    };
    document.head.appendChild(script);
  });
  return peerLibraryPromise;
}

// The options for every new Peer. Always naming the servers is what stops
// PeerJS from using its own defaults.
function peerOptions(iceServers = STUN_SERVERS) {
  return { debug: 0, config: { iceServers: iceServers } };
}

// What the host and the guest have in common.
class Connection extends EventTarget {
  // Starts without a connection.
  constructor() {
    super();
    this.peer = null;
    this.status = "idle";
    // Goes up on every close, so a start that was still loading can give up.
    this.closeCount = 0;
  }

  // Records the new status and tells the listeners.
  setStatus(status, detail = {}) {
    this.status = status;
    this.emit("status", { status: status, ...detail });
  }

  // Sends an event with its details to the listeners.
  emit(eventName, detail) {
    this.dispatchEvent(new CustomEvent(eventName, { detail: detail }));
  }

  // Listens to one data channel.
  bindLink(link) {
    // A link that closes without ever opening never reached the other device.
    let everOpened = false;
    let finished = false;
    // Runs once, whether the link closed or failed.
    const finish = () => {
      if (finished) {
        return;
      }
      finished = true;
      this.onLinkClosed(link, everOpened);
    };

    link.on("open", () => {
      everOpened = true;
      this.onLinkOpen(link);
    });
    link.on("data", (message) => {
      // Anything that is not a message with a type is ignored.
      if (!message || typeof message !== "object" || typeof message.type !== "string") {
        return;
      }
      this.onLinkData(link, message);
    });
    link.on("close", finish);
    link.on("error", finish);
  }

  // Passes a received message on to the listeners.
  onLinkData(link, message) {
    this.emit("message", { message: message, from: link.peer });
  }

  // The link to the pairing service can drop while data channels stay up.
  // Register again under the same id, waiting longer after each failure.
  watchBroker() {
    const peer = this.peer;
    let delayMilliseconds = FIRST_RECONNECT_DELAY_MILLISECONDS;
    peer.on("open", () => {
      delayMilliseconds = FIRST_RECONNECT_DELAY_MILLISECONDS;
    });
    peer.on("disconnected", () => {
      setTimeout(() => {
        if (this.peer === peer && !peer.destroyed && peer.disconnected) {
          peer.reconnect();
        }
      }, delayMilliseconds);
      delayMilliseconds = Math.min(delayMilliseconds * 2, LONGEST_RECONNECT_DELAY_MILLISECONDS);
    });
  }

  // Shuts the peer down, optionally after a pause so last messages can leave.
  destroyPeer(delayMilliseconds = 0) {
    // Cleared first, so the disconnect that destroy() causes is not retried.
    const peer = this.peer;
    this.peer = null;
    if (!peer) {
      return;
    }
    if (delayMilliseconds > 0) {
      setTimeout(() => {
        peer.destroy();
      }, delayMilliseconds);
    } else {
      peer.destroy();
    }
  }
}

// Sends a message down a link, ignoring a link that closed a moment ago.
function sendSafely(link, message) {
  try {
    link.send(message);
  } catch {
    // The close handler of the link reports the problem.
  }
}

// The device that shows the code and accepts guests.
export class Host extends Connection {
  // isReturningGuest(metadata) may return true for a player who already has a
  // seat in the game, so that they are never turned away as "full".
  constructor({ maxGuests = 1, isReturningGuest = null } = {}) {
    super();
    this.maxGuests = maxGuests;
    this.isReturningGuest = isReturningGuest;
    // Guest id to open link, for seated guests only.
    this.links = new Map();
    this.code = "";
    this.needsFlush = false;
  }

  // Registers under the code. Rejects if the library cannot be loaded.
  async start(code) {
    this.code = code;
    this.setStatus("connecting");
    const closeCountAtStart = this.closeCount;
    const Peer = await loadPeerJs();
    if (this.closeCount !== closeCountAtStart) {
      return;
    }

    const peer = new Peer(PEER_PREFIX + code, peerOptions());
    this.peer = peer;
    this.watchBroker();

    peer.on("open", () => {
      this.refreshStatus();
    });
    peer.on("connection", (link) => {
      // Seats are only given out once the link opens.
      this.bindLink(link);
    });
    peer.on("error", (error) => {
      if (this.peer !== peer) {
        return;
      }
      if (error && error.type === "unavailable-id") {
        this.setStatus("error", { message: describePeerError(error), taken: true });
        return;
      }
      // Guests who are already connected do not need the pairing service.
      if (this.links.size > 0 && error && BROKER_ERRORS.has(error.type)) {
        return;
      }
      this.setStatus("error", { message: describePeerError(error), taken: false });
    });
  }

  // Lists the seated guests that sent the same player id as this newcomer.
  findSeatsOfPlayer(playerId) {
    const guestIds = [];
    if (!playerId) {
      return guestIds;
    }
    for (const [guestId, link] of this.links) {
      if (link.metadata && link.metadata.playerId === playerId) {
        guestIds.push(guestId);
      }
    }
    return guestIds;
  }

  // Decides whether a newly opened link gets a seat.
  onLinkOpen(link) {
    let metadata = link.metadata;
    if (!metadata) {
      metadata = {};
    }
    const oldGuestIds = this.findSeatsOfPlayer(metadata.playerId);
    let isReturning = oldGuestIds.length > 0;
    if (!isReturning && this.isReturningGuest) {
      isReturning = Boolean(this.isReturningGuest(metadata));
    }

    if (this.maxGuests === 1) {
      // With a single seat, the newcomer replaces whoever is there.
      for (const guestId of Array.from(this.links.keys())) {
        this.replaceGuest(guestId);
      }
    } else {
      // A returning player takes over from their own old link.
      for (const guestId of oldGuestIds) {
        this.replaceGuest(guestId);
      }
      if (!isReturning && this.links.size >= this.maxGuests) {
        sendSafely(link, { type: "full" });
        link.close({ flush: true });
        return;
      }
    }

    this.links.set(link.peer, link);
    this.emit("join", { id: link.peer, metadata: metadata });
    this.refreshStatus();
  }

  // Only seated guests are listened to.
  onLinkData(link, message) {
    if (this.links.get(link.peer) === link) {
      super.onLinkData(link, message);
    }
  }

  // Frees the seat of a guest whose link closed.
  onLinkClosed(link) {
    // Links that this end dropped, or that never got a seat, are not listed.
    if (this.links.get(link.peer) !== link) {
      return;
    }
    this.links.delete(link.peer);
    this.emit("leave", { id: link.peer, replaced: false });
    this.refreshStatus();
  }

  // Removes an old link because a newer one is taking its place.
  replaceGuest(guestId) {
    const link = this.links.get(guestId);
    // Removed before closing, because close() reports "close" straight away.
    this.links.delete(guestId);
    link.close();
    this.emit("leave", { id: guestId, replaced: true });
  }

  // Shows "connected" while anyone is seated, otherwise "waiting".
  refreshStatus() {
    if (!this.peer) {
      return;
    }
    if (this.links.size > 0) {
      this.setStatus("connected");
    } else {
      this.setStatus("waiting");
    }
  }

  // Removes a guest, optionally telling them why first. No "leave" event is
  // sent, because the caller already knows.
  dropGuest(guestId, { finalMessage = null } = {}) {
    const link = this.links.get(guestId);
    if (!link) {
      return;
    }
    this.links.delete(guestId);
    if (finalMessage) {
      sendSafely(link, finalMessage);
      // "flush" closes the link only after the message has gone.
      link.close({ flush: true });
      this.needsFlush = true;
    } else {
      link.close();
    }
    this.refreshStatus();
  }

  // Sends to one guest when toGuestId is given, otherwise to all of them.
  send(message, toGuestId) {
    for (const [guestId, link] of this.links) {
      if (toGuestId && guestId !== toGuestId) {
        continue;
      }
      sendSafely(link, message);
    }
  }

  // Stops hosting, so that the code stops working.
  close() {
    this.closeCount += 1;
    for (const guestId of Array.from(this.links.keys())) {
      const link = this.links.get(guestId);
      this.links.delete(guestId);
      link.close();
    }
    if (this.needsFlush) {
      this.destroyPeer(FLUSH_DELAY_MILLISECONDS);
    } else {
      this.destroyPeer();
    }
    this.needsFlush = false;
    this.setStatus("idle");
  }
}

// A device that joins a host with its code. One object makes one attempt.
export class Guest extends Connection {
  // Starts without a link to a host.
  constructor() {
    super();
    this.link = null;
    this.timer = null;
  }

  // Leave iceServers out for a direct attempt. Rejects if PeerJS cannot load.
  async connect(code, metadata, { iceServers, timeoutMilliseconds = CONNECT_TIMEOUT_MILLISECONDS } = {}) {
    this.setStatus("connecting");
    const closeCountAtStart = this.closeCount;
    const Peer = await loadPeerJs();
    if (this.closeCount !== closeCountAtStart) {
      return;
    }

    const peer = new Peer(peerOptions(iceServers));
    this.peer = peer;
    this.watchBroker();

    // Nothing reports an error when no path can be found, so give up in time.
    this.timer = setTimeout(() => {
      if (this.status !== "connecting") {
        return;
      }
      this.hangUp();
      this.setStatus("unreachable");
    }, timeoutMilliseconds);

    // "once", because reconnecting to the pairing service reports "open" again.
    peer.once("open", () => {
      this.link = peer.connect(PEER_PREFIX + code, { reliable: true, metadata: metadata });
      this.bindLink(this.link);
    });
    peer.on("error", (error) => {
      if (this.peer !== peer) {
        return;
      }
      let errorType = "";
      if (error) {
        errorType = error.type;
      }
      if (this.status === "connected" && BROKER_ERRORS.has(errorType)) {
        return;
      }
      this.hangUp();
      this.setStatus("error", { message: describePeerError(error), type: errorType });
    });
  }

  // Greets the host as soon as the channel is open.
  onLinkOpen(link) {
    if (link !== this.link) {
      return;
    }
    clearTimeout(this.timer);
    this.setStatus("connected");
    // "v" is the protocol version.
    this.send({ type: "hello", v: PROTOCOL_VERSION });
  }

  // Tells apart a link that was lost from one that never got through.
  onLinkClosed(link, everOpened) {
    if (link !== this.link) {
      return;
    }
    this.link = null;
    this.hangUp();
    if (everOpened) {
      this.setStatus("dropped");
    } else {
      this.setStatus("unreachable");
    }
  }

  // Sends to the host, if the channel is open.
  send(message) {
    if (this.link && this.link.open) {
      sendSafely(this.link, message);
    }
  }

  // Leaving on purpose: say "bye" first, and let it arrive before closing.
  leave() {
    this.closeCount += 1;
    this.send({ type: "bye" });
    clearTimeout(this.timer);
    const link = this.link;
    this.link = null;
    if (link) {
      link.close({ flush: true });
    }
    this.destroyPeer(FLUSH_DELAY_MILLISECONDS);
    this.setStatus("idle");
  }

  // Drops the link and the peer without saying anything.
  hangUp() {
    clearTimeout(this.timer);
    const link = this.link;
    this.link = null;
    if (link) {
      link.close();
    }
    this.destroyPeer();
  }

  // Stops this attempt or session.
  close() {
    this.closeCount += 1;
    this.hangUp();
    this.setStatus("idle");
  }
}

// Reads from browser storage. Private browsing can make storage throw.
function readStorage(storageName, key) {
  try {
    return globalThis[storageName].getItem(key);
  } catch {
    return null;
  }
}

// Writes to browser storage, or removes the entry when the value is null.
function writeStorage(storageName, key, value) {
  try {
    if (value === null) {
      globalThis[storageName].removeItem(key);
    } else {
      globalThis[storageName].setItem(key, value);
    }
  } catch {
    // Without storage the app still works; it just forgets.
  }
}

// The whole joining process for a guest: a direct attempt, one relay retry,
// and reconnecting after the page was in the background. Events:
// "status" { status, relay, message } and "message" { message }.
export class GuestConnector extends EventTarget {
  // Starts idle, and reconnects when the page is looked at again.
  constructor() {
    super();
    this.status = "idle";
    this.code = "";
    this.metadata = undefined;
    this.guest = null;
    // "direct" or "relay".
    this.mode = "direct";
    // Whether the relay comes first only because it worked last time.
    this.isRelayRemembered = false;
    this.relayPrefetch = null;
    this.prefetchTimer = null;
    // Goes up whenever a new attempt starts, so that older ones are ignored.
    this.attemptNumber = 0;

    if (globalThis.document) {
      globalThis.document.addEventListener("visibilitychange", () => {
        // Only a lost channel is retried; "unreachable" would fail again.
        if (globalThis.document.visibilityState === "visible" && this.status === "dropped") {
          this.join(this.code, this.metadata);
        }
      });
    }
  }

  // The code of the last successful connection, to fill in the join form.
  get rememberedCode() {
    return normaliseCode(readStorage("localStorage", LAST_CODE_KEY));
  }

  // Joins the host that has this code.
  async join(codeInput, metadata, { forceRelay = false } = {}) {
    this.code = normaliseCode(codeInput);
    this.metadata = metadata;
    this.relayPrefetch = null;
    if (!isValidCode(this.code)) {
      this.stopAttempt();
      this.report("error", false, `A code is ${CODE_LENGTH} characters.`);
      return;
    }
    // A code that needed the relay last time goes straight to it.
    let mode = "direct";
    this.isRelayRemembered = !forceRelay && readStorage("sessionStorage", RELAY_CODE_KEY) === this.code;
    if (forceRelay || this.isRelayRemembered) {
      mode = "relay";
    }
    await this.attempt(mode);
  }

  // Leaves on purpose and forgets the code.
  leave() {
    const guest = this.detachGuest();
    if (guest) {
      guest.leave();
    }
    writeStorage("localStorage", LAST_CODE_KEY, null);
    writeStorage("sessionStorage", RELAY_CODE_KEY, null);
    this.report("idle", false, "");
  }

  // Stops without saying goodbye, and keeps the code for next time.
  close() {
    this.stopAttempt();
    this.report("idle", false, "");
  }

  // Sends a message to the host.
  send(message) {
    if (this.guest) {
      this.guest.send(message);
    }
  }

  // Makes everything about the current attempt out of date and hands back its guest.
  detachGuest() {
    this.attemptNumber += 1;
    clearTimeout(this.prefetchTimer);
    const guest = this.guest;
    // Cleared first, so that events from closing it are ignored.
    this.guest = null;
    return guest;
  }

  // Ends the current attempt, if there is one.
  stopAttempt() {
    const guest = this.detachGuest();
    if (guest) {
      guest.close();
    }
  }

  // Tells the listeners where things stand.
  report(status, relay, message) {
    this.status = status;
    const detail = { status: status, relay: relay, message: message };
    this.dispatchEvent(new CustomEvent("status", { detail: detail }));
  }

  // Makes one try at connecting, either direct or through the relay.
  async attempt(mode) {
    this.stopAttempt();
    this.mode = mode;
    const attemptNumber = this.attemptNumber;
    // Left undefined for a direct attempt, which uses the STUN servers only.
    let iceServers;
    let timeoutMilliseconds = CONNECT_TIMEOUT_MILLISECONDS;

    if (mode === "relay") {
      this.report("connecting", true, RELAY_CONNECTING_MESSAGE);
      let relayRequest = this.relayPrefetch;
      if (!relayRequest) {
        relayRequest = getRelayIceServers();
      }
      this.relayPrefetch = null;
      const relayServers = await relayRequest;
      if (attemptNumber !== this.attemptNumber) {
        return;
      }
      if (!relayServers && this.isRelayRemembered) {
        // The relay is off now, but a direct connection may work this time.
        this.isRelayRemembered = false;
        writeStorage("sessionStorage", RELAY_CODE_KEY, null);
        await this.attempt("direct");
        return;
      }
      if (!relayServers) {
        // With no relay, fail the same way a direct-only app would.
        this.report("unreachable", false, UNREACHABLE_MESSAGE);
        return;
      }
      iceServers = relayServers;
      timeoutMilliseconds = RELAY_TIMEOUT_MILLISECONDS;
    }

    const guest = new Guest();
    this.guest = guest;
    guest.addEventListener("status", (event) => {
      if (guest === this.guest) {
        this.handleGuestStatus(event.detail);
      }
    });
    guest.addEventListener("message", (event) => {
      if (guest === this.guest) {
        this.handleGuestMessage(event.detail.message);
      }
    });

    try {
      await guest.connect(this.code, this.metadata, {
        iceServers: iceServers,
        timeoutMilliseconds: timeoutMilliseconds,
      });
    } catch {
      if (guest === this.guest) {
        this.stopAttempt();
        this.report("error", false, LOAD_FAILED_MESSAGE);
      }
    }
  }

  // Passes a message from the host on, and handles a refusal.
  handleGuestMessage(message) {
    this.dispatchEvent(new CustomEvent("message", { detail: { message: message } }));
    if (message.type === "full") {
      const usedRelay = this.mode === "relay";
      this.stopAttempt();
      this.report("error", usedRelay, FULL_MESSAGE);
    }
  }

  // Turns the events of one attempt into what the user should see.
  handleGuestStatus(detail) {
    const isRelayAttempt = this.mode === "relay";

    // Fetch the relay details early if the direct attempt is being slow.
    if (detail.status === "connecting" && !isRelayAttempt) {
      clearTimeout(this.prefetchTimer);
      this.prefetchTimer = setTimeout(() => {
        if (this.mode === "direct" && this.guest && this.guest.status === "connecting") {
          this.relayPrefetch = getRelayIceServers();
        }
      }, PREFETCH_AFTER_MILLISECONDS);
    }

    // One retry through the relay. "unreachable" is not shown in between.
    if (detail.status === "unreachable" && !isRelayAttempt) {
      this.attempt("relay");
      return;
    }

    if (detail.status === "connected") {
      clearTimeout(this.prefetchTimer);
      writeStorage("localStorage", LAST_CODE_KEY, this.code);
      if (isRelayAttempt) {
        writeStorage("sessionStorage", RELAY_CODE_KEY, this.code);
      } else {
        writeStorage("sessionStorage", RELAY_CODE_KEY, null);
      }
    }

    let message = "";
    if (detail.message) {
      message = detail.message;
    } else if (detail.status === "unreachable") {
      message = UNREACHABLE_MESSAGE;
    } else if (detail.status === "connecting" && isRelayAttempt) {
      message = RELAY_CONNECTING_MESSAGE;
    }
    this.report(detail.status, isRelayAttempt, message);
  }
}
