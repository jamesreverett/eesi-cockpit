// Rules about tasks that both the server and the page apply. No imports: the page bundles this file.

/** The text a task is saved with: the input trimmed. Empty or whitespace-only input is no task, so it returns null. */
export function taskText(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed === "" ? null : trimmed;
}
