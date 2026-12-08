const MAX_LENGTH = 220;

/**
 * Plain-text teaser for the dashboard row (#468): the first paragraph of the explanation
 * without Markdown marks, shortened. The row clamps it to two lines; this only keeps the
 * DOM small and the screen reader text free of `**` and backticks.
 *
 * Code fences and heading lines are blanked first (#504): the agent often writes a heading
 * directly above its paragraph, and a fence may contain blank lines, so splitting on blank
 * lines alone could skip the text or pick a line of code.
 */
export function teaserOf(explanation: string): string {
  const paragraph =
    proseOnly(explanation)
      .split(/\n\s*\n/)
      .map((block) => block.trim())
      .find((block) => block !== "" && !/^([-*+]\s|\d+[.)]\s|>|\|)/.test(block)) ?? "";
  const plain = paragraph
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= MAX_LENGTH) return plain;
  const cut = plain.slice(0, MAX_LENGTH);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 120 ? cut.lastIndexOf(" ") : MAX_LENGTH)}…`;
}

/** The explanation with fenced code blocks and heading lines replaced by blank lines. */
function proseOnly(markdown: string): string {
  let fence: string | null = null;
  return markdown
    .split("\n")
    .map((line) => {
      const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
        return "";
      }
      if (marker) {
        fence = marker;
        return "";
      }
      return /^\s{0,3}#{1,6}(\s|$)/.test(line) ? "" : line;
    })
    .join("\n");
}
