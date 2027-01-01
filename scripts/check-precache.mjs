// Checks that the service worker saves every file the page needs, and only
// files that exist, so the game keeps working offline.
// Run with: node scripts/check-precache.mjs

import { existsSync, readFileSync, readdirSync } from "node:fs";

const SITE_FOLDER = new URL("../main-site/", import.meta.url);

// The quoted paths inside the service worker's list of files.
function readSavedFiles() {
  const code = readFileSync(new URL("sw.js", SITE_FOLDER), "utf8");
  const list = code.slice(code.indexOf("const FILES = ["), code.indexOf("];"));
  // The pattern matches a path in double quotes.
  return Array.from(list.matchAll(/"(\/[^"]+)"/g), (match) => {
    return match[1];
  });
}

// Every file the page loads: all scripts and styles, and the font.
function readNeededFiles() {
  const neededFiles = ["/manifest.json"];
  for (const folder of ["js", "css", "fonts"]) {
    for (const fileName of readdirSync(new URL(`${folder}/`, SITE_FOLDER))) {
      if (!fileName.endsWith(".txt")) {
        neededFiles.push(`/${folder}/${fileName}`);
      }
    }
  }
  return neededFiles;
}

const savedFiles = readSavedFiles();
const problems = [];
for (const file of readNeededFiles()) {
  if (!savedFiles.includes(file)) {
    problems.push(`Not saved for offline: ${file}`);
  }
}
for (const file of savedFiles) {
  if (!existsSync(new URL(`.${file}`, SITE_FOLDER))) {
    problems.push(`Listed but missing: ${file}`);
  }
}

if (problems.length > 0) {
  console.log(problems.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`All ${savedFiles.length} files are there.`);
}
