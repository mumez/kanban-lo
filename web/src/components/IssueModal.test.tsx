import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@solidjs/testing-library";
import IssueModal from "./IssueModal";
import { kanbanStore } from "../store/kanban";
import * as dav from "../services/webdav";
import type { Issue } from "../types";

vi.mock("../services/webdav");

/** saveIssue/moveIssue only act on issues already present in the store,
 *  so edit tests must seed the store before opening the edit modal. */
async function seedAndEdit(issue: Issue) {
  vi.mocked(dav.loadAllIssues).mockResolvedValue([issue]);
  await kanbanStore.reload();
  kanbanStore.openEditModal(kanbanStore.issues[0]);
}

describe("IssueModal", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    kanbanStore.closeModal();
    kanbanStore.setSelectedProject(null);
    vi.mocked(dav.loadAllIssues).mockResolvedValue([]);
    vi.mocked(dav.loadProjects).mockResolvedValue([]);
    vi.mocked(dav.loadSettings).mockResolvedValue({ hiddenStatuses: [] });
    vi.mocked(dav.loadSpecLevels).mockResolvedValue(null);
    vi.mocked(dav.loadFlowTypes).mockResolvedValue(null);
    await kanbanStore.reload();
  });

  it("is not rendered when the modal is closed", () => {
    render(() => <IssueModal />);
    expect(screen.queryByText("New Issue")).not.toBeInTheDocument();
  });

  it("creates an issue in the target column from the entered fields", async () => {
    vi.mocked(dav.createIssue).mockResolvedValue({
      id: "1-test-issue",
      subject: "Test issue",
      content: "Some details",
      status: "todo",
    });

    kanbanStore.openCreateModal("todo");
    render(() => <IssueModal />);

    fireEvent.input(screen.getByPlaceholderText("Enter issue title..."), {
      target: { value: "Test issue" },
    });
    fireEvent.input(screen.getByPlaceholderText(/Enter details/), {
      target: { value: "Some details" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(dav.createIssue).toHaveBeenCalledWith(
        "todo",
        "Test issue",
        "Some details",
        undefined
      )
    );
    await waitFor(() => expect(kanbanStore.modal.open).toBe(false));
  });

  it("prefills the fields with the issue being edited", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "working" };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    expect(screen.getByDisplayValue("Existing")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Body")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("saves edits without moving when the column is unchanged", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "working" };
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);

    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.input(screen.getByPlaceholderText("Enter issue title..."), {
      target: { value: "Updated title" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(dav.updateIssue).toHaveBeenCalledWith(
        expect.objectContaining({ id: "1", subject: "Updated title" })
      )
    );
    expect(dav.moveIssue).not.toHaveBeenCalled();
  });

  it("moves the issue before saving when the column is changed", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "working" };
    vi.mocked(dav.moveIssue).mockResolvedValue({ ...issue, status: "done" });
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);

    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "done" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(dav.moveIssue).toHaveBeenCalledWith(issue, "done"));
    await waitFor(() => expect(dav.updateIssue).toHaveBeenCalled());
  });

  it("submits the selected project when a project list is available", async () => {
    vi.mocked(dav.loadAllIssues).mockResolvedValue([]);
    vi.mocked(dav.loadProjects).mockResolvedValue(["project-a", "project-b"]);
    await kanbanStore.reload();

    vi.mocked(dav.createIssue).mockResolvedValue({
      id: "1",
      subject: "Test issue",
      content: "",
      status: "todo",
      project: "project-b",
    });

    kanbanStore.openCreateModal("todo");
    render(() => <IssueModal />);

    fireEvent.input(screen.getByPlaceholderText("Enter issue title..."), {
      target: { value: "Test issue" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Project" }), { target: { value: "project-b" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(dav.createIssue).toHaveBeenCalledWith("todo", "Test issue", "", "project-b")
    );
  });

  it("prefills the project select with the active project filter when creating", async () => {
    vi.mocked(dav.loadAllIssues).mockResolvedValue([]);
    vi.mocked(dav.loadProjects).mockResolvedValue(["project-a", "project-b"]);
    await kanbanStore.reload();
    kanbanStore.setSelectedProject("project-b");

    kanbanStore.openCreateModal("todo");
    render(() => <IssueModal />);

    expect(screen.getByRole("combobox", { name: "Project" })).toHaveValue("project-b");
  });

  it("prefills the project select with the issue's project when editing", async () => {
    vi.mocked(dav.loadProjects).mockResolvedValue(["project-a", "project-b"]);
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "",
      status: "working",
      project: "project-a",
    };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    expect(screen.getByRole("combobox", { name: "Project" })).toHaveValue("project-a");
  });

  it("offers releasing between reviewing and done when nothing is hidden", () => {
    kanbanStore.openCreateModal("todo");
    render(() => <IssueModal />);

    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Todo",
      "Working",
      "Reviewing",
      "Releasing",
      "Done",
      "Pending",
    ]);
  });

  it("creates in the first visible column when the selected one is hidden mid-form", async () => {
    kanbanStore.openCreateModal("todo");
    render(() => <IssueModal />);

    fireEvent.input(screen.getByPlaceholderText("Enter issue title..."), {
      target: { value: "Still drafting" },
    });

    vi.mocked(dav.loadSettings).mockResolvedValue({ hiddenStatuses: ["todo"] });
    await kanbanStore.reload();

    expect(screen.getByPlaceholderText("Enter issue title...")).toHaveValue("Still drafting");
    expect(screen.getByRole("combobox", { name: "Column" })).toHaveValue("working");
    expect(screen.queryByRole("option", { name: "Todo" })).not.toBeInTheDocument();

    vi.mocked(dav.createIssue).mockResolvedValue({
      id: "1",
      subject: "Still drafting",
      content: "",
      status: "working",
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(dav.createIssue).toHaveBeenCalledWith("working", "Still drafting", "", undefined)
    );
  });

  it("does not move an issue when its own column is hidden while it is being edited", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "todo" };
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    vi.mocked(dav.loadSettings).mockResolvedValue({ hiddenStatuses: ["todo"] });
    await kanbanStore.reload();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(dav.updateIssue).toHaveBeenCalled());
    expect(dav.moveIssue).not.toHaveBeenCalled();
  });

  function follows(earlier: Element, later: Element) {
    return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  }

  it("does not show PR URL or session id inputs when creating an issue", () => {
    kanbanStore.openCreateModal("todo");
    render(() => <IssueModal />);

    expect(screen.queryByLabelText("PR URL")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Session ID")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Flow Type")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Environment")).not.toBeInTheDocument();
  });

  it("shows PR URL and session id inputs below the other fields when editing", async () => {
    vi.mocked(dav.loadProjects).mockResolvedValue(["project-a"]);
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "Body",
      status: "working",
      project: "project-a",
      pr: "https://github.com/org/repo/pull/12",
      sessionId: "sess-42",
    };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    const pr = screen.getByLabelText("PR URL");
    const sessionId = screen.getByLabelText("Session ID");
    expect(pr).toHaveValue("https://github.com/org/repo/pull/12");
    expect(sessionId).toHaveValue("sess-42");
    expect(follows(screen.getByRole("combobox", { name: "Project" }), pr)).toBe(true);
    expect(follows(pr, sessionId)).toBe(true);
    expect(follows(sessionId, screen.getByRole("button", { name: "Save" }))).toBe(true);
  });

  it("shows empty PR URL and session id inputs when the issue has neither", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "working" };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    expect(screen.getByLabelText("PR URL")).toHaveValue("");
    expect(screen.getByLabelText("Session ID")).toHaveValue("");
  });

  it("saves the PR URL and session id entered in the edit form", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "working" };
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.input(screen.getByLabelText("PR URL"), {
      target: { value: " https://github.com/org/repo/pull/9 " },
    });
    fireEvent.input(screen.getByLabelText("Session ID"), { target: { value: "sess-9" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(dav.updateIssue).toHaveBeenCalled());
    const written = vi.mocked(dav.updateIssue).mock.calls[0][0];
    expect(written.pr).toBe("https://github.com/org/repo/pull/9");
    expect(written.sessionId).toBe("sess-9");
    expect(dav.moveIssue).not.toHaveBeenCalled();
  });

  it("clears the PR URL and session id when those inputs are left blank", async () => {
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "Body",
      status: "working",
      pr: "https://github.com/org/repo/pull/9",
      sessionId: "sess-9",
    };
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.input(screen.getByLabelText("PR URL"), { target: { value: "  " } });
    fireEvent.input(screen.getByLabelText("Session ID"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(dav.updateIssue).toHaveBeenCalled());
    const written = vi.mocked(dav.updateIssue).mock.calls[0][0];
    expect(written.pr).toBeUndefined();
    expect(written.sessionId).toBeUndefined();
  });

  it("shows flow type and environment inputs below the session id when editing", async () => {
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "Body",
      status: "working",
      flowType: "implement",
      environment: "cursor-cloud",
    };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    const flowType = screen.getByLabelText("Flow Type");
    const environment = screen.getByLabelText("Environment");
    expect(flowType.tagName).toBe("INPUT");
    expect(flowType).toHaveValue("implement");
    expect(environment).toHaveValue("cursor-cloud");
    expect(follows(screen.getByLabelText("Session ID"), flowType)).toBe(true);
    expect(follows(flowType, environment)).toBe(true);
    expect(follows(environment, screen.getByRole("button", { name: "Save" }))).toBe(true);
  });

  it("shows empty flow type and environment inputs when the issue has neither", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "working" };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    expect(screen.getByLabelText("Flow Type")).toHaveValue("");
    expect(screen.getByLabelText("Environment")).toHaveValue("");
  });

  it("saves the flow type and environment entered in the edit form", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "working" };
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.input(screen.getByLabelText("Flow Type"), { target: { value: " implement " } });
    fireEvent.input(screen.getByLabelText("Environment"), { target: { value: "cursor-cloud" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(dav.updateIssue).toHaveBeenCalled());
    const written = vi.mocked(dav.updateIssue).mock.calls[0][0];
    expect(written.flowType).toBe("implement");
    expect(written.environment).toBe("cursor-cloud");
    expect(dav.moveIssue).not.toHaveBeenCalled();
  });

  it("offers the loaded flow types as a dropdown, including a blank choice", async () => {
    vi.mocked(dav.loadFlowTypes).mockResolvedValue(["", "feature-dev", "hotfix", "refactoring"]);
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "Body",
      status: "working",
      flowType: "hotfix",
    };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    const flowType = screen.getByLabelText("Flow Type");
    expect(flowType.tagName).toBe("SELECT");
    expect(flowType).toHaveValue("hotfix");
    expect(screen.getByRole("option", { name: "(none)" })).toHaveValue("");
    expect(screen.getByRole("option", { name: "feature-dev" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "hotfix" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "refactoring" })).toBeInTheDocument();
  });

  it("keeps a flow type dropdown when the choice list is empty", async () => {
    vi.mocked(dav.loadFlowTypes).mockResolvedValue([]);
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "working" };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    expect(screen.getByLabelText("Flow Type").tagName).toBe("SELECT");
  });

  it("keeps a saved flow type that is not in the choice list", async () => {
    vi.mocked(dav.loadFlowTypes).mockResolvedValue(["", "feature-dev", "hotfix", "refactoring"]);
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "Body",
      status: "working",
      flowType: "implement",
    };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    expect(screen.getByLabelText("Flow Type")).toHaveValue("implement");
    expect(screen.getByRole("option", { name: "implement" })).toBeInTheDocument();
  });

  it("saves a flow type chosen from the dropdown", async () => {
    vi.mocked(dav.loadFlowTypes).mockResolvedValue(["", "feature-dev", "hotfix", "refactoring"]);
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "working" };
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.change(screen.getByLabelText("Flow Type"), { target: { value: "feature-dev" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(dav.updateIssue).toHaveBeenCalled());
    expect(vi.mocked(dav.updateIssue).mock.calls[0][0].flowType).toBe("feature-dev");
  });

  it("clears the flow type when the blank dropdown choice is selected", async () => {
    vi.mocked(dav.loadFlowTypes).mockResolvedValue(["", "feature-dev", "hotfix", "refactoring"]);
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "Body",
      status: "working",
      flowType: "hotfix",
    };
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.change(screen.getByLabelText("Flow Type"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(dav.updateIssue).toHaveBeenCalled());
    expect(vi.mocked(dav.updateIssue).mock.calls[0][0].flowType).toBeUndefined();
  });

  it("clears the flow type and environment when those inputs are left blank", async () => {
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "Body",
      status: "working",
      flowType: "implement",
      environment: "cursor-cloud",
    };
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.input(screen.getByLabelText("Flow Type"), { target: { value: "  " } });
    fireEvent.input(screen.getByLabelText("Environment"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(dav.updateIssue).toHaveBeenCalled());
    const written = vi.mocked(dav.updateIssue).mock.calls[0][0];
    expect(written.flowType).toBeUndefined();
    expect(written.environment).toBeUndefined();
  });

  it("does not show working dir or spec level inputs when creating an issue", () => {
    kanbanStore.openCreateModal("todo");
    render(() => <IssueModal />);

    expect(screen.queryByLabelText("Working Dir")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Spec Level")).not.toBeInTheDocument();
  });

  it("shows working dir and spec level inputs above the PR URL when editing", async () => {
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "Body",
      status: "todo",
      workingDir: "/home/me/repo",
      specLevel: "detailed",
    };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    const workingDir = screen.getByLabelText("Working Dir");
    const specLevel = screen.getByLabelText("Spec Level");
    expect(workingDir).toHaveValue("/home/me/repo");
    expect(specLevel).toHaveValue("detailed");
    expect(follows(workingDir, specLevel)).toBe(true);
    expect(follows(specLevel, screen.getByLabelText("PR URL"))).toBe(true);
  });

  it("saves the working dir and spec level entered in the edit form", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "todo" };
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.input(screen.getByLabelText("Working Dir"), { target: { value: " /home/me/repo " } });
    fireEvent.input(screen.getByLabelText("Spec Level"), { target: { value: "detailed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(dav.updateIssue).toHaveBeenCalled());
    const written = vi.mocked(dav.updateIssue).mock.calls[0][0];
    expect(written.workingDir).toBe("/home/me/repo");
    expect(written.specLevel).toBe("detailed");
  });

  it("uses a text input for spec level when no choice list is loaded", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "todo" };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    expect(screen.getByLabelText("Spec Level").tagName).toBe("INPUT");
  });

  it("offers the loaded spec levels as a dropdown, including a blank choice", async () => {
    vi.mocked(dav.loadSpecLevels).mockResolvedValue(["", "memo", "refining", "clear"]);
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "Body",
      status: "todo",
      specLevel: "memo",
    };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    const specLevel = screen.getByLabelText("Spec Level");
    expect(specLevel.tagName).toBe("SELECT");
    expect(specLevel).toHaveValue("memo");
    expect(screen.getByRole("option", { name: "(none)" })).toHaveValue("");
    expect(screen.getByRole("option", { name: "memo" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "refining" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "clear" })).toBeInTheDocument();
  });

  it("keeps a dropdown when the choice list is empty", async () => {
    vi.mocked(dav.loadSpecLevels).mockResolvedValue([]);
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "todo" };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    expect(screen.getByLabelText("Spec Level").tagName).toBe("SELECT");
  });

  it("keeps a saved spec level that is not in the choice list", async () => {
    vi.mocked(dav.loadSpecLevels).mockResolvedValue(["", "memo", "refining", "clear"]);
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "Body",
      status: "todo",
      specLevel: "detailed",
    };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    expect(screen.getByLabelText("Spec Level")).toHaveValue("detailed");
    expect(screen.getByRole("option", { name: "detailed" })).toBeInTheDocument();
  });

  it("saves a spec level chosen from the dropdown", async () => {
    vi.mocked(dav.loadSpecLevels).mockResolvedValue(["", "memo", "refining", "clear"]);
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "todo" };
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.change(screen.getByLabelText("Spec Level"), { target: { value: "refining" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(dav.updateIssue).toHaveBeenCalled());
    expect(vi.mocked(dav.updateIssue).mock.calls[0][0].specLevel).toBe("refining");
  });

  it("clears the spec level when the blank dropdown choice is selected", async () => {
    vi.mocked(dav.loadSpecLevels).mockResolvedValue(["", "memo", "refining", "clear"]);
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "Body",
      status: "todo",
      specLevel: "memo",
    };
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.change(screen.getByLabelText("Spec Level"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(dav.updateIssue).toHaveBeenCalled());
    expect(vi.mocked(dav.updateIssue).mock.calls[0][0].specLevel).toBeUndefined();
  });

  it("clears the working dir and spec level when those inputs are left blank", async () => {
    const issue: Issue = {
      id: "1",
      subject: "Existing",
      content: "Body",
      status: "todo",
      workingDir: "/home/me/repo",
      specLevel: "detailed",
    };
    vi.mocked(dav.updateIssue).mockResolvedValue(undefined);
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.input(screen.getByLabelText("Working Dir"), { target: { value: " " } });
    fireEvent.input(screen.getByLabelText("Spec Level"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(dav.updateIssue).toHaveBeenCalled());
    const written = vi.mocked(dav.updateIssue).mock.calls[0][0];
    expect(written.workingDir).toBeUndefined();
    expect(written.specLevel).toBeUndefined();
  });

  it("closes the create dialog when the backdrop is clicked", () => {
    kanbanStore.openCreateModal("todo");
    render(() => <IssueModal />);

    fireEvent.click(document.querySelector(".modal")!);

    expect(kanbanStore.modal.open).toBe(false);
  });

  it("keeps the create dialog at the compact width", () => {
    kanbanStore.openCreateModal("todo");
    render(() => <IssueModal />);

    const box = document.querySelector(".modal-box") as HTMLElement;
    expect(box.className).toContain("max-w-lg");
    expect(box.className).not.toContain("max-w-6xl");
    expect(screen.getByPlaceholderText(/Enter details/)).toHaveAttribute("rows", "5");
  });

  it("gives the edit dialog a wide content area", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "working" };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    const box = document.querySelector(".modal-box") as HTMLElement;
    expect(box.className).toContain("max-w-6xl");
    expect(box.className).toContain("h-[85vh]");
    const content = screen.getByPlaceholderText(/Enter details/);
    expect(content).toHaveAttribute("rows", "12");
    expect(content.className).toContain("flex-1");
  });

  it("does not close the edit dialog when the backdrop is clicked", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "working" };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.input(screen.getByPlaceholderText("Enter issue title..."), {
      target: { value: "Unsaved title" },
    });
    fireEvent.click(document.querySelector(".modal")!);

    expect(kanbanStore.modal.open).toBe(true);
    expect(screen.getByPlaceholderText("Enter issue title...")).toHaveValue("Unsaved title");
  });

  it("still closes the edit dialog from Cancel", async () => {
    const issue: Issue = { id: "1", subject: "Existing", content: "Body", status: "working" };
    await seedAndEdit(issue);
    render(() => <IssueModal />);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(kanbanStore.modal.open).toBe(false);
  });

  it("omits columns listed in hiddenStatuses from the column dropdown", async () => {
    vi.mocked(dav.loadSettings).mockResolvedValue({ hiddenStatuses: ["reviewing"] });
    await kanbanStore.reload();

    kanbanStore.openCreateModal("todo");
    render(() => <IssueModal />);

    expect(screen.queryByRole("option", { name: "Reviewing" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Todo" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Done" })).toBeInTheDocument();
  });
});
