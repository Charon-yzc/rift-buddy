'use strict';

function createGameDisplayCoordinator({
 guard,
 helper,
 canSetGameDisplay,
 readGameDisplayMode,
 saveBorderless,
 getState,
 getLatestClient,
 getLatestHistoryTransport,
 getObservedWindows,
 getObservedAt,
 observationMaxAgeMs,
 publishClientUpdate,
 now = () => Date.now(),
}) {
 let gameDisplay = null;
 let gameDisplayScan = null;
 let gameDisplaySaving = false;
 let ignoredGameDisplay = null;

 const wantsGameDisplay = client =>
  client.connected &&
  canSetGameDisplay(client.phase) &&
  getState().preferences.guideAutoShow !== false &&
  (getState().preferences.guideHexRoutes === true || ['guideEquipment', 'guideEconomy', 'guideSkills', 'guideJungle'].some(
   key => getState().preferences[key] !== false
  ));

 const canReadGameDisplay = client => {
  const observed = getObservedWindows();
  return wantsGameDisplay(client) && observed?.gameProcessPresent === false && !observed.game;
 };

 const showGameDisplay = client => {
  const transport = getLatestHistoryTransport();
  return (
   canReadGameDisplay(client) &&
   gameDisplay?.mode === 'fullscreen' &&
   gameDisplay.transport === transport &&
   ignoredGameDisplay !== transport &&
   helper.transportCurrent(transport)
  );
 };

 function scan() {
  const transport = getLatestHistoryTransport();
  const previous = gameDisplay;
  const client = getLatestClient();
  if (
   !canReadGameDisplay(client) ||
   !transport ||
   gameDisplayScan ||
   gameDisplaySaving ||
   ignoredGameDisplay === transport ||
   (gameDisplay?.transport === transport && now() - gameDisplay.at < 8000)
  ) return;

  gameDisplayScan = (async () => {
   let mode = 'unknown';
   let directory;
   try {
    const current = await helper.displayContext(transport, true);
    if (canSetGameDisplay(current.phase) && current.directory) {
     directory = current.directory;
     mode = await readGameDisplayMode(directory);
    }
   } catch {}
   if (
    gameDisplaySaving ||
    gameDisplay !== previous ||
    ignoredGameDisplay === transport ||
    transport !== getLatestHistoryTransport() ||
    !helper.transportCurrent(transport) ||
    !canReadGameDisplay(getLatestClient())
   ) return;
   gameDisplay = {mode, transport, directory, at: now()};
   publishClientUpdate();
  })().finally(() => {
   gameDisplayScan = null;
  });
 }

 function assertWritable(transport) {
  if (transport !== getLatestHistoryTransport() || !helper.transportCurrent(transport) || !wantsGameDisplay(getLatestClient())) {
   throw Error('当前已无法切换，下一局开始前可以重试');
  }
  const age = now() - getObservedAt();
  const observed = getObservedWindows();
  if (age < 0 || age >= observationMaxAgeMs || observed?.gameProcessPresent !== false || observed.game) {
   throw Error('请在进局前切换，游戏运行时无法应用');
  }
 }

 if (guard) {
  guard('game-display', async action => {
   if (!['borderless', 'dismiss'].includes(action)) throw Error('不支持的窗口设置');
   if (gameDisplaySaving || !showGameDisplay(getLatestClient())) throw Error('当前窗口提示已变化');
   const {transport, directory} = gameDisplay;
   if (action === 'dismiss') {
    ignoredGameDisplay = transport;
    publishClientUpdate();
    return;
   }
   const checkWritable = () => assertWritable(transport);
   checkWritable();
   gameDisplaySaving = true;
   try {
    publishClientUpdate();
    const current = await helper.displayContext(transport, true);
    if (!canSetGameDisplay(current.phase) || current.directory !== directory) {
     throw Error('客户端状态或游戏目录已变化，请重试');
    }
    await saveBorderless(directory, {
     confirm: async () => {
      if (!canSetGameDisplay((await helper.displayContext(transport, false)).phase)) {
       throw Error('游戏已开始，请在下一局开始前切换');
      }
     },
     beforeWrite: checkWritable,
    });
    gameDisplay = {mode: 'borderless', transport, directory, at: now()};
   } catch (error) {
    gameDisplay.at = 0;
    throw error;
   } finally {
    gameDisplaySaving = false;
    publishClientUpdate();
   }
  });
 }

 function rendererFields(client) {
  if (!showGameDisplay(client)) return {};
  return {
   gameDisplay: 'fullscreen',
   ...(gameDisplaySaving ? {gameDisplayPending: true} : {}),
  };
 }

 return {
  scan,
  showGameDisplay,
  rendererFields,
  isSaving: () => gameDisplaySaving,
 };
}

module.exports = {createGameDisplayCoordinator};
