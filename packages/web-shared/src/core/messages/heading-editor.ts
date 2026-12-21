/** A hint can only populate one empty editor in the same thread. There is
 * no fallback to quick reply, clipboard, submit, notification or storage. */
type Editor = (draft: string) => boolean | "engine" | "draft";
const editors = new Map<string, Set<Editor>>();

export function registerHeadingEditor(thread: string, insert: Editor) {
  const group = editors.get(thread) ?? new Set<Editor>();
  group.add(insert);
  editors.set(thread, group);
  return () => {
    group.delete(insert);
    if (!group.size && editors.get(thread) === group) editors.delete(thread);
  };
}

export function insertHeadingDraft(
  thread: string,
  text: string,
  click: MouseEvent,
): boolean {
  return tryInsertDraft(thread, text, click) === true;
}

export function tryInsertDraft(
  thread: string,
  text: string,
  click: MouseEvent,
): ReturnType<Editor> {
  const group = editors.get(thread);
  if (click.isTrusted !== true || group?.size !== 1) return false;
  const [insert] = group;
  return !!insert && insert(text);
}
