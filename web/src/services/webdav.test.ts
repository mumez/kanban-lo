import { describe, it, expect, vi } from "vitest";
import { createClient } from "webdav";
import { parseMarkdown, serializeMarkdown, generateId, sortByOrder } from "./webdav";
import type { Issue } from "../types";

vi.mock("webdav", () => ({
  createClient: vi.fn(),
}));

function issue(id: string): Issue {
  return { id, subject: id, content: "", status: "todo" };
}

describe("parseMarkdown", () => {
  it("splits the H1 subject from the body", () => {
    expect(parseMarkdown("# Fix login bug\n\nSteps to reproduce...")).toEqual({
      subject: "Fix login bug",
      content: "Steps to reproduce...",
    });
  });

  it("trims trailing whitespace from the body", () => {
    expect(parseMarkdown("# Title\n\nBody\n\n\n")).toEqual({
      subject: "Title",
      content: "Body",
    });
  });

  it("returns an empty body when there is no content after the subject", () => {
    expect(parseMarkdown("# Title only\n")).toEqual({
      subject: "Title only",
      content: "",
    });
  });

  it("returns an empty subject when there is no H1", () => {
    expect(parseMarkdown("Just a body, no heading")).toEqual({
      subject: "",
      content: "Just a body, no heading",
    });
  });

  it("extracts the project from a YAML frontmatter block", () => {
    expect(parseMarkdown("---\nproject: project-a\n---\n# Title\n\nBody")).toEqual({
      subject: "Title",
      content: "Body",
      project: "project-a",
    });
  });

  it("handles CRLF line endings when parsing frontmatter", () => {
    expect(
      parseMarkdown("---\r\nproject: project-a\r\n---\r\n# Title\r\n\r\nBody")
    ).toEqual({
      subject: "Title",
      content: "Body",
      project: "project-a",
    });
  });

  it("omits project when there is no frontmatter block", () => {
    expect(parseMarkdown("# Title\n\nBody")).toEqual({
      subject: "Title",
      content: "Body",
    });
  });

  it("extracts optional pr and sessionId from frontmatter", () => {
    expect(
      parseMarkdown(
        "---\nproject: project-a\npr: https://github.com/org/repo/pull/7\nsessionId: sess-7\n---\n# Title\n\nBody"
      )
    ).toEqual({
      subject: "Title",
      content: "Body",
      project: "project-a",
      pr: "https://github.com/org/repo/pull/7",
      sessionId: "sess-7",
    });
  });

  it("keeps a pr URL that contains colons", () => {
    expect(parseMarkdown("---\npr: https://example.com/org/repo/pull/1\n---\n# Title\n")).toEqual({
      subject: "Title",
      content: "",
      pr: "https://example.com/org/repo/pull/1",
    });
  });

  it("extracts optional workingDir and specLevel from frontmatter", () => {
    expect(
      parseMarkdown("---\nworkingDir: /home/me/repo\nspecLevel: detailed\n---\n# Title\n\nBody")
    ).toEqual({
      subject: "Title",
      content: "Body",
      workingDir: "/home/me/repo",
      specLevel: "detailed",
    });
  });

  it("omits blank workingDir and specLevel values", () => {
    expect(parseMarkdown("---\nworkingDir:\nspecLevel:   \n---\n# Title\n\nBody")).toEqual({
      subject: "Title",
      content: "Body",
    });
  });

  it("omits blank pr and sessionId values", () => {
    expect(parseMarkdown("---\npr:\nsessionId:   \n---\n# Title\n\nBody")).toEqual({
      subject: "Title",
      content: "Body",
    });
  });

  it("extracts optional flowType and environment from frontmatter", () => {
    expect(
      parseMarkdown("---\nflowType: implement\nenvironment: cursor-cloud\n---\n# Title\n\nBody")
    ).toEqual({
      subject: "Title",
      content: "Body",
      flowType: "implement",
      environment: "cursor-cloud",
    });
  });

  it("omits blank flowType and environment values", () => {
    expect(parseMarkdown("---\nflowType:\nenvironment:   \n---\n# Title\n\nBody")).toEqual({
      subject: "Title",
      content: "Body",
    });
  });
});

