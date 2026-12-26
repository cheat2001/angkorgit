import { create } from 'zustand';

export interface EditorDraft {
  original: string;
  content: string;
}

interface EditorDraftState {
  drafts: Record<string, Record<string, EditorDraft>>;
  open: Record<string, string>;
  keep: (repo: string, file: string, draft: EditorDraft) => void;
  drop: (repo: string, file: string) => void;
}

export const useEditorDrafts = create<EditorDraftState>((set) => ({
  drafts: {},
  open: {},
  keep: (repo, file, draft) =>
    set((s) => ({
      drafts: { ...s.drafts, [repo]: { ...s.drafts[repo], [file]: draft } },
      open: { ...s.open, [repo]: file },
    })),
  drop: (repo, file) =>
    set((s) => {
      if (!s.drafts[repo]?.[file]) return s;
      const files = { ...s.drafts[repo] };
      delete files[file];
      const open = { ...s.open };
      if (open[repo] === file) delete open[repo];
      return { drafts: { ...s.drafts, [repo]: files }, open };
    }),
}));

export const editorDraft = (repo: string, file: string): EditorDraft | null =>
  useEditorDrafts.getState().drafts[repo]?.[file] ?? null;

export const unsavedEditorFile = (repo: string): string | null =>
  useEditorDrafts.getState().open[repo] ?? null;
