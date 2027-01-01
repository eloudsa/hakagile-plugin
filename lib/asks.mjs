// Tells whether the last message of a turn asks something of the owner, and which stories
// it asks them to validate.
//
// The message is read here and goes no further: only the answer and the keys are used.
// A request worded in another way goes unnoticed, which is why SESSION_RULE has Claude
// end with a question when it needs an answer.

const QUESTION_MARK = /[?？؟]/;
const STORY_KEYS = /\b[A-Z][A-Z0-9]*-\d+\b/g;
// "validated" and "validée" tell of a story that is done.
const TO_VALIDATE = /\bvalid(?:er|ate|ation)\b/i;
const NEGATION = /\bn['’]|\b(?:aucune?|no|not|none)\b/i;
const HEADING = /^#{1,6} /;

/** The prose of a Markdown text: a question mark in code or in an address asks nothing. */
const prose = (text) => text
  .replace(/^ *(```|~~~)[\s\S]*?(?:^ *\1|$(?![\s\S]))/gm, '')
  .replace(/`[^`\n]*`/g, '')
  .replace(/\]\([^)\s]*\)/g, ']')
  .replace(/https?:\/\/\S*[^\s?]/g, '');

const keysIn = (text) => text.match(STORY_KEYS) ?? [];

/** The keys of the stories that a message asks the owner to validate. */
export function storiesToValidate(message) {
  const lines = prose(message).split('\n').filter((line) => line.trim());
  const keys = lines.flatMap((line, i) => {
    if (!TO_VALIDATE.test(line) || NEGATION.test(line)) return [];
    const named = keysIn(line);
    // The steps to try usually follow the request to validate, and the stories their heading.
    if (named.length > 0 || keysIn(lines[i + 1] ?? '').length === 0) return named;
    const rest = lines.slice(i + 1);
    const end = rest.findIndex((l) => HEADING.test(l));
    return keysIn(rest.slice(0, end < 0 ? undefined : end).join('\n'));
  });
  return [...new Set(keys)];
}

export const asksOwner = (message) =>
  QUESTION_MARK.test(prose(message).trim().split(/\n\s*\n/).at(-1)) || storiesToValidate(message).length > 0;