describe("serializeMarkdown", () => {
  it("renders subject and content as an H1 followed by the body", () => {
    expect(serializeMarkdown("Title", "Body text")).toBe("# Title\n\nBody text\n");
  });

  it("omits the blank separator when content is empty", () => {
    expect(serializeMarkdown("Title", "")).toBe("# Title\n");
  });

  it("trims surrounding whitespace from content", () => {
    expect(serializeMarkdown("Title", "  Body  \n")).toBe("# Title\n\nBody\n");
  });

  it("prefixes a YAML frontmatter block when a project is given", () => {
    expect(serializeMarkdown("Title", "Body", { project: "project-a" })).toBe(
      "---\nproject: project-a\n---\n# Title\n\nBody\n"
    );
  });

  it("omits frontmatter when no project is given", () => {
    expect(serializeMarkdown("Title", "Body")).toBe("# Title\n\nBody\n");
  });

  it("writes pr and sessionId into frontmatter and skips blank values", () => {
    expect(
      serializeMarkdown("Title", "Body", {
        project: "project-a",
        pr: " https://github.com/org/repo/pull/7 ",
        sessionId: "sess-7",
      })
    ).toBe(
      "---\nproject: project-a\npr: https://github.com/org/repo/pull/7\nsessionId: sess-7\n---\n# Title\n\nBody\n"
    );
    expect(serializeMarkdown("Title", "", { pr: "  ", sessionId: "" })).toBe("# Title\n");
  });

  it("writes workingDir and specLevel between project and pr", () => {
    expect(
      serializeMarkdown("Title", "Body", {
        project: "project-a",
        workingDir: "/home/me/repo",
        specLevel: "detailed",
        pr: "https://github.com/org/repo/pull/7",
        sessionId: "sess-7",
      })
    ).toBe(
      "---\nproject: project-a\nworkingDir: /home/me/repo\nspecLevel: detailed\npr: https://github.com/org/repo/pull/7\nsessionId: sess-7\n---\n# Title\n\nBody\n"
    );
    expect(serializeMarkdown("Title", "", { workingDir: " ", specLevel: "" })).toBe("# Title\n");
  });

  it("writes a frontmatter block when only sessionId is set", () => {
    expect(serializeMarkdown("Title", "Body", { sessionId: "sess-1" })).toBe(
      "---\nsessionId: sess-1\n---\n# Title\n\nBody\n"
    );
  });

  it("writes flowType and environment after sessionId and skips blank values", () => {
    expect(
      serializeMarkdown("Title", "Body", {
        project: "project-a",
        sessionId: "sess-7",
        flowType: " implement ",
        environment: "cursor-cloud",
      })
    ).toBe(
      "---\nproject: project-a\nsessionId: sess-7\nflowType: implement\nenvironment: cursor-cloud\n---\n# Title\n\nBody\n"
    );
    expect(serializeMarkdown("Title", "", { flowType: "  ", environment: "" })).toBe("# Title\n");
  });
});

describe("generateId", () => {
  it("builds a slug from the subject, prefixed with a timestamp", () => {
    const id = generateId("Fix Login Bug!!");
    expect(id).toMatch(/^\d+-fix-login-bug$/);
  });

  it("keeps CJK characters in the slug", () => {
    const id = generateId("ログイン修正");
    expect(id).toMatch(/^\d+-ログイン修正$/);
  });

  it("falls back to 'issue' when the subject has no sluggable characters", () => {
    const id = generateId("!!!");
    expect(id).toMatch(/^\d+-issue$/);
  });
});

describe("sortByOrder", () => {
  it("returns issues unchanged when there is no saved order", () => {
    const issues = [issue("a"), issue("b")];
    expect(sortByOrder(issues, [])).toEqual(issues);
  });

  it("orders issues per the saved '{id}.md' filename list", () => {
    const issues = [issue("a"), issue("b"), issue("c")];
    const sorted = sortByOrder(issues, ["c.md", "a.md", "b.md"]);
    expect(sorted.map((i) => i.id)).toEqual(["c", "a", "b"]);
  });

  it("appends issues missing from the order, preserving their original relative order", () => {
    const issues = [issue("a"), issue("b"), issue("c"), issue("d")];
    const sorted = sortByOrder(issues, ["b.md"]);
    expect(sorted.map((i) => i.id)).toEqual(["b", "a", "c", "d"]);
  });

  it("ignores order entries for issues that no longer exist", () => {
    const issues = [issue("a"), issue("b")];
    const sorted = sortByOrder(issues, ["ghost.md", "b.md", "a.md"]);
    expect(sorted.map((i) => i.id)).toEqual(["b", "a"]);
  });
});

// Mirrors the webdav package's error shape: an Error carrying the HTTP status.
function httpError(status: number) {
  return Object.assign(new Error(`Invalid response: ${status}`), { status });
}

function fakeClient() {
  return {
    getFileContents: vi.fn(),
    getDirectoryContents: vi.fn(),
    putFileContents: vi.fn(),
  };
}

let client: ReturnType<typeof fakeClient>;

