/**
 * Tidy text for a prompt: collapse runs of spaces/tabs, trim each line and
 * keep at most one blank line. Line breaks are kept on purpose — they carry a
 * job description's structure ("Requirements" vs "Nice to have") and the
 * numbered rules of our prompts.
 */
export function cleanText(text: string): string {
  return (text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
