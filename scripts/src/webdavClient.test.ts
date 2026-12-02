import { describe, it, expect, vi, beforeEach } from "vitest";
import { createClient } from "webdav";

vi.mock("webdav", () => ({
  createClient: vi.fn(),
}));

function fakeClient() {
  return {
    getFileContents: vi.fn(),
    putFileContents: vi.fn(),
    moveFile: vi.fn(),
    deleteFile: vi.fn(),
    getDirectoryContents: vi.fn(),
  };
}

// Mirrors the webdav package's error shape: an Error carrying the HTTP status.
function httpError(status: number) {
  return Object.assign(new Error(`Invalid response: ${status}`), { status });
}

function notFound() {
  return httpError(404);
}

let client: ReturnType<typeof fakeClient>;

// webdavClient.ts caches its client lazily; re-importing per test with a
// fresh module registry keeps each test's mock client isolated.
async function loadWebdavClient() {
  vi.resetModules();
  client = fakeClient();
  vi.mocked(createClient).mockReturnValue(client as any);
  return import("./webdavClient");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loadOrder / saveOrder", () => {
  it("returns an empty array when _order.json doesn't exist", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockRejectedValue(notFound());

    expect(await dav.loadOrder("todo")).toEqual([]);
  });

  it("rethrows errors other than 404", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockRejectedValue(httpError(500));

    await expect(dav.loadOrder("todo")).rejects.toThrow("500");
  });

  it("parses the saved order file", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockResolvedValue(JSON.stringify(["a.md", "b.md"]));

    expect(await dav.loadOrder("todo")).toEqual(["a.md", "b.md"]);
  });

  it("persists the order as JSON", async () => {
    const dav = await loadWebdavClient();
    client.putFileContents.mockResolvedValue(undefined);

    await dav.saveOrder("todo", ["a.md", "b.md"]);

    expect(client.putFileContents).toHaveBeenCalledWith(
      "/todo/_order.json",
      JSON.stringify(["a.md", "b.md"]),
      { overwrite: true }
    );
  });
});

describe("listProjects", () => {
  it("returns an empty array when _projects.json doesn't exist", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockRejectedValue(notFound());

    expect(await dav.listProjects()).toEqual([]);
  });

  it("rethrows connection errors instead of returning an empty list", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockRejectedValue(new Error("connect ECONNREFUSED"));

    await expect(dav.listProjects()).rejects.toThrow("ECONNREFUSED");
  });

  it("parses the projects file", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockResolvedValue(JSON.stringify(["project-a", "project-b"]));

    expect(await dav.listProjects()).toEqual(["project-a", "project-b"]);
    expect(client.getFileContents).toHaveBeenCalledWith("/_projects.json", { format: "text" });
  });
});

describe("getIssue", () => {
  it("finds an issue by searching each column", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockImplementation((path: string) => {
      if (path === "/working/abc.md") return Promise.resolve("# Subject\n\nBody");
      return Promise.reject(notFound());
    });

    const issue = await dav.getIssue("abc");

    expect(issue).toEqual({ id: "abc", subject: "Subject", content: "Body", status: "working" });
  });

  it("returns pr and sessionId from the issue frontmatter", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockImplementation((path: string) => {
      if (path === "/todo/abc.md") {
        return Promise.resolve(
          "---\nproject: project-a\npr: https://github.com/org/repo/pull/4\nsessionId: sess-4\n---\n# Subject\n\nBody"
        );
      }
      return Promise.reject(notFound());
    });

    expect(await dav.getIssue("abc")).toEqual({
      id: "abc",
      subject: "Subject",
      content: "Body",
      status: "todo",
      project: "project-a",
      pr: "https://github.com/org/repo/pull/4",
      sessionId: "sess-4",
    });
  });

  it("returns flowType and environment from the issue frontmatter", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockImplementation((path: string) => {
      if (path === "/todo/abc.md") {
        return Promise.resolve(
          "---\nflowType: implement\nenvironment: cursor-cloud\n---\n# Subject\n\nBody"
        );
      }
      return Promise.reject(notFound());
    });

    expect(await dav.getIssue("abc")).toEqual({
      id: "abc",
      subject: "Subject",
      content: "Body",
      status: "todo",
      flowType: "implement",
      environment: "cursor-cloud",
    });
  });

  it("returns null when the id isn't in any column", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockRejectedValue(notFound());

    expect(await dav.getIssue("missing")).toBeNull();
  });

  it("rethrows errors other than 404", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockRejectedValue(httpError(401));

    await expect(dav.getIssue("abc")).rejects.toThrow("401");
  });
});

