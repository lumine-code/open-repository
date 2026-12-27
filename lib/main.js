const { CompositeDisposable, Disposable, ServiceSelection } = require("lumine");
const RepositoryFile = require("./repository-file");
const getActivePath = require("./get-active-path");

// Every command here needs the path the dispatch was about, and every one of
// them wants a description: the labels name a GitHub page without saying which
// branch or lines it opens at. The description is a second argument rather than
// a wrapper of its own, so it stays beside the handler it belongs to.
function pathCommand(description, func) {
  const resolvePath = ({ target, context }) =>
    getActivePath(target, context, module.exports.treeSelection);
  return {
    description,
    isAvailable(event) {
      const itemPath = resolvePath(event);
      const repository = itemPath && lumine.repositories.getForPath(itemPath);
      if (!repository || repository.isDestroyed?.()) return false;
      const refs = repository.getRefsSnapshot?.();
      return !refs?.initialized || refs.remotes.length > 0;
    },
    didDispatch(e) {
      const itemPath = resolvePath(e);

      if (itemPath) {
        func(itemPath, e.target);
      } else if (e.target?.closest?.(".tree-view") || lumine.workspace.getActivePaneItem()) {
        lumine.notifications.addWarning("Open a saved file or select a repository folder first.");
      }
    },
  };
}

function getSelectedRange(itemPath, target) {
  const item =
    lumine.workspace.getPaneItemForTarget(target) ??
    lumine.repositories.getCommandContext({ target }, { scope: "file" }).editor;
  if (item?.getPath?.() === itemPath) return item.getSelectedBufferRange?.();
}

// Resolving a RepositoryFile now loads its git data off the renderer thread, so
// the command handlers capture any selection range synchronously first, then act
// on the resolved file. A resolution failure surfaces as a warning instead of an
// unhandled rejection.
function runOnRepositoryFile(itemPath, action) {
  const requests = module.exports.pendingRequests;
  const controller = new AbortController();
  requests.add(controller);
  void RepositoryFile.fromPath(itemPath, { signal: controller.signal })
    .then(
      (file) => {
        if (!controller.signal.aborted) action(file);
      },
      (error) => {
        if (controller.signal.aborted) return;
        lumine.notifications.addWarning("Unable to resolve the repository for this file", {
          detail: error.message,
          dismissable: true,
        });
      },
    )
    .finally(() => {
      requests.delete(controller);
      lumine.commands.invalidateAvailability();
    });
}

module.exports = {
  provideBackgroundTips() {
    return {
      packageName: "open-repository",
      tips: [
        "You can open the current file on its Git host's website with {{ 'open-repository:file' | keystroke }}",
        "You can read the blame of the current file on your Git host with {{ 'open-repository:blame' | keystroke }}",
      ],
    };
  },

  activate() {
    this.pendingRequests = new Set();
    this.treeProviders = new ServiceSelection({
      onDidChange: () => lumine.commands.invalidateAvailability(),
    });
    this.disposables = new CompositeDisposable(this.treeProviders);
    // lumine-pane does not match when focus rests on the workspace itself — right
    // after the last tab closes, say — and the application menu dispatches at
    // whatever holds focus. getActivePath already falls through the tree view,
    // a targeted pane item, the active pane item and a lone project root, so the
    // workspace is the scope that matches what the commands actually read.
    const commands = lumine.commands.add("lumine-workspace", {
      "open-repository:file": pathCommand(
        "Open this file on the remote, at this branch and these lines.",
        (itemPath, target) => {
          const range = getSelectedRange(itemPath, target);
          runOnRepositoryFile(itemPath, (file) => file.open(range));
        },
      ),

      "open-repository:file-on-master": pathCommand(
        "Open this file on the master branch instead.",
        (itemPath, target) => {
          const range = getSelectedRange(itemPath, target);
          runOnRepositoryFile(itemPath, (file) => file.openOnMaster(range));
        },
      ),

      "open-repository:blame": pathCommand(
        "Open the remote's blame view for the selected lines.",
        (itemPath, target) => {
          const range = getSelectedRange(itemPath, target);
          runOnRepositoryFile(itemPath, (file) => file.blame(range));
        },
      ),

      "open-repository:history": pathCommand(
        "Open the remote's commit history for this file.",
        (itemPath) => {
          runOnRepositoryFile(itemPath, (file) => file.history());
        },
      ),

      "open-repository:issues": pathCommand(
        "Open the repository's issue list in a browser.",
        (itemPath) => {
          runOnRepositoryFile(itemPath, (file) => file.openIssues());
        },
      ),

      "open-repository:pull-requests": pathCommand(
        "Open the repository's pull requests in a browser.",
        (itemPath) => {
          runOnRepositoryFile(itemPath, (file) => file.openPullRequests());
        },
      ),

      "open-repository:copy-url": pathCommand(
        "Copy the remote URL of this file and its selected lines.",
        (itemPath, target) => {
          const range = getSelectedRange(itemPath, target);
          runOnRepositoryFile(itemPath, (file) => file.copyURL(range));
        },
      ),

      "open-repository:branch-compare": pathCommand(
        "Open the remote's comparison of this branch with the default.",
        (itemPath) => {
          runOnRepositoryFile(itemPath, (file) => file.openBranchCompare());
        },
      ),

      "open-repository:repository": pathCommand(
        "Open this project's repository page in a browser.",
        (itemPath) => {
          runOnRepositoryFile(itemPath, (file) => file.openRepository());
        },
      ),
    });
    this.disposables.add(commands);
  },

  get treeSelection() {
    return this.treeProviders?.current ?? null;
  },

  consumeTreeViewSelection(treeSelection, delivery) {
    const owner = this.disposables;
    if (
      !owner ||
      owner.disposed ||
      delivery?.live === false ||
      typeof treeSelection.getEntryForTarget !== "function"
    )
      return new Disposable();

    const changes = treeSelection.onDidChangeSelection(() => {
      if (this.disposables === owner && this.treeSelection === treeSelection)
        lumine.commands.invalidateAvailability();
    });
    if (typeof changes?.dispose !== "function")
      throw new TypeError("Tree selection listeners must return a disposable.");
    if (this.disposables !== owner || owner.disposed || delivery?.live === false) {
      changes.dispose();
      return new Disposable();
    }

    let registration;
    try {
      registration = this.treeProviders.add(treeSelection, delivery);
    } catch (error) {
      const failures = [error];
      try {
        changes.dispose();
      } catch (cleanup) {
        failures.push(cleanup);
      }
      if (failures.length > 1)
        throw new AggregateError(failures, "Unable to connect the tree selection", {
          cause: error,
        });
      throw error;
    }
    const lease = new CompositeDisposable(
      new Disposable(() => owner.remove(lease)),
      registration,
      changes,
    );
    if (this.disposables !== owner || owner.disposed) lease.dispose();
    else owner.add(lease);
    return lease;
  },

  deactivate() {
    for (const request of this.pendingRequests ?? []) request.abort();
    this.pendingRequests?.clear();
    const owner = this.disposables;
    this.disposables = this.treeProviders = null;
    owner?.dispose();
  },
};