// webdav.ts caches its client lazily; re-importing with a fresh module
// registry keeps each test's mock client isolated.
async function loadWebdavService() {
  vi.resetModules();
  client = fakeClient();
  vi.mocked(createClient).mockReturnValue(client as any);
  return import("./webdav");
}

describe("not-found handling", () => {
  it("treats a missing _projects.json as no projects", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockRejectedValue(httpError(404));

    expect(await dav.loadProjects()).toEqual([]);
  });

  it("rethrows a non-404 failure when loading projects", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockRejectedValue(new Error("Failed to fetch"));

    await expect(dav.loadProjects()).rejects.toThrow("Failed to fetch");
  });

  it("treats a missing _settings.json as no hidden statuses", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockRejectedValue(httpError(404));

    expect(await dav.loadSettings()).toEqual({ hiddenStatuses: [] });
  });

  it("reads hiddenStatuses from _settings.json", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockResolvedValue('{"hiddenStatuses":["reviewing","nope"]}');

    expect(await dav.loadSettings()).toEqual({ hiddenStatuses: ["reviewing"] });
    expect(client.getFileContents).toHaveBeenCalledWith("/_settings.json", { format: "text" });
  });

  it("rethrows invalid settings JSON", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockResolvedValue("{");

    await expect(dav.loadSettings()).rejects.toThrow();
  });

  it("rethrows a non-404 failure when loading settings", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockRejectedValue(new Error("Failed to fetch"));

    await expect(dav.loadSettings()).rejects.toThrow("Failed to fetch");
  });

  it("treats a missing _specLevels.json as free-text entry", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockRejectedValue(httpError(404));

    expect(await dav.loadSpecLevels()).toBeNull();
  });

  it("reads spec level choices from _specLevels.json", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockResolvedValue('["", " memo ", 1, "memo", "refining", "clear"]');

    expect(await dav.loadSpecLevels()).toEqual(["", "memo", "refining", "clear"]);
    expect(client.getFileContents).toHaveBeenCalledWith("/_specLevels.json", { format: "text" });
  });

  it("treats a non-array spec level document as a dropdown with no choices", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockResolvedValue('{"levels":["memo"]}');

    expect(await dav.loadSpecLevels()).toEqual([]);
  });

  it("rethrows invalid spec level JSON", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockResolvedValue("{");

    await expect(dav.loadSpecLevels()).rejects.toThrow();
  });

  it("rethrows a non-404 failure when loading spec levels", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockRejectedValue(new Error("Failed to fetch"));

    await expect(dav.loadSpecLevels()).rejects.toThrow("Failed to fetch");
  });

  it("treats a missing _flowTypes.json as free-text entry", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockRejectedValue(httpError(404));

    expect(await dav.loadFlowTypes()).toBeNull();
  });

  it("reads flow type choices from _flowTypes.json", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockResolvedValue(
      '["", " feature-dev ", 1, "feature-dev", "hotfix", "refactoring"]'
    );

    expect(await dav.loadFlowTypes()).toEqual(["", "feature-dev", "hotfix", "refactoring"]);
    expect(client.getFileContents).toHaveBeenCalledWith("/_flowTypes.json", { format: "text" });
  });

  it("treats a non-array flow type document as a dropdown with no choices", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockResolvedValue('{"types":["hotfix"]}');

    expect(await dav.loadFlowTypes()).toEqual([]);
  });

  it("rethrows invalid flow type JSON", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockResolvedValue("{");

    await expect(dav.loadFlowTypes()).rejects.toThrow();
  });

  it("rethrows a non-404 failure when loading flow types", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockRejectedValue(new Error("Failed to fetch"));

    await expect(dav.loadFlowTypes()).rejects.toThrow("Failed to fetch");
  });

  it("treats a missing _order.json as no saved order", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockRejectedValue(httpError(404));

    expect(await dav.loadOrder("todo")).toEqual([]);
  });

  it("rethrows a non-404 failure when loading the order", async () => {
    const dav = await loadWebdavService();
    client.getFileContents.mockRejectedValue(httpError(500));

    await expect(dav.loadOrder("todo")).rejects.toThrow("500");
  });

  it("treats a missing column directory as an empty column", async () => {
    const dav = await loadWebdavService();
    client.getDirectoryContents.mockRejectedValue(httpError(404));

    expect(await dav.listIssues("todo")).toEqual([]);
  });

  it("rethrows a non-404 failure when listing a column", async () => {
    const dav = await loadWebdavService();
    client.getDirectoryContents.mockRejectedValue(httpError(401));

    await expect(dav.listIssues("todo")).rejects.toThrow("401");
  });

  it("skips an issue file that disappeared after the listing", async () => {
    const dav = await loadWebdavService();
    client.getDirectoryContents.mockResolvedValue([
      { type: "file", basename: "gone.md" },
      { type: "file", basename: "kept.md" },
    ]);
    client.getFileContents.mockImplementation((path: string) =>
      path === "/todo/kept.md" ? Promise.resolve("# Kept\n\nBody") : Promise.reject(httpError(404))
    );

    const issues = await dav.listIssues("todo");

    expect(issues.map((i) => i.id)).toEqual(["kept"]);
  });

  it("skips a single unreadable issue file instead of failing the whole column", async () => {
    const dav = await loadWebdavService();
    client.getDirectoryContents.mockResolvedValue([
      { type: "file", basename: "flaky.md" },
      { type: "file", basename: "kept.md" },
    ]);
    client.getFileContents.mockImplementation((path: string) => {
      if (path === "/todo/kept.md") return Promise.resolve("# Kept\n\nBody");
      if (path === "/todo/flaky.md") return Promise.reject(httpError(500));
      return Promise.reject(httpError(404)); // no _order.json
    });

    const issues = await dav.listIssues("todo");

    expect(issues.map((i) => i.id)).toEqual(["kept"]);
  });

  it("reads optional pr and sessionId frontmatter onto the listed issue", async () => {
    const dav = await loadWebdavService();
    client.getDirectoryContents.mockResolvedValue([{ type: "file", basename: "1-with-pr.md" }]);
    client.getFileContents.mockImplementation((path: string) => {
      if (path === "/todo/1-with-pr.md") {
        return Promise.resolve(
          "---\npr: https://github.com/org/repo/pull/7\nsessionId: sess-7\n---\n# Linked\n\nBody"
        );
      }
      return Promise.reject(httpError(404));
    });

    expect(await dav.listIssues("todo")).toEqual([
      {
        id: "1-with-pr",
        subject: "Linked",
        content: "Body",
        status: "todo",
        pr: "https://github.com/org/repo/pull/7",
        sessionId: "sess-7",
      },
    ]);
  });

  it("reads optional flowType and environment frontmatter onto the listed issue", async () => {
    const dav = await loadWebdavService();
    client.getDirectoryContents.mockResolvedValue([{ type: "file", basename: "1-flow.md" }]);
    client.getFileContents.mockImplementation((path: string) => {
      if (path === "/todo/1-flow.md") {
        return Promise.resolve(
          "---\nflowType: implement\nenvironment: cursor-cloud\n---\n# Linked\n\nBody"
        );
      }
      return Promise.reject(httpError(404));
    });

    expect(await dav.listIssues("todo")).toEqual([
      {
        id: "1-flow",
        subject: "Linked",
        content: "Body",
        status: "todo",
        flowType: "implement",
        environment: "cursor-cloud",
      },
    ]);
  });
});