describe("listIssues", () => {
  it("rethrows a non-404 failure when listing the column", async () => {
    const dav = await loadWebdavClient();
    client.getDirectoryContents.mockRejectedValue(httpError(401));

    await expect(dav.listIssues("todo")).rejects.toThrow("401");
  });

  it("skips a single unreadable issue file instead of failing the whole column", async () => {
    const dav = await loadWebdavClient();
    client.getDirectoryContents.mockResolvedValue([
      { type: "file", basename: "flaky.md" },
      { type: "file", basename: "kept.md" },
    ]);
    client.getFileContents.mockImplementation((path: string) => {
      if (path === "/todo/kept.md") return Promise.resolve("# Kept\n\nBody");
      if (path === "/todo/flaky.md") return Promise.reject(httpError(500));
      return Promise.reject(notFound()); // no _order.json
    });

    const issues = await dav.listIssues("todo");

    expect(issues.map((i) => i.id)).toEqual(["kept"]);
  });
});

describe("createIssue", () => {
  it("writes the markdown file and leaves _order.json untouched when none exists yet", async () => {
    const dav = await loadWebdavClient();
    client.putFileContents.mockResolvedValue(undefined);
    client.getFileContents.mockRejectedValue(notFound()); // no _order.json

    const issue = await dav.createIssue("todo", "New issue", "body", "project-a");

    expect(issue.subject).toBe("New issue");
    expect(issue.content).toBe("body");
    expect(issue.status).toBe("todo");
    expect(issue.project).toBe("project-a");
    expect(client.putFileContents).toHaveBeenCalledTimes(1);
    expect(client.putFileContents).toHaveBeenCalledWith(
      `/todo/${issue.id}.md`,
      "---\nproject: project-a\n---\n# New issue\n\nbody\n",
      { overwrite: false }
    );
  });

  it("appends the new id to an existing order", async () => {
    const dav = await loadWebdavClient();
    client.putFileContents.mockResolvedValue(undefined);
    client.getFileContents.mockResolvedValue(JSON.stringify(["existing.md"]));

    const issue = await dav.createIssue("todo", "New issue", "body");

    expect(client.putFileContents).toHaveBeenCalledWith(
      "/todo/_order.json",
      JSON.stringify(["existing.md", `${issue.id}.md`]),
      { overwrite: true }
    );
  });
});

