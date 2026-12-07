function createIpcGuard({
  ipcMain,
  appWindows,
  getMainWindow,
  mainRequests,
  mainRelease,
  scheduleImmediate = globalThis.setImmediate,
  scheduleTimeout = globalThis.setTimeout,
}) {
  return (name, handler, withContext = false) => ipcMain.handle(name, async (event, ...args) => {
    const sender = appWindows().find(
      window => event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame,
    );
    if (!sender) throw new Error('不允许此操作');
    const context = {surface: sender === getMainWindow() ? 'main' : 'companion', window: sender, sender: event.sender};
    const id = sender.webContents.id;
    if (context.surface === 'main') {
      mainRequests.set(id, (mainRequests.get(id) || 0) + 1);
      mainRelease.activity(sender);
    }
    try {
      return await (withContext ? handler(...args, context) : handler(...args));
    } finally {
      if (context.surface === 'main') {
        const remaining = (mainRequests.get(id) || 1) - 1;
        if (remaining) mainRequests.set(id, remaining);
        else mainRequests.delete(id);
        mainRelease.activity(sender);
        // Electron serializes the reply after this handler settles.
        const afterReply = () => {
          if (!sender.isDestroyed() && sender === getMainWindow()) mainRelease.activity(sender);
        };
        scheduleImmediate?.(afterReply);
        if (name === 'bootstrap' || name === 'data-snapshot') scheduleTimeout?.(afterReply, 0)?.unref?.();
      }
    }
  });
}

function createDialogHelpers({dialog, getMainWindow}) {
  const dialogParent = (senderWin = null) => {
    if (senderWin && !senderWin.isDestroyed() && senderWin.isVisible()) return senderWin;
    const main = getMainWindow();
    return main && !main.isDestroyed() && main.isVisible() ? main : null;
  };
  const openDialog = (options, senderWin) => {
    const parent = dialogParent(senderWin);
    return parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options);
  };
  const saveDialog = (options, senderWin) => {
    const parent = dialogParent(senderWin);
    return parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options);
  };
  return {dialogParent, openDialog, saveDialog};
}

module.exports = {createIpcGuard, createDialogHelpers};