describe("updateIssue", () => {
  it("writes pr and sessionId into frontmatter", async () => {
    const dav = await loadWebdavService();
    client.putFileContents.mockResolvedValue(undefined);

    await dav.updateIssue({
      id: "1",
      subject: "Linked",
      content: "Body",
      status: "working",
      project: "project-a",
      pr: "https://github.com/org/repo/pull/7",
      sessionId: "sess-7",
    });

    expect(client.putFileContents).toHaveBeenCalledWith(
      "/working/1.md",
      "---\nproject: project-a\npr: https://github.com/org/repo/pull/7\nsessionId: sess-7\n---\n# Linked\n\nBody\n",
      { overwrite: true }
    );
  });

  it("writes flowType and environment into frontmatter", async () => {
    const dav = await loadWebdavService();
    client.putFileContents.mockResolvedValue(undefined);

    await dav.updateIssue({
      id: "1",
      subject: "Linked",
      content: "Body",
      status: "working",
      sessionId: "sess-7",
      flowType: "implement",
      environment: "cursor-cloud",
    });

    expect(client.putFileContents).toHaveBeenCalledWith(
      "/working/1.md",
      "---\nsessionId: sess-7\nflowType: implement\nenvironment: cursor-cloud\n---\n# Linked\n\nBody\n",
      { overwrite: true }
    );
  });

  it("omits frontmatter keys whose values are blank", async () => {
    const dav = await loadWebdavService();
    client.putFileContents.mockResolvedValue(undefined);

    await dav.updateIssue({
      id: "1",
      subject: "Title",
      content: "Body",
      status: "todo",
      pr: "  ",
      sessionId: "",
    });

    expect(client.putFileContents).toHaveBeenCalledWith("/todo/1.md", "# Title\n\nBody\n", {
      overwrite: true,
    });
  });
});
