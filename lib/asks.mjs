// Tells whether the last message of a turn asks something of the owner.
//
// The message is read here and goes no further: only the answer, yes or no, is used.
// A request worded in another way goes unnoticed, which is why SESSION_RULE has Claude
// end with a question when it needs an answer.

const QUESTION_MARK = /[?？؟]/;
const STORY_KEY = /\b[A-Z][A-Z0-9]*-\d+\b/;
// "validated" and "validée" tell of a story that is done.
const TO_VALIDATE = /\bvalid(?:er|ate|ation)\b/i;
const NEGATION = /\bn['’]|\b(?:aucune?|no|not|none)\b/i;

/** The prose of a Markdown text: a question mark in code or in an address asks nothing. */
const prose = (text) => text
  .replace(/^ *(```|~~~)[\s\S]*?(?:^ *\1|$(?![\s\S]))/gm, '')
  .replace(/`[^`\n]*`/g, '')
  .replace(/\]\([^)\s]*\)/g, ']')
  .replace(/https?:\/\/\S*[^\s?]/g, '');

export function asksOwner(message) {
  const text = prose(message).trim();
  if (QUESTION_MARK.test(text.split(/\n\s*\n/).at(-1))) return true;
  // The steps to try usually follow the request to validate, and the stories their heading.
  const lines = text.split('\n').filter((line) => line.trim());
  return lines.some((line, i) => TO_VALIDATE.test(line) && !NEGATION.test(line) &&
    STORY_KEY.test(`${line}\n${lines[i + 1] ?? ''}`));
}
