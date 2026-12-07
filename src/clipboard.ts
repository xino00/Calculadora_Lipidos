/* Copy with the async Clipboard API when available (secure contexts); otherwise select the text and try the legacy
   copy command, so the button still works on http:// or older browsers. Nothing is stored or sent anywhere. */
export interface ClipboardEnv {
  clipboard?: { writeText(text: string): Promise<void> } | null;
  select?: () => void;
  execCopy?: () => boolean;
}
export type CopyOutcome = 'copied' | 'selected';
export async function copyText(text: string, env: ClipboardEnv): Promise<CopyOutcome> {
  try {
    if (env.clipboard && typeof env.clipboard.writeText === 'function') {
      await env.clipboard.writeText(text);
      return 'copied';
    }
  } catch { /* fall back below */ }
  env.select?.();
  try {
    if (env.execCopy?.()) return 'copied';
  } catch { /* the text stays selected for a manual copy */ }
  return 'selected';
}
/** Browser wiring for a textarea that holds the same text. */
export function browserClipboard(textarea: HTMLTextAreaElement | null | undefined): ClipboardEnv {
  return {
    clipboard: typeof navigator !== 'undefined' && navigator.clipboard ? navigator.clipboard : null,
    select: () => { textarea?.focus(); textarea?.select(); },
    execCopy: () => typeof document !== 'undefined' && typeof document.execCommand === 'function' && document.execCommand('copy'),
  };
}
