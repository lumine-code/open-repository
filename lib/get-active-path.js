function getActivePath(target, context, treeSelection) {
  if (!target) {
    return lumine.project.getPaths()[0];
  }

  const editor = target.closest?.("lumine-text-editor:not([mini])")?.getModel?.();
  if (editor)
    return (
      context?.fileEditor && context.fileEditor !== context.documentItem
        ? context.fileEditor
        : editor
    ).getPath();

  const treeEntry = treeSelection?.getEntryForTarget(target);
  if (treeEntry || target.closest?.(".tree-view")) {
    const entry = treeEntry ?? treeSelection?.getSelectionSnapshot().primary;
    if (entry?.kind === "file" || entry?.kind === "directory") return entry.path;
    return;
  }

  const targetItem = lumine.workspace.getPaneItemForTarget(target);
  if (targetItem) return targetItem.getPath?.();

  const paneItem = context ? context.documentItem : lumine.workspace.getActivePaneItem();
  if (paneItem && typeof paneItem.getPath === "function") {
    // called from active pane
    return paneItem.getPath();
  }

  const textEditor = context ? context.fileEditor : lumine.workspace.getActiveTextEditor();
  if (textEditor && typeof textEditor.getPath === "function") {
    // fallback to activeTextEditor if activePaneItem is not a file
    return textEditor.getPath();
  }

  const projects = lumine.project.getPaths();
  if (projects.length === 1) {
    // use project is nothing is open
    return projects[0];
  }
}

module.exports = getActivePath;
