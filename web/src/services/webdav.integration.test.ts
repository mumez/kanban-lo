import { describe, it, expect, afterEach } from "vitest";
import * as dav from "./webdav";
import type { Column, Issue } from "../types";

/**
 * Exercises services/webdav.ts against a real WebDAV server.
 * Requires `docker compose up -d` (from the repo root) to be running,
 * and VITE_DAV_BASE pointed at it — see .env.integration.
 */
describe("webdav service (integration)", () => {
  const cleanup: { column: Column; id: string }[] = [];

  afterEach(async () => {
    for (const { column, id } of cleanup.splice(0)) {
      await dav.deleteIssue({ id, subject: "", content: "", status: column }).catch(() => {});
    }
  });

  it("creates an issue that shows up when listing its column", async () => {
    const created = await dav.createIssue("todo", `Integration ${Date.now()}`, "hello");
    cleanup.push({ column: "todo", id: created.id });

    const todoIssues = await dav.listIssues("todo");
    expect(todoIssues).toContainEqual(created);
  });

  it("persists content updates written with updateIssue", async () => {
    const created = await dav.createIssue("todo", `Integration ${Date.now()}`, "original");
    cleanup.push({ column: "todo", id: created.id });

    await dav.updateIssue({ ...created, content: "updated" });

    const todoIssues = await dav.listIssues("todo");
    expect(todoIssues.find((i) => i.id === created.id)?.content).toBe("updated");
  });

  it("moves an issue's file between column directories", async () => {
    const created = await dav.createIssue("todo", `Integration ${Date.now()}`, "body");

    const moved = await dav.moveIssue(created, "working");
    cleanup.push({ column: "working", id: moved.id });

    expect((await dav.listIssues("todo")).some((i) => i.id === created.id)).toBe(false);
    expect((await dav.listIssues("working")).some((i) => i.id === moved.id)).toBe(true);
  });

  it("removes the file so it no longer appears in listings", async () => {
    const created = await dav.createIssue("todo", `Integration ${Date.now()}`, "body");

    await dav.deleteIssue(created);

    expect((await dav.listIssues("todo")).some((i) => i.id === created.id)).toBe(false);
  });

  it("moves an archived issue's file out of its column", async () => {
    const created = await dav.createIssue("todo", `Integration ${Date.now()}`, "body");

    await dav.archiveIssue(created);

    expect((await dav.listIssues("todo")).some((i) => i.id === created.id)).toBe(false);
  });

  it("round-trips a project set on createIssue and preserved through updateIssue", async () => {
    const created = await dav.createIssue(
      "todo",
      `Integration project ${Date.now()}`,
      "body",
      "project-a"
    );
    cleanup.push({ column: "todo", id: created.id });
    expect(created.project).toBe("project-a");

    await dav.updateIssue({ ...created, content: "updated" });

    const todoIssues = await dav.listIssues("todo");
    expect(todoIssues.find((i) => i.id === created.id)?.project).toBe("project-a");
  });

  it("loads the admin-maintained project list from _projects.json", async () => {
    const projects = await dav.loadProjects();
    expect(Array.isArray(projects)).toBe(true);
  });

  it("loads spec level choices from _specLevels.json", async () => {
    const levels = await dav.loadSpecLevels();
    expect(Array.isArray(levels)).toBe(true);
    expect(levels).toContain("memo");
  });

  it("loads flow type choices from _flowTypes.json", async () => {
    const types = await dav.loadFlowTypes();
    expect(Array.isArray(types)).toBe(true);
    expect(types).toContain("feature-dev");
  });

  it("aggregates issues from every column via loadAllIssues", async () => {
    const inTodo = await dav.createIssue("todo", `Integration todo ${Date.now()}`, "");
    cleanup.push({ column: "todo", id: inTodo.id });
    const inDone = await dav.createIssue("done", `Integration done ${Date.now()}`, "");
    cleanup.push({ column: "done", id: inDone.id });

    const all = await dav.loadAllIssues();

    const byId = (i: Issue) => [inTodo.id, inDone.id].includes(i.id);
    expect(all.filter(byId)).toHaveLength(2);
  });

  describe("column ordering (_order.json)", () => {
    afterEach(async () => {
      // Leave the column without an explicit order for other tests/manual use.
      await dav.saveOrder("todo", []);
    });

    it("round-trips an order written with saveOrder", async () => {
      const a = await dav.createIssue("todo", `Order A ${Date.now()}`, "");
      cleanup.push({ column: "todo", id: a.id });
      const b = await dav.createIssue("todo", `Order B ${Date.now()}`, "");
      cleanup.push({ column: "todo", id: b.id });

      await dav.saveOrder("todo", [`${b.id}.md`, `${a.id}.md`]);

      expect(await dav.loadOrder("todo")).toEqual([`${b.id}.md`, `${a.id}.md`]);
    });

    it("lists issues sorted by the saved order", async () => {
      const a = await dav.createIssue("todo", `Order A ${Date.now()}`, "");
      cleanup.push({ column: "todo", id: a.id });
      const b = await dav.createIssue("todo", `Order B ${Date.now()}`, "");
      cleanup.push({ column: "todo", id: b.id });

      await dav.saveOrder("todo", [`${b.id}.md`, `${a.id}.md`]);

      const ordered = (await dav.listIssues("todo")).filter(
        (i) => i.id === a.id || i.id === b.id
      );
      expect(ordered.map((i) => i.id)).toEqual([b.id, a.id]);
    });
  });

  describe("keeping _order.json in sync", () => {
    afterEach(async () => {
      // Leave the column without an explicit order for other tests/manual use.
      await dav.saveOrder("todo", []);
    });

    it("appends newly created issues to an existing order", async () => {
      const a = await dav.createIssue("todo", `Sync A ${Date.now()}`, "");
      cleanup.push({ column: "todo", id: a.id });
      await dav.saveOrder("todo", [`${a.id}.md`]);

      const b = await dav.createIssue("todo", `Sync B ${Date.now()}`, "");
      cleanup.push({ column: "todo", id: b.id });

      expect(await dav.loadOrder("todo")).toEqual([`${a.id}.md`, `${b.id}.md`]);
    });

    it("leaves the order empty when creating issues into a column with no explicit order", async () => {
      const a = await dav.createIssue("todo", `Sync C ${Date.now()}`, "");
      cleanup.push({ column: "todo", id: a.id });
      const b = await dav.createIssue("todo", `Sync D ${Date.now()}`, "");
      cleanup.push({ column: "todo", id: b.id });

      expect(await dav.loadOrder("todo")).toEqual([]);
    });

    it("removes a deleted issue from an existing order", async () => {
      const a = await dav.createIssue("todo", `Sync E ${Date.now()}`, "");
      const b = await dav.createIssue("todo", `Sync F ${Date.now()}`, "");
      cleanup.push({ column: "todo", id: b.id });
      await dav.saveOrder("todo", [`${a.id}.md`, `${b.id}.md`]);

      await dav.deleteIssue(a);

      expect(await dav.loadOrder("todo")).toEqual([`${b.id}.md`]);
    });

    it("removes an archived issue from an existing order", async () => {
      const a = await dav.createIssue("todo", `Sync G ${Date.now()}`, "");
      const b = await dav.createIssue("todo", `Sync H ${Date.now()}`, "");
      cleanup.push({ column: "todo", id: b.id });
      await dav.saveOrder("todo", [`${a.id}.md`, `${b.id}.md`]);

      await dav.archiveIssue(a);

      expect(await dav.loadOrder("todo")).toEqual([`${b.id}.md`]);
    });
  });
});
