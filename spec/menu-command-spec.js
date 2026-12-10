const path = require("node:path");
const { CompositeDisposable, Disposable } = require("lumine");

const firstFile = path.join(__dirname, "fixtures/project/file1.txt");
const secondFile = path.join(__dirname, "fixtures/project/file2.txt");

describe("Open Repository menu context", () => {
  let pack, treeProviders;

  beforeEach(async () => {
    jasmine.attachToDOM(lumine.workspace.getElement());
    pack = await lumine.packages.activatePackage("open-repository");
    treeProviders = new CompositeDisposable();
    spyOn(lumine.notifications, "addWarning");
    spyOn(lumine.project, "getPaths").and.returnValue([]);
    spyOn(lumine.workspace, "getActiveTextEditor").and.returnValue(null);
  });

  afterEach(async () => {
    if (jasmine.isSpy(lumine.repositories.getForPath))
      lumine.repositories.getForPath.and.callThrough();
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

  it("disables repository actions when an unsaved item has no repository path", () => {
    spyOn(lumine.workspace, "getActivePaneItem").and.returnValue({ getPath: () => undefined });
    lumine.commands.dispatch(lumine.workspace.getElement(), "open-repository:repository");
    expect(
      lumine.commands.canDispatch(lumine.workspace.getElement(), "open-repository:repository"),
    ).toBe(false);
    expect(lumine.notifications.addWarning).not.toHaveBeenCalled();
  });

  it("stays quiet when there is no item or project", () => {
    spyOn(lumine.workspace, "getActivePaneItem").and.returnValue(null);
    lumine.commands.dispatch(lumine.workspace.getElement(), "open-repository:repository");
    expect(lumine.notifications.addWarning).not.toHaveBeenCalled();
  });

  it("requires a known repository and respects an initialized remote cache", async () => {
    const editor = await lumine.workspace.open(__filename);
    const refs = { initialized: true, remotes: [] };
    const repository = { isDestroyed: () => false, getRefsSnapshot: () => refs };
    const getForPath = spyOn(lumine.repositories, "getForPath").and.returnValue(null);
    const target = editor.getElement();
    expect(lumine.commands.canDispatch(target, "open-repository:file")).toBe(false);
    getForPath.and.returnValue(repository);
    expect(lumine.commands.canDispatch(target, "open-repository:file")).toBe(false);
    refs.remotes.push({ name: "origin" });
    expect(lumine.commands.canDispatch(target, "open-repository:file")).toBe(true);
    refs.initialized = false;
    refs.remotes = [];
    expect(lumine.commands.canDispatch(target, "open-repository:file")).toBe(true);
  });

  it("uses the clicked inactive tab's file and selection through the context menu", async () => {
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

    spyOn(lumine.repositories, "getForPath").and.callFake((filePath) =>
      filePath === firstFile ? {} : null,
    );
    const RepositoryFile = require(path.join(pack.path, "lib/repository-file"));
    const copyURL = jasmine.createSpy("copyURL");
    const fromPath = spyOn(RepositoryFile, "fromPath").and.resolveTo({ copyURL });
    const popup = lumine.contextMenu.show(target, [
      { label: "Copy File URL", command: "open-repository:copy-url" },
    ]);
    const [item] = popup.rootList.items;
    expect(item.enabled).toBeTrue();
    item.activate();
    await Promise.resolve();
    await Promise.resolve();

    expect(fromPath).toHaveBeenCalledTimes(1);
    const [openedPath, { signal }] = fromPath.calls.mostRecent().args;
    expect(openedPath).toBe(firstFile);
    expect(Object.prototype.toString.call(signal)).toBe("[object AbortSignal]");
    expect(copyURL).toHaveBeenCalledOnceWith(range);
    expect(pane.getActiveItem()).toBe(active);
    popup.close();
  });

  it("keeps a pathless clicked tab unavailable with a repository file active", async () => {
    await lumine.packages.activatePackage("tabs");
    const unsaved = await lumine.workspace.open();
    const active = await lumine.workspace.open(secondFile);
    const pane = lumine.workspace.paneForItem(unsaved);
    const target = pane.getElement().querySelector(".tab:not(.active) .tab-label");
    spyOn(lumine.repositories, "getForPath").and.callFake((filePath) =>
      filePath === active.getPath() ? {} : null,
    );

    expect(lumine.commands.canDispatch(active.getElement(), "open-repository:file")).toBeTrue();
    expect(lumine.commands.canDispatch(target, "open-repository:file")).toBeFalse();
  });

  it("keeps the clicked tree entry while repository resolution is pending", async () => {
    const target = document.createElement("span");
    lumine.workspace.getElement().append(target);
    let clickedPath = firstFile;
    provideTreeSelection({
      getEntryForTarget: (element) =>
        element === target ? { path: clickedPath, kind: "file" } : null,
      getSelectionSnapshot: () => ({ primary: { path: secondFile, kind: "file" } }),
    });
    spyOn(lumine.repositories, "getForPath").and.callFake((filePath) =>
      filePath === firstFile ? {} : null,
    );
    const RepositoryFile = require(path.join(pack.path, "lib/repository-file"));
    const open = jasmine.createSpy("open repository URL");
    const { promise: pending, resolve: resolveFile } = Promise.withResolvers();
    const fromPath = spyOn(RepositoryFile, "fromPath").and.returnValue(pending);
    const popup = lumine.contextMenu.show(target, [
      { label: "Open File on Web", command: "open-repository:file" },
    ]);
    const [item] = popup.rootList.items;

    expect(item.enabled).toBeTrue();
    item.activate();
    await Promise.resolve();
    expect(fromPath).toHaveBeenCalledTimes(1);
    const [openedPath, { signal }] = fromPath.calls.mostRecent().args;
    expect(openedPath).toBe(firstFile);
    expect(signal.aborted).toBeFalse();
    expect(() => signal.throwIfAborted()).not.toThrow();
    clickedPath = secondFile;
    resolveFile({ open });
    await pending;

    expect(open).toHaveBeenCalledTimes(1);
    popup.close();
    target.remove();
  });

  it("restores the prior provider when an overlapping selection provider disconnects", () => {
    const tree = document.createElement("div");
    tree.className = "tree-view";
    lumine.workspace.getElement().append(tree);
    spyOn(lumine.repositories, "getForPath").and.callFake((filePath) =>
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

    expect(isAvailable()).toBeFalse();
    second.dispose();
    expect(isAvailable()).toBeTrue();
    provideTreeSelection({
      getSelectionSnapshot: () => ({ primary: { path: firstFile, kind: "file" } }),
    });
    first.dispose();
    expect(isAvailable()).toBeFalse();
    tree.remove();
  });
});
