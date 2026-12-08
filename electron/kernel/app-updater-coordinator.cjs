'use strict';

const path = require('node:path');

function buildAppUpdateBase({app, storeRoot, env = process.env, execPath = process.execPath}) {
 return {
  currentVersion: app.getVersion(),
  installDir: app.isPackaged ? path.dirname(execPath) : '',
  tempDir:
   env.RIFT_BUDDY_UPDATE_TEMPDIR ||
   (env.RIFT_BUDDY_USER_DATA
    ? path.join(storeRoot, 'update-tmp')
    : path.join(app.getPath('temp'), 'rift-buddy-update')),
  storeFile: path.join(storeRoot, 'app-update.json'),
  ...(env.RIFT_BUDDY_UPDATE_FEED
   ? {feedUrl: env.RIFT_BUDDY_UPDATE_FEED, insecureHosts: ['127.0.0.1', '::1', 'localhost']}
   : {}),
  dryRun: env.RIFT_BUDDY_UPDATE_DRY_RUN === '1',
  ...(env.RIFT_BUDDY_UPDATE_DIAGNOSTIC_NO_UI === '1' ? {diagnosticNoUi:true} : {}),
  ...(env.RIFT_BUDDY_RELEASE_PUBLIC_KEY ? {releasePublicKey:env.RIFT_BUDDY_RELEASE_PUBLIC_KEY} : {}),
 };
}

