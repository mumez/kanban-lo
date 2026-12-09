import { createMemo, createSignal, type Accessor } from "solid-js";
import { createStore, produce } from "solid-js/store";
import type { Column, Issue, ModalMode } from "../types";
import { COLUMNS } from "../types";
import { frontmatterOf, visibleColumns as columnsExceptHidden, type IssueFrontmatter } from "../lib/issue-format";
import * as dav from "../services/webdav";

// ----------------------------------------------------------------
// Issue store
// ----------------------------------------------------------------

const [issues, setIssues] = createStore<Issue[]>([]);

/** Columns omitted from the Web UI, from issues/_settings.json. Empty shows every column. */
const [hiddenStatuses, setHiddenStatuses] = createSignal<Column[]>([]);

/**
 * Spec-level choices from issues/_specLevels.json.
 * null when the file is absent — the edit field stays free text.
 */
const [specLevels, setSpecLevels] = createSignal<string[] | null>(null);

/**
 * Flow-type choices from issues/_flowTypes.json.
 * null when the file is absent — the edit field stays free text.
 */
const [flowTypes, setFlowTypes] = createSignal<string[] | null>(null);

/** Reload issues, the project list, board settings, spec levels, and flow types from WebDAV */
async function reload() {
  const [all, projectList, settings, levels, types] = await Promise.all([
    dav.loadAllIssues(),
    dav.loadProjects(),
    dav.loadSettings(),
    dav.loadSpecLevels(),
    dav.loadFlowTypes(),
  ]);
  setIssues(all);
  const list = Array.isArray(projectList) ? projectList : [];
  setProjects(list);
  // parseSettings already drops unknown names. A missing file is an empty list.
  setHiddenStatuses(settings?.hiddenStatuses ?? []);
  // Only an array means the file was present. Anything else keeps free-text entry.
  setSpecLevels(Array.isArray(levels) ? levels : null);
  setFlowTypes(Array.isArray(types) ? types : null);
  const selected = selectedProject();
  if (selected !== null && !list.includes(selected)) {
    setSelectedProject(null);
  }
}

// ----------------------------------------------------------------
// Project filter
// ----------------------------------------------------------------

/** Admin-maintained project list, from issues/_projects.json (read-only in the UI) */
const [projects, setProjects] = createSignal<string[]>([]);

const SELECTED_PROJECT_STORAGE_KEY = "kanban-lo:selectedProject";

