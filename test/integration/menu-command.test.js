const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { CompositeDisposable, Disposable } = require("lumine");

const firstFile = path.join(__dirname, "../../spec/fixtures/project/file1.txt");
const secondFile = path.join(__dirname, "../../spec/fixtures/project/file2.txt");

describe("Open Repository menu context", () => {
  let pack, treeProviders;

  beforeEach(async (t) => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    pack = await lumine.packages.activatePackage("open-repository");
    treeProviders = new CompositeDisposable();
    t.mock.method(lumine.notifications, "addWarning", () => {});
    const getPathsResult = [];
    t.mock.method(lumine.project, "getPaths", () => getPathsResult);
    t.mock.method(lumine.workspace, "getActiveTextEditor", () => null);
  });

  afterEach(async () => {
    lumine.repositories.getForPath.mock?.restore();
    await lumine.packages.deactivatePackage("open-repository");
    treeProviders.dispose();
  });

  function provideTreeSelection(methods) {
    const registration = lumine.packages.serviceHub.provide("tree-view.selection", "1.0.0", {
      onDidChangeSelection: () => new Disposable(),
      ...methods,
    });
    treeProviders.add(registration);
    return registration;
  }

  it("disables repository actions when an unsaved item has no repository path", (t) => {
    const getActivePaneItemResult = { getPath: () => undefined };
    t.mock.method(lumine.workspace, "getActivePaneItem", () => getActivePaneItemResult);
    lumine.commands.dispatch(lumine.workspace.getElement(), "open-repository:repository");
    assert.equal(
      lumine.commands.canDispatch(lumine.workspace.getElement(), "open-repository:repository"),
      false,
    );
    assert.equal(lumine.notifications.addWarning.mock.callCount(), 0);
  });

  it("stays quiet when there is no item or project", (t) => {
    t.mock.method(lumine.workspace, "getActivePaneItem", () => null);
    lumine.commands.dispatch(lumine.workspace.getElement(), "open-repository:repository");
    assert.equal(lumine.notifications.addWarning.mock.callCount(), 0);
  });

  it("requires a known repository and respects an initialized remote cache", async (t) => {
    const editor = await lumine.workspace.open(__filename);
    const refs = { initialized: true, remotes: [] };
    const repository = { isDestroyed: () => false, getRefsSnapshot: () => refs };
    const getForPath = t.mock.method(lumine.repositories, "getForPath", () => null);
    const target = editor.getElement();
    assert.equal(lumine.commands.canDispatch(target, "open-repository:file"), false);
    getForPath.mock.mockImplementation(() => repository);
    assert.equal(lumine.commands.canDispatch(target, "open-repository:file"), false);
    refs.remotes.push({ name: "origin" });
    assert.equal(lumine.commands.canDispatch(target, "open-repository:file"), true);
    refs.initialized = false;
    refs.remotes = [];
    assert.equal(lumine.commands.canDispatch(target, "open-repository:file"), true);
  });

  it("uses the clicked inactive tab's file and selection through the context menu", async (t) => {
    await lumine.packages.activatePackage("tabs");
    const first = await lumine.workspace.open(firstFile);
    const active = await lumine.workspace.open(secondFile);
    first.setText("first\nsecond\nthird\n");
    first.setSelectedBufferRange([
      [1, 0],
      [1, 3],
    ]);
    const range = first.getSelectedBufferRange();
    const pane = lumine.workspace.paneForItem(first);
    const tab = pane.getElement().querySelector(".tab:not(.active)");
    delete tab.querySelector(".title").dataset.path;
    delete tab.item;
    const target = tab.querySelector(".tab-label");

    t.mock.method(lumine.repositories, "getForPath", (filePath) =>
      filePath === firstFile ? {} : null,
    );
    const RepositoryFile = require(path.join(pack.path, "lib/repository-file"));
    const copyURL = t.mock.fn();
    const fromPathResult = { copyURL };
    const fromPath = t.mock.method(RepositoryFile, "fromPath", async () => fromPathResult);
    const popup = lumine.contextMenu.show(target, [
      { label: "Copy File URL", command: "open-repository:copy-url" },
    ]);
    const [item] = popup.rootList.items;
    assert.equal(item.enabled, true);
    item.activate();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(fromPath.mock.callCount(), 1);
    const [openedPath, { signal }] = fromPath.mock.calls.at(-1).arguments;
    assert.equal(openedPath, firstFile);
    assert.equal(Object.prototype.toString.call(signal), "[object AbortSignal]");
    assert.deepEqual(globalThis.callArgs(copyURL), [[range]]);
    assert.equal(pane.getActiveItem(), active);
    popup.close();
  });

  it("keeps a pathless clicked tab unavailable with a repository file active", async (t) => {
    await lumine.packages.activatePackage("tabs");
    const unsaved = await lumine.workspace.open();
    const active = await lumine.workspace.open(secondFile);
    const pane = lumine.workspace.paneForItem(unsaved);
    const target = pane.getElement().querySelector(".tab:not(.active) .tab-label");
    t.mock.method(lumine.repositories, "getForPath", (filePath) =>
      filePath === active.getPath() ? {} : null,
    );

    assert.equal(lumine.commands.canDispatch(active.getElement(), "open-repository:file"), true);
    assert.equal(lumine.commands.canDispatch(target, "open-repository:file"), false);
  });

  it("keeps the clicked tree entry while repository resolution is pending", async (t) => {
    const target = document.createElement("span");
    lumine.workspace.getElement().append(target);
    let clickedPath = firstFile;
    provideTreeSelection({
      getEntryForTarget: (element) =>
        element === target ? { path: clickedPath, kind: "file" } : null,
      getSelectionSnapshot: () => ({ primary: { path: secondFile, kind: "file" } }),
    });
    t.mock.method(lumine.repositories, "getForPath", (filePath) =>
      filePath === firstFile ? {} : null,
    );
    const RepositoryFile = require(path.join(pack.path, "lib/repository-file"));
    const open = t.mock.fn();
    const { promise: pending, resolve: resolveFile } = Promise.withResolvers();
    const fromPathResult2 = pending;
    const fromPath = t.mock.method(RepositoryFile, "fromPath", () => fromPathResult2);
    const popup = lumine.contextMenu.show(target, [
      { label: "Open File on Web", command: "open-repository:file" },
    ]);
    const [item] = popup.rootList.items;

    assert.equal(item.enabled, true);
    item.activate();
    await Promise.resolve();
    assert.equal(fromPath.mock.callCount(), 1);
    const [openedPath, { signal }] = fromPath.mock.calls.at(-1).arguments;
    assert.equal(openedPath, firstFile);
    assert.equal(signal.aborted, false);
    assert.doesNotThrow(() => signal.throwIfAborted());
    clickedPath = secondFile;
    resolveFile({ open });
    await pending;

    assert.equal(open.mock.callCount(), 1);
    popup.close();
    target.remove();
  });

  it("releases a rejected provider's listener and preserves the previous selection", (t) => {
    const previous = {
      getEntryForTarget: () => null,
      onDidChangeSelection: () => new Disposable(),
    };
    treeProviders.add(pack.mainModule.consumeTreeViewSelection(previous));
    const cleanup = t.mock.fn();
    const failure = new Error("Menu refresh failed");
    const refresh = t.mock.method(lumine.commands, "invalidateAvailability", () => {
      throw failure;
    });
    try {
      assert.throws(
        () =>
          pack.mainModule.consumeTreeViewSelection({
            getEntryForTarget: () => null,
            onDidChangeSelection: () => new Disposable(cleanup),
          }),
        (error) => error === failure,
      );
    } finally {
      refresh.mock.restore();
    }
    assert.equal(cleanup.mock.callCount(), 1);
    assert.equal(pack.mainModule.treeSelection, previous);
  });

  it("reports both refresh and listener cleanup failures without retaining a provider", (t) => {
    const failure = new Error("Cannot refresh commands");
    const cleanup = new Error("Cannot detach the listener");
    const refresh = t.mock.method(lumine.commands, "invalidateAvailability", () => {
      throw failure;
    });
    try {
      assert.throws(
        () =>
          pack.mainModule.consumeTreeViewSelection({
            getEntryForTarget: () => null,
            onDidChangeSelection: () =>
              new Disposable(() => {
                throw cleanup;
              }),
          }),
        (error) => {
          assert.ok(error instanceof AggregateError);
          assert.equal(error.cause, failure);
          assert.deepEqual(error.errors, [failure, cleanup]);
          return true;
        },
      );
    } finally {
      refresh.mock.restore();
    }
    assert.equal(pack.mainModule.treeSelection, null);
  });

  it("detaches tree listeners once and ignores old cleanup across activations", async (t) => {
    const detach = t.mock.fn();
    const selection = {
      getEntryForTarget: () => null,
      onDidChangeSelection: () => new Disposable(detach),
    };
    const old = pack.mainModule.consumeTreeViewSelection(selection);
    await lumine.packages.deactivatePackage("open-repository");
    assert.equal(detach.mock.callCount(), 1);
    pack = await lumine.packages.activatePackage("open-repository");
    const current = pack.mainModule.consumeTreeViewSelection(selection);
    treeProviders.add(current);
    old.dispose();
    assert.equal(pack.mainModule.treeSelection, selection);
    assert.equal(detach.mock.callCount(), 1);
    current.dispose();
    assert.equal(pack.mainModule.treeSelection, null);
    assert.equal(detach.mock.callCount(), 2);
  });

  it("restores the prior provider when an overlapping selection provider disconnects", (t) => {
    const tree = document.createElement("div");
    tree.className = "tree-view";
    lumine.workspace.getElement().append(tree);
    t.mock.method(lumine.repositories, "getForPath", (filePath) =>
      filePath === firstFile ? {} : null,
    );
    const providerFor = (filePath) =>
      provideTreeSelection({
        getEntryForTarget: () => null,
        getSelectionSnapshot: () => ({ primary: { path: filePath, kind: "file" } }),
      });
    const first = providerFor(firstFile);
    const second = providerFor(secondFile);
    const isAvailable = () => lumine.commands.canDispatch(tree, "open-repository:file");

    assert.equal(isAvailable(), false);
    second.dispose();
    assert.equal(isAvailable(), true);
    provideTreeSelection({
      getSelectionSnapshot: () => ({ primary: { path: firstFile, kind: "file" } }),
    });
    first.dispose();
    assert.equal(isAvailable(), false);
    tree.remove();
  });
});
