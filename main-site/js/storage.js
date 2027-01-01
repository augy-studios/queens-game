// Saves small things in this browser. Storage can be blocked or full, and the
// game must still work then, so nothing here ever throws.

// Reads saved text, or null when there is none.
export function readText(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// Saves text. Returns whether it worked.
export function saveText(key, text) {
  try {
    localStorage.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

// Forgets one saved thing.
export function removeSaved(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // There was nothing to forget.
  }
}

// Reads a saved list or object. Returns `emptyValue` when it is missing or damaged.
export function readObject(key, emptyValue) {
  const text = readText(key);
  if (text === null) {
    return emptyValue;
  }
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== "object") {
      return emptyValue;
    }
    return value;
  } catch {
    return emptyValue;
  }
}

// Saves a list or object. Returns whether it worked.
export function saveObject(key, value) {
  return saveText(key, JSON.stringify(value));
}
