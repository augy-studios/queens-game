// Says what is liquid glass on this site and starts it.

import { startGlass } from "./glass-page.js";

// The top bar and dialogs are glass. Cards stay plain.
startGlass({
  lens: [".topbar", ".modal"],
});