function loadStoredSelectedProject(): string | null {
  try {
    return localStorage.getItem(SELECTED_PROJECT_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Currently selected project filter; null means "all". Persisted to localStorage so it survives a reload. */
const [selectedProject, setSelectedProjectSignal] = createSignal<string | null>(
  loadStoredSelectedProject()
);

function setSelectedProject(project: string | null) {
  setSelectedProjectSignal(project);
  try {
    if (project === null) {
      localStorage.removeItem(SELECTED_PROJECT_STORAGE_KEY);
    } else {
      localStorage.setItem(SELECTED_PROJECT_STORAGE_KEY, project);
    }
  } catch {
    // localStorage unavailable (e.g. disabled/private browsing) — selection just won't persist
  }
}

// ----------------------------------------------------------------
// Text search filter
// ----------------------------------------------------------------

/** Substring filter over subject/content, applied client-side only; empty string means "no filter" */
const [searchQuery, setSearchQuery] = createSignal("");

function matchesSearchQuery(issue: Issue, lowercasedQuery: string): boolean {
  if (!lowercasedQuery) return true;
  return (
    issue.subject.toLowerCase().includes(lowercasedQuery) ||
    issue.content.toLowerCase().includes(lowercasedQuery)
  );
}

// ----------------------------------------------------------------
// Loading / error state
// ----------------------------------------------------------------

const [loading, setLoading] = createSignal(false);
const [error, setError] = createSignal<string | null>(null);

async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  setLoading(true);
  setError(null);
  try {
    const result = await fn();
    return result;
  } catch (e) {
    setError(e instanceof Error ? e.message : String(e));
    return undefined;
  } finally {
    setLoading(false);
  }
}

// ----------------------------------------------------------------
// Modal state
// ----------------------------------------------------------------

interface ModalState {
  open: boolean;
  mode: ModalMode;
  column: Column;
  issue: Issue | null;
}

const [modal, setModal] = createStore<ModalState>({
  open: false,
  mode: "create",
  column: "todo",
  issue: null,
});

function openCreateModal(column: Column) {
  setModal({ open: true, mode: "create", column, issue: null });
}

function openEditModal(issue: Issue) {
  setModal({ open: true, mode: "edit", column: issue.status, issue });
}

function closeModal() {
  setModal({ open: false });
}

// ----------------------------------------------------------------
// View modal state (read-only, rendered Markdown)
// ----------------------------------------------------------------

interface ViewModalState {
  open: boolean;
  issue: Issue | null;
}

const [viewModal, setViewModal] = createStore<ViewModalState>({
  open: false,
  issue: null,
});

function openViewModal(issue: Issue) {
  setViewModal({ open: true, issue });
}

function closeViewModal() {
  setViewModal({ open: false });
}

// ----------------------------------------------------------------
// Actions
// ----------------------------------------------------------------

/** Initial load */
async function init() {
  await run(reload);
}

/** Create an issue */
async function addIssue(column: Column, subject: string, content: string, project?: string) {
  await run(async () => {
    const newIssue = await dav.createIssue(column, subject, content, project);
    setIssues(produce((draft) => draft.push(newIssue)));
  });
}

/**
 * Update an issue's text and optional frontmatter. A frontmatter field that
 * is omitted is cleared. Callers that only change the body (the view modal)
 * must pass the current values through.
 */
async function saveIssue(
  id: string,
  subject: string,
  content: string,
  frontmatter: IssueFrontmatter = {}
) {
  const idx = issues.findIndex((i) => i.id === id);
  if (idx === -1) return;

  const fields = frontmatterOf(frontmatter);
  const updated: Issue = { ...issues[idx], subject, content, ...fields };
  await run(async () => {
    await dav.updateIssue(updated);
    // Merging an undefined value deletes that key from the store, so a save
    // that omits a frontmatter field clears it.
    setIssues(idx, { subject, content, ...fields });
  });
}

/** Move an issue to another column, appending it to the end */
async function moveIssue(issueId: string, toColumn: Column) {
  const issue = issues.find((i) => i.id === issueId);
  if (!issue || issue.status === toColumn) return;
  await reorderIssue(issueId, toColumn, issuesByColumn(toColumn).length);
}

/**
 * Move an issue to a specific position within a column (same column for a
 * plain reorder, a different one when dragged across columns), and persist
 * the affected column(s)' order to _order.json.
 */
async function reorderIssue(issueId: string, toColumn: Column, toIndex: number) {
  const issue = issues.find((i) => i.id === issueId);
  if (!issue) return;
  const fromColumn = issue.status;

  const targetIds = issuesByColumn(toColumn)
    .map((i) => i.id)
    .filter((id) => id !== issueId);
  const clampedIndex = Math.max(0, Math.min(toIndex, targetIds.length));
  targetIds.splice(clampedIndex, 0, issueId);

  const sourceIds =
    fromColumn === toColumn
      ? targetIds
      : issuesByColumn(fromColumn)
          .map((i) => i.id)
          .filter((id) => id !== issueId);

  if (fromColumn === toColumn) {
    const currentIds = issuesByColumn(toColumn).map((i) => i.id);
    if (currentIds.join() === targetIds.join()) return; // dropped back in place
  }

  await run(async () => {
    if (fromColumn !== toColumn) {
      await dav.moveIssue(issue, toColumn);
    }

    const byId = new Map(issues.map((i) => [i.id, i]));
    const orderedIds = COLUMNS.flatMap((column) => {
      if (column === toColumn) return targetIds;
      if (column === fromColumn) return sourceIds;
      return issuesByColumn(column).map((i) => i.id);
    });
    setIssues(
      orderedIds.map((id) => {
        const original = byId.get(id)!;
        return id === issueId ? { ...original, status: toColumn } : original;
      })
    );

    await dav.saveOrder(toColumn, targetIds.map((id) => `${id}.md`));
    if (fromColumn !== toColumn) {
      await dav.saveOrder(fromColumn, sourceIds.map((id) => `${id}.md`));
    }
  });
}

/** Delete an issue */
async function removeIssue(issue: Issue) {
  await run(async () => {
    await dav.deleteIssue(issue);
    setIssues((prev) => prev.filter((i) => i.id !== issue.id));
  });
}

/** Archive an issue (moves it out of the board entirely, into _archive/) */
async function archiveIssue(issue: Issue) {
  await run(async () => {
    await dav.archiveIssue(issue);
    setIssues((prev) => prev.filter((i) => i.id !== issue.id));
  });
}

/**
 * Issues filtered by column (derived getter). Deliberately ignores the
 * project filter — reorderIssue relies on this for the full per-column id
 * list it writes to _order.json, so filtering here would drop issues hidden
 * by the project filter from that file. Use `visibleIssuesByColumn` for
 * rendering instead.
 */
function issuesByColumn(column: Column): Issue[] {
  return issues.filter((i) => i.status === column);
}

/**
 * Issues to render for a column: issuesByColumn narrowed by the selected
 * project filter and search query. Unclassified issues (no project) are
 * always shown regardless of the project filter. One memo per column so the
 * filter runs once per change, even though each column reads it from several
 * reactive sites.
 */
const visibleByColumn = Object.fromEntries(
  COLUMNS.map((column) => [
    column,
    createMemo(() => {
      const project = selectedProject();
      const query = searchQuery().toLowerCase();
      return issuesByColumn(column).filter(
        (i) => (project === null || !i.project || i.project === project) && matchesSearchQuery(i, query)
      );
    }),
  ])
) as Record<Column, Accessor<Issue[]>>;

function visibleIssuesByColumn(column: Column): Issue[] {
  return visibleByColumn[column]();
}

// ----------------------------------------------------------------
// Exports
// ----------------------------------------------------------------

export const kanbanStore = {
  // state
  get issues() {
    return issues;
  },
  get loading() {
    return loading();
  },
  get error() {
    return error();
  },
  get modal() {
    return modal;
  },
  get viewModal() {
    return viewModal;
  },
  get projects() {
    return projects();
  },
  get specLevels() {
    return specLevels();
  },
  get flowTypes() {
    return flowTypes();
  },
  get selectedProject() {
    return selectedProject();
  },
  get searchQuery() {
    return searchQuery();
  },

  // derived
  issuesByColumn,
  visibleIssuesByColumn,
  get visibleColumns() {
    return columnsExceptHidden(hiddenStatuses());
  },
  /** Where a new issue lands: the first column still shown, or todo when none are. */
  get defaultCreateColumn() {
    return columnsExceptHidden(hiddenStatuses())[0] ?? "todo";
  },

  // modal actions
  openCreateModal,
  openEditModal,
  closeModal,
  openViewModal,
  closeViewModal,

  // data actions
  init,
  addIssue,
  saveIssue,
  moveIssue,
  reorderIssue,
  removeIssue,
  archiveIssue,
  reload,
  setSelectedProject,
  setSearchQuery,
};
