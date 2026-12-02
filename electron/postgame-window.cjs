const path = require('node:path');
const {pathToFileURL} = require('node:url');

module.exports = function createPostgameWindow({root, onOpenHistory, onDismiss = () => {}, isStreamer = () => false, getPresentation = () => undefined, diagnostic = () => {}, electron = require('electron'), idleReleaseMs = 30000}) {
  const {BrowserWindow, ipcMain, screen} = electron;
  let win = null;
  let currentReport = null;
  let ready = false;
  let releaseTimer = null;

  function cancelRelease() {
    clearTimeout(releaseTimer);
    releaseTimer = null;
  }

  function scheduleRelease() {
    if (!(idleReleaseMs > 0) || releaseTimer || !win || win.isDestroyed() || currentReport) return;
    const idle = win;
    releaseTimer = setTimeout(() => {
      releaseTimer = null;
      if (!currentReport && win === idle && !idle.isDestroyed() && !idle.isVisible()) {
        ready = false;
        win = null;
        idle.destroy();
      }
    }, idleReleaseMs);
    releaseTimer.unref?.();
  }

  function displayArea() {
    try {
      if (screen.getDisplayNearestPoint && screen.getCursorScreenPoint) {
        return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
      }
    } catch {}
    return screen.getPrimaryDisplay().workArea;
  }

  function calculateBounds() {
    const area = displayArea();
    const width = Math.min(760, area.width);
    const height = Math.min(540, area.height);
    const x = Math.round(area.x + (area.width - width) / 2);
    const y = Math.round(area.y + (area.height - height) / 2);
    return {x, y, width, height};
  }

  function create() {
    ready = false;
    const bounds = calculateBounds();
    win = new BrowserWindow({
      ...bounds,
      frame: false,
      show: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: true,
      resizable: false,
      transparent: true,
      backgroundColor: '#00000000',
      title: '开黑搭子 · 赛后结算与评分',
      icon: path.join(root, 'assets/icon.png'),
      webPreferences: {
        preload: path.join(root, 'electron/postgame-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    win.setAlwaysOnTop(true, 'floating');
    win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    win.webContents.on('will-navigate', (event, url) => {
      if (url !== pathToFileURL(path.join(root, 'src/postgame.html')).href) event.preventDefault();
    });

    const created = win;
    win.once('ready-to-show', () => {
      if (win !== created || created.isDestroyed()) return;
      ready = true;
      if (currentReport) {
        // Loading screen shows first so readiness is visible before the final settlement panel
        publish();
        created.showInactive();
        // Late async publish as insurance in case the renderer was not ready on first send
        setImmediate(() => publish());
      }
    });

    win.on('closed', () => {
      if (win !== created) return;
      cancelRelease();
      ready = false;
      win = null;
    });

    win.loadFile(path.join(root, 'src/postgame.html'));
  }

  function reportForRenderer() {
    if (!currentReport) return null;
    const streamer = isStreamer();
    const presentation = presentationForRenderer();
    let playerIndex = 0;
    const teams = currentReport.teams.map(team => ({
      ...team,
      players: team.players.map(({puuid, summonerId, ...player}) => {
        playerIndex++;
        if (streamer) player.summonerName = player.isSelf ? '你' : `玩家 ${playerIndex}`;
        return player;
      })
    }));
    return {...currentReport, teams, ...(streamer ? {streamer: true, displayGameId: ''} : {}), ...(presentation ? {presentation} : {})};
  }

  function presentationForRenderer() {
    const value = getPresentation();
    return value && {theme: value.theme, textScale: value.textScale};
  }

  function publish(report) {
    if (!win || win.isDestroyed()) return;
    try {
      win.webContents.send('postgame-update', report === undefined ? reportForRenderer() : report);
    } catch {
      diagnostic('postgame update could not be sent');
    }
  }

  function show(report) {
    cancelRelease();
    currentReport = report;
    if (!win || win.isDestroyed()) {
      create();
    } else {
      const bounds = calculateBounds();
      win.setBounds(bounds);
      // Send data before showing so reuse never flashes the previous game's stale panel
      publish();
      if (ready && !win.isVisible()) {
        win.showInactive();
      }
      // Late async publish as insurance in case the renderer missed the synchronous send
      setImmediate(() => publish());
    }
  }

  function hide() {
    currentReport = null;
    if (win && !win.isDestroyed()) {
      win.hide();
      // Clear stale panel so reuse never flashes the last game before update arrives
      try {
        win.webContents.send('postgame-reset');
      } catch {}
      scheduleRelease();
    }
  }

  function reset() {
    currentReport = null;
    hide();
  }

  function guard(name, handler) {
    ipcMain.handle(name, (event, ...args) => {
      if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
        throw Error('不允许此操作');
      }
      return handler(...args);
    });
  }

  guard('postgame-bootstrap', reportForRenderer);
  guard('postgame-reset', () => {
    currentReport = null;
    return true;
  });
  guard('postgame-close', () => {
    if (currentReport) onDismiss(currentReport.gameId);
    hide();
    return true;
  });
  guard('postgame-open-history', (gameId) => {
    if (!currentReport || String(gameId) !== String(currentReport.gameId)) throw Error('结算对局已变化');
    const acceptedId = currentReport.gameId;
    onDismiss(acceptedId);
    hide();
    if (onOpenHistory) onOpenHistory(acceptedId);
    return true;
  });

  return {
    show,
    hide,
    reset,
    refreshPresentation: () => {
      if (!ready || !currentReport) return;
      const presentation = presentationForRenderer();
      if (presentation) publish({presentation, presentationOnly: true});
    },
    refreshPrivacy: () => { if (ready && currentReport) publish(); },
    isVisible: () => !!win && !win.isDestroyed() && win.isVisible(),
    destroy: () => {
      cancelRelease();
      currentReport = null;
      ready = false;
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
      for (const name of ['postgame-bootstrap', 'postgame-reset', 'postgame-close', 'postgame-open-history']) {
        ipcMain.removeHandler?.(name);
      }
    }
  };
};
