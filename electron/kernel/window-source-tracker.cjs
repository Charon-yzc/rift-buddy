const {isDeepStrictEqual} = require('node:util');

function createWindowSourceTracker({requireBuildSource}) {
  const windowSources = new WeakMap();

  const noteWindowSource = (sender, source, epoch, {saveFallback = false} = {}) => {
    const selected = requireBuildSource(source);
    let entry = windowSources.get(sender);
    if (epoch !== undefined && (!Number.isSafeInteger(epoch) || epoch < 0)) {
      throw Error('配置来源状态格式不正确');
    }
    if (entry?.helperLocked && (epoch !== undefined && epoch !== entry.epoch || !isDeepStrictEqual(entry.source, selected))) {
      throw Error('连接助手正在应用该窗口的配置，请完成后再切换来源');
    }
    if (!entry) {
      entry = {source: selected, epoch: epoch ?? 0, destroyed: false};
      windowSources.set(sender, entry);
      const invalidate = () => {
        entry.destroyed = true;
        windowSources.delete(sender);
      };
      const onNavigation = (_event, _url, inPlace, mainFrame) => {
        if (mainFrame && !inPlace) {
          invalidate();
          sender.removeListener('did-start-navigation', onNavigation);
        }
      };
      sender.on('did-start-navigation', onNavigation);
      sender.once('destroyed', invalidate);
    } else if (epoch === undefined) {
      if (!isDeepStrictEqual(entry.source, selected)) {
        if (!saveFallback) throw Error('配置来源已变化，请重新选择');
        entry.source = selected;
        entry.epoch++;
      }
    } else if (epoch < entry.epoch || (epoch === entry.epoch && !isDeepStrictEqual(entry.source, selected))) {
      throw Error('配置来源已变化，请重新选择');
    } else if (epoch > entry.epoch) {
      entry.source = selected;
      entry.epoch = epoch;
    }
    return {sender, entry, epoch: entry.epoch};
  };

  const sourceBindingCurrent = binding => !!binding && !binding.entry.destroyed && binding.entry.epoch === binding.epoch;

  const setHelperSourceLock = (binding, locked, source) => {
    if (!binding) return;
    if (locked) binding.entry.helperLocked = true;
    else delete binding.entry.helperLocked;
    if (!binding.entry.destroyed) {
      try {
        binding.sender.send('build-source-lock', locked ? {locked: true, source: requireBuildSource(source)} : {locked: false});
      } catch {}
    }
  };

  return {windowSources, noteWindowSource, sourceBindingCurrent, setHelperSourceLock};
}

module.exports = {createWindowSourceTracker};
