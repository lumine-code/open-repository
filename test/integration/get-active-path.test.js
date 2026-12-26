const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const getActivePath = require("../../lib/get-active-path");

const projectPath = path.resolve(__dirname, "../../spec/fixtures/project/");
const file1 = path.resolve(__dirname, "../../spec/fixtures/project/file1.txt");
const file2 = path.resolve(__dirname, "../../spec/fixtures/project/file2.txt");
const img1 = path.resolve(__dirname, "../../spec/fixtures/project/img1.png");

describe("getActivePath", function () {
  let workspaceElement;
  beforeEach(async function () {
    workspaceElement = lumine.views.getView(lumine.workspace);
    await lumine.packages.activatePackage("tabs");
    lumine.project.setPaths([projectPath]);
  });

  it("returns project path when no target", function () {
    const itemPath = getActivePath();
    assert.equal(itemPath, projectPath);
  });

  it("returns project path when nothing open", function () {
    const itemPath = getActivePath(workspaceElement);
    assert.equal(itemPath, projectPath);
  });

  it("returns active file path when workspace is selected", async function () {
    await lumine.workspace.open(file1);
    await lumine.workspace.open(file2);

    const itemPath = getActivePath(workspaceElement);
    assert.equal(itemPath, file2);
  });

  it("returns the target editor's path while another file is active", async () => {
    const first = await lumine.workspace.open(file1);
    await lumine.workspace.open(file2);
    assert.equal(getActivePath(lumine.views.getView(first)), file1);
  });

  it("uses the primary selection snapshot when invoked from the tree surface", () => {
    const treeView = document.createElement("div");
    treeView.classList.add("tree-view");
    const first = { path: file1, kind: "file" };
    const primary = { path: file2, kind: "file" };
    const selection = {
      getEntryForTarget: () => null,
      getSelectionSnapshot: () => ({ entries: [first, primary], primary }),
    };

    assert.equal(getActivePath(treeView, undefined, selection), file2);
    assert.equal(getActivePath(workspaceElement, undefined, selection), projectPath);
  });

  it("ignores a clicked synthetic root even with a real selection and project", () => {
    const target = document.createElement("span");
    const selection = {
      getEntryForTarget: () => ({ path: null, kind: "synthetic-root" }),
      getSelectionSnapshot: () => ({ primary: { path: file1, kind: "file" } }),
    };

    assert.equal(getActivePath(target, undefined, selection), undefined);
  });

  it("reads the inactive tab's item without the tab title's path metadata", async function () {
    await lumine.workspace.open(file1);
    await lumine.workspace.open(file2);
    const inactiveTitle = workspaceElement.querySelector(".tab:not(.active) .title");
    delete inactiveTitle.dataset.path;

    assert.equal(getActivePath(inactiveTitle.querySelector(".tab-label")), file1);
  });

  it("returns project when active pane is not a file", async function () {
    await lumine.packages.activatePackage("settings-view");
    await lumine.workspace.open(file1);
    await lumine.workspace.open("lumine://config");

    const itemPath = getActivePath(workspaceElement);
    assert.equal(itemPath, projectPath);
  });

  // A stand-in for any non-editor pane item that knows its path — image-editor
  // is the real one, but it is not bundled, so activating it here would only
  // test whether this checkout happens to have it installed.
  it("returns active pane path when it is not a text file", async function () {
    await lumine.workspace.open(file1);
    await lumine.workspace.getActivePane().activateItem({
      element: document.createElement("div"),
      getTitle: () => "img1.png",
      getPath: () => img1,
    });

    const itemPath = getActivePath(workspaceElement);
    assert.equal(itemPath, img1);
  });
});