function createAppUpdaterCoordinator({
 guard,
 shell,
 app,
 updater,
 initialUpdater,
 compareVersions,
 releasePageUrl,
 getState,
 isQuitting,
 markQuitting,
 publishProgress,
 scheduleTimeout = (fn, ms) => setTimeout(fn, ms),
 scheduleImmediate = fn => globalThis.setImmediate?.(fn),
 now = () => Date.now(),
 startBackgroundSweeps = true,
}) {
 const appUpdater = initialUpdater || updater();
 let status = {phase: 'idle'};
 let flight = null;
 let abort = null;
 let installFlight = null;
 let stopMode = null;
 let startupSweep = null;

 const pendingStartupSweep = () => (flight === startupSweep ? startupSweep : null);
 const publish = snapshot => {
  status = snapshot;
  publishProgress(snapshot);
 };

 function scheduleCleanupRetry() {
  // A freshly installed app can start just before the installer releases its
  // executable. Retry after that handoff, never during an active transfer.
  const timer = scheduleTimeout(() => {
   if (flight || installFlight || abort) return;
   flight = Promise.resolve()
    .then(() => appUpdater.sweep())
    .catch(() => {})
    .finally(() => {
     flight = null;
    });
  }, 15000);
  timer?.unref?.();
  return timer;
 }

 function scheduleInitialSweep() {
  const handle = scheduleImmediate(() => {
   if (isQuitting() || flight || installFlight || abort) return;
   const sweepStartedAt = now();
   flight = Promise.resolve()
    .then(() => appUpdater.sweep())
    .catch(() => {})
    .finally(() => {
     flight = null;
     if (!isQuitting() && now() - sweepStartedAt >= 15000) {
      // A slow startup sweep can keep the regular cleanup timer from running.
      const retry = scheduleTimeout(() => {
       if (isQuitting() || flight || installFlight || abort) return;
       flight = Promise.resolve()
        .then(() => appUpdater.sweep())
        .catch(() => {})
        .finally(() => {
         flight = null;
        });
      }, 15000);
      retry?.unref?.();
     }
    });
   startupSweep = flight;
   startupSweep.then(() => {
    startupSweep = null;
   });
  });
  handle?.unref?.();
  return handle;
 }

 if (startBackgroundSweeps) {
  scheduleCleanupRetry();
  scheduleInitialSweep();
 }

 async function readPausedForBootstrap() {
  // The startup sweep preserves newer checkpoints, so reading one can overlap it.
  const updateStatus = status;
  const canReadPaused = () =>
   status === updateStatus &&
   updateStatus.phase === 'idle' &&
   !abort &&
   !installFlight &&
   (!flight || flight === startupSweep);
  const service = canReadPaused() ? updater() : null;
  const rawPaused = service ? await service.partial().catch(() => null) : null;
  const paused =
   rawPaused?.release?.version && compareVersions(rawPaused.release.version, app.getVersion()) > 0
    ? rawPaused
    : null;
  let validKept = null;
  if (canReadPaused() && typeof service?.pending === 'function') {
   const kept = await service.pending().catch(() => null);
   if (
    kept &&
    canReadPaused() &&
    compareVersions(kept.version, app.getVersion()) > 0 &&
    (!paused || compareVersions(kept.version, paused.release.version) >= 0) &&
    (!service.verify || (await service.verify(kept, {cleanupOnFailure: false}).catch(() => false))) &&
    canReadPaused()
   ) {
    validKept = kept;
   }
  }
  if (validKept && canReadPaused()) {
   status = {
    phase: 'ready',
    release: {version: validKept.version, tag: validKept.tag, url: releasePageUrl(validKept.tag), publishedAt: null},
    record: {
     version: validKept.version,
     bytes: validKept.bytes,
     sha256: validKept.sha256,
     kind: validKept.kind,
     via: validKept.via || 'direct',
     fallback: validKept.fallback || false,
    },
   };
   return status;
  }
  if (paused && canReadPaused()) {
   status = {
    phase: 'paused',
    release: paused.release,
    received: paused.received,
    total: paused.total,
    kind: paused.kind,
    via: paused.via,
   };
   return status;
  }
  return status;
 }

 const handlers = {
  'app-update-open-folder': async () => {
   const directory = await updater().downloadDirectory();
   const error = await shell.openPath(directory);
   if (error) throw Error('无法打开更新文件夹：' + error);
   return true;
  },

  'app-update-check': async (silent = false) => {
   const pending = pendingStartupSweep();
   if (pending) await pending;
   if (isQuitting() || flight || abort || installFlight) return status;
   const prev = status;
   const service = updater();
   flight = (async () => {
    if (!silent) publish({phase: 'checking'});
    let checkedKept = false, validKept = false;
    try {
     const kept = await service.pending();
     checkedKept = true;
     validKept = Boolean(
      kept && compareVersions(kept.version, app.getVersion()) > 0 && (await service.verify(kept))
     );
     const rawPaused = await service.partial?.();
     const paused =
      rawPaused?.release?.version && compareVersions(rawPaused.release.version, app.getVersion()) > 0
       ? rawPaused
       : null;
     const cachedVersion =
      validKept && (!paused || compareVersions(kept.version, paused.release.version) >= 0)
       ? kept.version
       : paused?.release.version;
     let result;
     try {
      result = await service.check();
     } catch (error) {
      if (!cachedVersion) throw error;
     }
     if (
      result?.status === 'available' &&
      (!cachedVersion || compareVersions(result.release.version, cachedVersion) > 0)
     ) {
      if (cachedVersion) await service.cleanup();
      if (silent && getState().preferences.dismissedAppVersion === result.release.tag) {
       publish({phase: 'current', release: result.release, dismissed: true});
      } else {
       publish({phase: 'available', release: result.release});
      }
     } else if (validKept && cachedVersion === kept.version) {
      publish({
       phase: 'ready',
       release: {version: kept.version, tag: kept.tag, url: releasePageUrl(kept.tag), publishedAt: null},
       record: {
        version: kept.version,
        bytes: kept.bytes,
        sha256: kept.sha256,
        kind: kept.kind,
        via: kept.via || 'direct',
        fallback: kept.fallback || false,
       },
      });
     } else if (paused) {
      publish({
       phase: 'paused',
       release: paused.release,
       received: paused.received,
       total: paused.total,
       kind: paused.kind,
       via: paused.via,
      });
     } else {
      if (silent && result?.status === 'available' && getState().preferences.dismissedAppVersion === result.release?.tag) {
       publish({phase: 'current', release: result.release, dismissed: true});
      } else {
       publish({phase: result?.status || 'current', release: result?.release || null});
      }
     }
    } catch (error) {
     if (silent) {
      if (prev.phase === 'ready' && checkedKept && !validKept) publish({phase: 'idle'});
     } else {
      publish({phase: 'error', error: error.message});
      throw error;
     }
    } finally {
     flight = null;
    }
    return status;
   })();
   return flight;
  },

  'app-update-download': async options => {
   const pending = pendingStartupSweep();
   if (pending) await pending;
   if (isQuitting()) throw Error('程序正在退出');
   if (flight || abort || installFlight) throw Error('软件更新正在处理，请等待本次完成');
   const release = status.release;
   if (!['available', 'paused', 'error'].includes(status.phase) || !release || release.manualOnly) {
    throw Error('没有可下载的新版本，请先检查更新');
   }
   abort = new AbortController();
   stopMode = null;
   let fellBack = false;
   const forceFull = Boolean(options?.forceFull);
   const prev = status;
   const service = updater();
   const settleStopped = async record => {
    let paused;
    try {
     paused = stopMode === 'pause' ? await service.partial?.() : null;
    } catch (error) {
     publish({...status, phase: 'paused', release, error: error.message});
     throw error;
    }
    // Cancel can supersede pause while the checkpoint is being read.
    if (stopMode === 'pause') {
     if (!paused && !record) {
      publish({phase: 'available', release});
      return status;
     }
     publish({
      phase: 'paused',
      release,
      received: paused?.received || record?.bytes || 0,
      total: paused?.total ?? record?.bytes ?? null,
      kind: paused?.kind || record?.kind || status.kind,
      via: paused?.via || record?.via || status.via,
     });
     return status;
    }
    try {
     await service.cleanup();
    } catch (error) {
     publish({...status, phase: 'paused', release, error: error.message});
     throw error;
    }
    publish({phase: 'available', release, cancelled: true});
    return status;
   };
   flight = Promise.resolve()
    .then(async () => {
     let record;
     try {
      publish({
       phase: 'downloading',
       release,
       incrementalFailed: false,
       received: prev.phase === 'paused' && !forceFull ? prev.received : 0,
       total: prev.phase === 'paused' && !forceFull ? prev.total : null,
       kind: forceFull ? 'full' : prev.kind,
       via: prev.phase === 'paused' && !forceFull ? prev.via || null : null,
      });
      let lastPublishAt = 0, lastPublishBytes = -1, lastPublishTotal = undefined, lastPublishVia = null, lastPublishPhase = '', lastPublishKind = '';
      record = await service.download(release, {
       signal: abort.signal,
       forceFull: forceFull || prev.phase === 'paused' && prev.kind === 'full',
       onProgress: p => {
        if (stopMode) return;
        if (p.note === 'mirror-fallback') fellBack = true;
        const nextPhase = p.stage === 'verifying' ? 'verifying' : 'downloading';
        const nextStatus = {
         phase: nextPhase,
         release,
         incrementalFailed: false,
         received: p.received,
         total: p.total,
         via: p.via || null,
         kind: p.kind || 'full',
         fallbackNotice: fellBack && (!p.via || p.via === 'direct'),
        };
        const currentAt = now();
        if (
         nextPhase === 'downloading' &&
         !p.note &&
         nextStatus.via === lastPublishVia &&
         nextStatus.kind === lastPublishKind &&
         nextStatus.total === lastPublishTotal &&
         nextPhase === lastPublishPhase &&
         p.received !== p.total &&
         lastPublishBytes > 0 &&
         p.received > lastPublishBytes &&
         currentAt - lastPublishAt < 64 &&
         p.received - lastPublishBytes < 262144
        ) {
         status = nextStatus;
         return;
        }
        lastPublishAt = currentAt;
        lastPublishBytes = p.received;
        lastPublishTotal = nextStatus.total;
        lastPublishVia = nextStatus.via;
        lastPublishKind = nextStatus.kind;
        lastPublishPhase = nextPhase;
        publish(nextStatus);
       },
      });
     } catch (error) {
      if (stopMode) return settleStopped();
      publish({phase: 'error', release, error: error.message, incrementalFailed: error.incremental === true});
      throw error;
     }
     if (stopMode) return settleStopped(record);
     publish({
      phase: 'ready',
      release,
      record: {
       version: record.version,
       bytes: record.bytes,
       sha256: record.sha256,
       kind: record.kind,
       via: record.via || 'direct',
       fallback: Boolean(record.fallback || (fellBack && (!record.via || record.via === 'direct'))),
      },
     });
     return status;
    })
    .finally(() => {
     abort = null;
     stopMode = null;
     flight = null;
    });
   return flight;
  },

  'app-update-pause': async () => {
   if (!abort || stopMode || status.phase !== 'downloading') return false;
   stopMode = 'pause';
   publish({...status, phase: 'pausing'});
   abort.abort('pause');
   await flight;
   return true;
  },

  'app-update-cancel': async () => {
   const pending = pendingStartupSweep();
   if (pending) await pending;
   if (isQuitting()) return false;
   if (abort) {
    stopMode = 'cancel';
    publish({...status, phase: 'cancelling'});
    abort.abort('cancel');
    await flight;
    return true;
   }
   if (flight || installFlight) return false;
   const prev = status;
   const service = updater();
   const paused = prev.phase === 'error' ? await service.partial?.().catch(() => null) : null;
   if (isQuitting() || flight || abort || installFlight || status !== prev) return false;
   if (prev.phase !== 'paused' && !paused) return false;
   const release = prev.release || paused?.release || null;
   flight = Promise.resolve()
    .then(async () => {
     publish({...prev, phase: 'cancelling'});
     try {
      await service.cleanup();
      publish(release ? {phase: 'available', release, cancelled: true} : {phase: 'idle'});
      return true;
     } catch (error) {
      publish({...prev, error: error.message});
      throw error;
     }
    })
    .finally(() => {
     flight = null;
    });
   return flight;
  },

  'app-update-install': async () => {
   const pending = pendingStartupSweep();
   if (pending) await pending;
   if (installFlight) return installFlight;
   if (isQuitting()) throw Error('程序正在退出');
   if (flight || abort || status.phase !== 'ready') throw Error('请等待安装包下载并校验完成');
   const prev = status;
   const service = updater();
   installFlight = Promise.resolve()
    .then(async () => {
     publish({...prev, phase: 'installing', error: ''});
     try {
      let latest;
      const checkAbort = new AbortController();
      const checkTimer = scheduleTimeout(() => checkAbort.abort('install-check-timeout'), 3500);
      checkTimer?.unref?.();
      try {
       latest = await service.check({signal: checkAbort.signal});
      } catch {}
      finally {
       clearTimeout(checkTimer);
      }
      if (
       latest?.status === 'available' &&
       compareVersions(latest.release.version, prev.release?.version || prev.record?.version) > 0
      ) {
       await service.cleanup();
       publish({phase: 'available', release: latest.release});
       return {launched: false, newerAvailable: true};
      }
      const record = await service.install();
      if (record.dryRun) {
       publish(prev);
       return record;
      }
      markQuitting();
      app.quit();
      return record;
     } catch (error) {
      const kept = await service.pending().catch(() => null);
      publish(kept ? {...prev, error: error.message} : {phase: 'error', release: prev.release || null, error: error.message});
      throw error;
     }
    })
    .finally(() => {
     installFlight = null;
    });
   return installFlight;
  },

  'app-update-delete': async () => {
   const pending = pendingStartupSweep();
   if (pending) await pending;
   if (flight || abort || installFlight) throw Error('软件更新正在处理，请等待本次完成');
   const service = updater();
   flight = Promise.resolve()
    .then(async () => {
     await service.cleanup();
     publish({phase: 'idle'});
     return true;
    })
    .finally(() => {
     flight = null;
    });
   return flight;
  },
 };

 if (guard) {
  for (const [channel, fn] of Object.entries(handlers)) guard(channel, fn);
 }

 return {
  handlers,
  getStatus: () => status,
  setStatus: next => { status = next; },
  getFlight: () => flight,
  setFlight: next => { flight = next; },
  getInstallFlight: () => installFlight,
  setInstallFlight: next => { installFlight = next; },
  getAbort: () => abort,
  setAbort: next => { abort = next; },
  readPausedForBootstrap,
  scheduleCleanupRetry,
  scheduleInitialSweep,
 };
}

module.exports = {buildAppUpdateBase, createAppUpdaterCoordinator};