describe("updateIssue", () => {
  it("overwrites the file with the new content, preserving subject and project", async () => {
    const dav = await loadWebdavClient();
    client.putFileContents.mockResolvedValue(undefined);

    const issue = { id: "abc", subject: "Subject", content: "old", status: "todo" as const, project: "project-a" };
    const updated = await dav.updateIssue(issue, { content: "new content" });

    expect(updated.content).toBe("new content");
    expect(client.putFileContents).toHaveBeenCalledWith(
      "/todo/abc.md",
      "---\nproject: project-a\n---\n# Subject\n\nnew content\n",
      { overwrite: true }
    );
  });

  it("keeps pr and sessionId when rewriting the content", async () => {
    const dav = await loadWebdavClient();
    client.putFileContents.mockResolvedValue(undefined);

    const issue = {
      id: "abc",
      subject: "Subject",
      content: "old",
      status: "todo" as const,
      pr: "https://github.com/org/repo/pull/4",
      sessionId: "sess-4",
    };
    await dav.updateIssue(issue, { content: "new content" });

    expect(client.putFileContents).toHaveBeenCalledWith(
      "/todo/abc.md",
      "---\npr: https://github.com/org/repo/pull/4\nsessionId: sess-4\n---\n# Subject\n\nnew content\n",
      { overwrite: true }
    );
  });

  it("keeps workingDir and specLevel when rewriting the content", async () => {
    const dav = await loadWebdavClient();
    client.putFileContents.mockResolvedValue(undefined);

    const issue = {
      id: "abc",
      subject: "Subject",
      content: "old",
      status: "todo" as const,
      workingDir: "/home/me/repo",
      specLevel: "detailed",
    };
    await dav.updateIssue(issue, { content: "new content" });

    expect(client.putFileContents).toHaveBeenCalledWith(
      "/todo/abc.md",
      "---\nworkingDir: /home/me/repo\nspecLevel: detailed\n---\n# Subject\n\nnew content\n",
      { overwrite: true }
    );
  });

  it("keeps flowType and environment when rewriting the content", async () => {
    const dav = await loadWebdavClient();
    client.putFileContents.mockResolvedValue(undefined);

    const issue = {
      id: "abc",
      subject: "Subject",
      content: "old",
      status: "todo" as const,
      flowType: "implement",
      environment: "cursor-cloud",
    };
    await dav.updateIssue(issue, { content: "new content" });

    expect(client.putFileContents).toHaveBeenCalledWith(
      "/todo/abc.md",
      "---\nflowType: implement\nenvironment: cursor-cloud\n---\n# Subject\n\nnew content\n",
      { overwrite: true }
    );
  });

  it("replaces and removes frontmatter values, keeping the content", async () => {
    const dav = await loadWebdavClient();
    client.putFileContents.mockResolvedValue(undefined);

    const issue = { id: "abc", subject: "Subject", content: "body", status: "todo" as const, project: "project-a", sessionId: "sess-1" };
    const updated = await dav.updateIssue(issue, { project: "project-b", pr: "https://github.com/org/repo/pull/5", sessionId: "" });

    expect(updated.project).toBe("project-b");
    expect(client.putFileContents).toHaveBeenCalledWith(
      "/todo/abc.md",
      "---\nproject: project-b\npr: https://github.com/org/repo/pull/5\n---\n# Subject\n\nbody\n",
      { overwrite: true }
    );
  });
});

describe("changeIssueStatus", () => {
  it("inserts the issue at the top of the same column's order when the column doesn't change", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockResolvedValue(JSON.stringify(["a.md", "abc.md", "b.md"]));
    client.putFileContents.mockResolvedValue(undefined);

    const issue = { id: "abc", subject: "S", content: "", status: "todo" as const };
    const result = await dav.changeIssueStatus(issue, "todo");

    expect(result).toEqual(issue);
    expect(client.moveFile).not.toHaveBeenCalled();
    expect(client.putFileContents).toHaveBeenCalledWith(
      "/todo/_order.json",
      JSON.stringify(["abc.md", "a.md", "b.md"]),
      { overwrite: true }
    );
  });

  it("moves the file and reorders both the source and destination columns", async () => {
    const dav = await loadWebdavClient();
    client.moveFile.mockResolvedValue(undefined);
    client.putFileContents.mockResolvedValue(undefined);
    client.getFileContents.mockImplementation((path: string) => {
      if (path === "/todo/_order.json") return Promise.resolve(JSON.stringify(["abc.md", "x.md"]));
      if (path === "/done/_order.json") return Promise.resolve(JSON.stringify(["y.md"]));
      return Promise.reject(notFound());
    });

    const issue = { id: "abc", subject: "S", content: "", status: "todo" as const };
    const result = await dav.changeIssueStatus(issue, "done");

    expect(result.status).toBe("done");
    expect(client.moveFile).toHaveBeenCalledWith("/todo/abc.md", "/done/abc.md");
    expect(client.putFileContents).toHaveBeenCalledWith(
      "/todo/_order.json",
      JSON.stringify(["x.md"]),
      { overwrite: true }
    );
    expect(client.putFileContents).toHaveBeenCalledWith(
      "/done/_order.json",
      JSON.stringify(["abc.md", "y.md"]),
      { overwrite: true }
    );
  });
});

