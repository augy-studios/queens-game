// Leaderboard display names. All name checking happens here, on the server.

import { HttpError } from "./http.js";

const LONGEST_NAME = 20;

// Matches a whole name made of letters from any script (each with at most two
// combining marks, so Indic names work but stacked marks do not), digits,
// spaces, underscores and hyphens.
const ALLOWED_NAME = /^(?:[\p{L}\p{N}]\p{M}{0,2}|[ _-])+$/u;

// Refused anywhere inside a name. Only long or unmistakable words, so that an
// ordinary word does not trip the check.
const REFUSED_ANYWHERE = [
  "fuck", "fck", "shit", "cunt", "bitch", "nigger", "nigga", "faggot", "asshole", "bastard",
  "wanker", "whore", "pussy", "penis", "vagina", "porn", "retard", "twat", "dildo", "blowjob",
  "motherf", "hitler", "cocksuck", "jerkoff",
  // Singlish, Hokkien and Malay.
  "lanjiao", "lanjio", "chibai", "cheebye", "cheebai", "pukimak", "kanina", "kannina", "nabeh",
  "knnbccb",
  // Chinese.
  "操你", "肏", "屄", "屌", "妈的", "他妈", "傻逼", "傻屄", "煞笔", "贱人", "婊子", "鸡巴", "狗日",
  "草泥马", "王八蛋", "日你", "干你", "你妈", "去死", "滚蛋", "强奸",
];

// Refused only as a word on its own, since each is also part of harmless words
// such as "assist", "cocktail", "grape", "Dickson" and "therapist".
const REFUSED_WORDS = new Set([
  "ass", "cock", "dick", "rape", "rapist", "fag", "slut", "tits", "cum", "sex", "nazi", "pedo",
  "knn", "ccb", "cb", "puki", "kkb", "wtf", "stfu",
]);

// Digits people type in place of letters.
const LOOKALIKE_LETTERS = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", 8: "b", 9: "g" };

// Swaps look-alike digits back into letters.
function replaceLookalikeDigits(text) {
  // Matches each single digit.
  return text.replace(/[0-9]/g, (digit) => {
    if (LOOKALIKE_LETTERS[digit] === undefined) {
      return digit;
    }
    return LOOKALIKE_LETTERS[digit];
  });
}

// Whether a name contains a refused word.
export function isRudeName(name) {
  const lowerName = name.toLowerCase();
  // Runs of spaces, underscores and hyphens.
  const separators = /[\s_-]+/g;
  const joinedName = replaceLookalikeDigits(lowerName.replace(separators, ""));
  const containsRefused = REFUSED_ANYWHERE.some((refused) => {
    return joinedName.includes(refused);
  });
  if (containsRefused) {
    return true;
  }
  return lowerName.split(separators).some((word) => {
    return REFUSED_WORDS.has(replaceLookalikeDigits(word));
  });
}

// Tidies a name (single spaces, at most 20 characters) and checks it. Returns
// the tidied name, or throws with a message the player can read.
export function cleanName(value) {
  let name = "";
  if (typeof value === "string") {
    name = value.normalize("NFKC");
  }
  // Any run of white space becomes one space.
  name = name.replace(/\s+/gu, " ").trim();
  name = Array.from(name).slice(0, LONGEST_NAME).join("").trim();

  if (name === "") {
    throw new HttpError(400, "empty_name", "Enter a name.");
  }
  // The second test wants at least one letter or digit.
  if (!ALLOWED_NAME.test(name) || !/[\p{L}\p{N}]/u.test(name)) {
    throw new HttpError(400, "bad_name", "Use letters, numbers, spaces, hyphens and underscores only.");
  }
  if (isRudeName(name)) {
    throw new HttpError(400, "rude_name", "Pick a different name.");
  }
  return name;
}
