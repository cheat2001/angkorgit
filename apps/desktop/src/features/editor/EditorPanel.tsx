import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { Pencil, Save, X } from 'lucide-react';
import { normalizeLineEndings, restoreLineEndings } from '@angkorgit/core';
import { Badge, Button, Hint, Kbd, Spinner } from '@angkorgit/design-system';
import { ipc } from '@/core/ipc';
import { useRepo } from '@/features/repository/store';
import { useUi } from '@/features/ui/store';
import { confirmDialog } from '@/components/confirm';
import { basename, modKey } from '@/shared/utils';
import { editorDraft, useEditorDrafts } from './draftStore';

export const editorCloseShortcut = { current: null as (() => void) | null };

export function EditorPanel({ file }: { file: string }) {
  const repo = useRepo((s) => s.repo);
  const refreshStatus = useRepo((s) => s.refreshStatus);
  const closeEditor = useUi((s) => s.closeEditor);
  const statusVersion = useRepo((s) => s.statusVersion);
  const path = repo?.path ?? '';
  const [draft] = useState(() => editorDraft(path, file));
  const [content, setContent] = useState<string | null>(draft?.content ?? null);
  const [original, setOriginal] = useState<string>(draft?.original ?? '');
  const [saving, setSaving] = useState(false);

  const dirty = content !== null && content !== normalizeLineEndings(original);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const latest = useRef({ original, content });
  latest.current = { original, content };
  const discarding = useRef(false);

  useEffect(() => {
    if (dirtyRef.current || saving) return;
    let cancelled = false;
    void ipc
      .readFile(path, file)
      .then((text) => {
        if (cancelled || dirtyRef.current || text === latest.current.original) {
          if (!cancelled && latest.current.content === null) setContent(normalizeLineEndings(text));
          return;
        }
        setContent(normalizeLineEndings(text));
        setOriginal(text);
      })
      .catch((error) => {
        if (cancelled) return;
        toast.error(`Could not open ${file}: ${(error as { message?: string }).message ?? error}`);
        closeEditor();
      });
    return () => {
      cancelled = true;
    };
  }, [path, file, closeEditor, statusVersion, saving]);

  useEffect(
    () => () => {
      const { original: base, content: text } = latest.current;
      if (text === null || !dirtyRef.current || discarding.current) {
        useEditorDrafts.getState().drop(path, file);
        return;
      }
      const known = editorDraft(path, file)?.content === text;
      useEditorDrafts.getState().keep(path, file, { original: base, content: text });
      if (known) return;
      toast.info(`Unsaved edits to ${basename(file)} are kept`, {
        description: 'Open the file in the editor again to continue. They are lost when you quit AngKorGit.',
      });
    },
    [path, file],
  );

  const write = async (text: string, expected: string | null) => {
    const raw = restoreLineEndings(original, text);
    await ipc.writeFile(path, file, raw, expected);
    setOriginal(raw);
    if (editorDraft(path, file)?.content === text) useEditorDrafts.getState().drop(path, file);
    toast.success(`${file} saved`);
    if (useRepo.getState().repo?.path === path) await refreshStatus();
  };

  const save = async () => {
    if (content === null || saving) return;
    setSaving(true);
    try {
      await write(content, original);
    } catch (error) {
      const failure = error as { code?: string; message?: string };
      if (failure.code !== 'file_changed') {
        toast.error(`Save failed: ${failure.message ?? error}`);
        return;
      }
      const overwrite = await confirmDialog({
        title: 'File changed on disk',
        description:
          'Something else changed this file after you opened it. Overwriting replaces that version with yours. Cancel to keep your edits open and compare first.',
        path: file,
        confirmLabel: 'Overwrite',
        destructive: true,
      });
      if (!overwrite) return;
      await write(content, null).catch((again) =>
        toast.error(`Save failed: ${(again as { message?: string }).message ?? again}`),
      );
    } finally {
      setSaving(false);
    }
  };

  const requestClose = () => {
    if (!dirty) {
      closeEditor();
      return;
    }
    void confirmDialog({
      title: 'Discard unsaved changes?',
      description: 'This file has unsaved edits. Close without saving?',
      path: file,
      confirmLabel: 'Close without saving',
      destructive: true,
    }).then((ok) => {
      if (!ok) return;
      discarding.current = true;
      closeEditor();
    });
  };

  useEffect(() => {
    editorCloseShortcut.current = requestClose;
    return () => {
      editorCloseShortcut.current = null;
    };
  });

  return (
    <motion.section
      className="flex h-full flex-col bg-background"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      aria-label={`Editing ${file}`}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border-subtle bg-surface px-3">
        <Hint
          label={
            <span className="flex items-center gap-1">
              Close <Kbd>Esc</Kbd>
            </span>
          }
        >
          <Button variant="ghost" size="icon-sm" aria-label="Close editor" onClick={requestClose}>
            <X className="size-4" />
          </Button>
        </Hint>
        <Pencil className="size-3.5 shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate font-mono text-xs">{file}</span>
        {dirty && <Badge tone="primary">unsaved</Badge>}
        <Hint
          label={
            <span className="flex items-center gap-1">
              Save <Kbd>{modKey()}</Kbd>
              <Kbd>S</Kbd>
            </span>
          }
        >
          <Button size="sm" disabled={!dirty || saving} onClick={() => void save()}>
            {saving ? <Spinner className="text-primary-foreground" /> : <Save />}
            Save
          </Button>
        </Hint>
      </div>

      {content === null ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="size-5" />
        </div>
      ) : (
        <textarea
          value={content}
          readOnly={saving}
          onChange={(e) => setContent(e.target.value)}
          spellCheck={false}
          autoFocus
          aria-label={`Contents of ${file}`}
          className="min-h-0 flex-1 resize-none bg-transparent px-4 py-3 font-mono text-xs leading-5 text-foreground focus:outline-none"
          style={{ tabSize: 4 }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
              e.preventDefault();
              void save();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              requestClose();
            } else if (e.key === 'Tab') {
              e.preventDefault();
              const el = e.currentTarget;
              const { selectionStart, selectionEnd, value } = el;
              const next = `${value.slice(0, selectionStart)}\t${value.slice(selectionEnd)}`;
              setContent(next);
              requestAnimationFrame(() => {
                el.selectionStart = el.selectionEnd = selectionStart + 1;
              });
            }
          }}
        />
      )}
    </motion.section>
  );
}