describe("archiveIssue", () => {
  it("moves the file to _archive/ and removes it from the source column's order", async () => {
    const dav = await loadWebdavClient();
    client.moveFile.mockResolvedValue(undefined);
    client.getFileContents.mockImplementation((path: string) => {
      if (path === "/todo/_order.json") return Promise.resolve(JSON.stringify(["abc.md", "x.md"]));
      return Promise.reject(notFound());
    });
    client.putFileContents.mockResolvedValue(undefined);

    const issue = { id: "abc", subject: "S", content: "", status: "todo" as const };
    await dav.archiveIssue(issue);

    expect(client.moveFile).toHaveBeenCalledWith("/todo/abc.md", "/_archive/abc.md");
    expect(client.putFileContents).toHaveBeenCalledWith(
      "/todo/_order.json",
      JSON.stringify(["x.md"]),
      { overwrite: true }
    );
  });
});

describe("unarchiveIssue", () => {
  it("moves the file from _archive/ into the given column and appends it to an existing order", async () => {
    const dav = await loadWebdavClient();
    client.moveFile.mockResolvedValue(undefined);
    client.putFileContents.mockResolvedValue(undefined);
    client.getFileContents.mockImplementation((path: string) => {
      if (path === "/_archive/abc.md") return Promise.resolve("# Subject\n\nBody");
      if (path === "/todo/_order.json") return Promise.resolve(JSON.stringify(["existing.md"]));
      return Promise.reject(notFound());
    });

    const issue = await dav.unarchiveIssue("abc", "todo");

    expect(issue).toEqual({ id: "abc", subject: "Subject", content: "Body", status: "todo" });
    expect(client.moveFile).toHaveBeenCalledWith("/_archive/abc.md", "/todo/abc.md");
    expect(client.putFileContents).toHaveBeenCalledWith(
      "/todo/_order.json",
      JSON.stringify(["existing.md", "abc.md"]),
      { overwrite: true }
    );
  });

  it("rejects when the archived file doesn't exist", async () => {
    const dav = await loadWebdavClient();
    client.getFileContents.mockRejectedValue(notFound());

    await expect(dav.unarchiveIssue("missing", "todo")).rejects.toThrow();
    expect(client.moveFile).not.toHaveBeenCalled();
  });
});

describe("listArchivedIssues", () => {
  it("returns an empty array when _archive/ doesn't exist", async () => {
    const dav = await loadWebdavClient();
    client.getDirectoryContents.mockRejectedValue(notFound());

    expect(await dav.listArchivedIssues()).toEqual([]);
  });

  it("rethrows errors other than 404", async () => {
    const dav = await loadWebdavClient();
    client.getDirectoryContents.mockRejectedValue(httpError(500));

    await expect(dav.listArchivedIssues()).rejects.toThrow("500");
  });

  it("skips a single unreadable archived file instead of failing the whole listing", async () => {
    const dav = await loadWebdavClient();
    client.getDirectoryContents.mockResolvedValue([
      { type: "file", basename: "flaky.md" },
      { type: "file", basename: "kept.md" },
    ]);
    client.getFileContents.mockImplementation((path: string) =>
      path === "/_archive/kept.md" ? Promise.resolve("# Kept\n\nBody") : Promise.reject(httpError(500))
    );

    const issues = await dav.listArchivedIssues();

    expect(issues.map((i) => i.id)).toEqual(["kept"]);
  });

  it("lists parsed issues from _archive/, without a status field", async () => {
    const dav = await loadWebdavClient();
    client.getDirectoryContents.mockResolvedValue([
      { type: "file", basename: "abc.md" },
      { type: "file", basename: "_order.json" },
    ]);
    client.getFileContents.mockImplementation((path: string) => {
      if (path === "/_archive/abc.md") return Promise.resolve("---\nproject: project-a\n---\n# Subject\n\nBody");
      return Promise.reject(notFound());
    });

    const issues = await dav.listArchivedIssues();

    expect(issues).toEqual([
      { id: "abc", subject: "Subject", content: "Body", project: "project-a" },
    ]);
  });
});
