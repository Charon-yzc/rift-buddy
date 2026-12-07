// Settings page view template extracted from src/app.mjs.
import {escape as e, button, dateLabel} from '../ui.mjs';
import {buildSourceLabel} from '../core/build-source.mjs';
import {RULES_PATCH} from '../core/rules.mjs';
import {buildDataChannelsSummary} from '../core/data-channels-status.mjs';
import {catalogPanel} from '../catalog-view.mjs';
import {appUpdatePanel} from '../app-update-view.mjs';

const GUIDE_FEATURES = [
  ['guideEconomy', '双方装备价值'],
  ['guideEquipment', '本局装备指引'],
  ['guideHexRoutes', '海克斯路线', false],
  ['guideSkills', '单行加点'],
  ['guideJungle', '打野规划'],
];

const GUIDE_AFTER_GAME_OPTIONS = [
  ['hide', '隐藏指引'],
  ['collapse', '收起小窗'],
  ['keep', '保持显示'],
];

const CATALOG_BASE_LABELS = {
  installed: '手动应用',
  community: '社区',
  bundled: '软件内置',
};

function settingToggle(action, label, on) {
  return `<div class="setting-row"><b>${label}</b><button class="switch ${on ? 'on' : ''}" data-action="${action}" role="switch" aria-checked="${on}" aria-label="${label}"><i></i></button></div>`;
}

export function renderSettingsView({
  data,
  saved,
  client,
  boot,
  appUpdate,
  manualSyncing,
  updating,
  updateMessage,
}) {
  const prefs = saved.preferences;
  const guideFeatureRows = GUIDE_FEATURES.map(([field, label, defaultOn = true]) => {
    const enabled = prefs[field] ?? defaultOn;
    return `<div class="setting-row"><b>${label}</b><button class="switch ${enabled ? 'on' : ''}" data-action="guide-feature" data-field="${field}" role="switch" aria-label="${label}" aria-checked="${enabled}"><i></i></button></div>`;
  }).join('');
  const afterGameOptions = GUIDE_AFTER_GAME_OPTIONS.map(
    ([id, label]) => `<option value="${id}" ${(prefs.guideAfterGame || 'hide') === id ? 'selected' : ''}>${label}</option>`,
  ).join('');
  const hexScanPosition = prefs.guideHexScanPosition === 'top' ? 'top' : 'bottom';
  const channelsSummary = buildDataChannelsSummary(data)
    .map(row => `<li class="data-channel-row is-${e(row.state)}"><b>${e(row.label)}</b><span>${e(row.detail)}</span></li>`)
    .join('');
  const sourceRows = [
    ['Riot Data Dragon', '英雄、装备、符文、召唤师技能', 'https://developer.riotgames.com/docs/lol'],
    ['腾讯英雄联盟', '国服名称与搜索别名', 'https://lol.qq.com/data/info-heros.shtml'],
    ['CommunityDragon', '英雄数值与游戏资源', 'https://www.communitydragon.org'],
    ['OP.GG', buildSourceLabel(data.buildSource), 'https://op.gg/lol/champions'],
  ]
    .map(([name, desc, url]) => `<div class="source-row"><span><b>${name}</b> · ${e(desc)}</span>${button('link', '查看', '', 'quiet small', `data-url="${url}"`)}</div>`)
    .join('');

  return `<div class="settings-grid">
 <section class="panel"><div class="panel-head"><h3>窗口与显示</h3></div><div class="panel-body"><div class="settings-actions">${button('player-flow-settings', '选人与侧栏', 'settings', 'small')}${button('theme-open', '配色', '', 'small')}${button('presentation-open', '字号与局内指引', 'settings', 'small')}${button('recover-guide', '找回指引', 'book', 'quiet small')}</div>${settingToggle('client-companion', '选人时显示侧栏', prefs.clientCompanion !== false)}${settingToggle('chat-notice', '配置完成后向队伍播报', prefs.chatNotice === true)}<details class="ui-help" open><summary>自动显示与局内窗口</summary>${settingToggle('guide-auto-show', '开局自动显示小窗', prefs.guideAutoShow !== false)}${guideFeatureRows}
 <div class="setting-row"><label for="guide-hex-scan-position"><b>海克斯三选一浮窗位置</b></label><select class="select" id="guide-hex-scan-position"><option value="bottom" ${hexScanPosition === 'bottom' ? 'selected' : ''}>卡片正下方（避开官方气泡）</option><option value="top" ${hexScanPosition === 'top' ? 'selected' : ''}>卡片正上方</option></select></div>
 ${settingToggle('post-game-popup', '赛后评分窗口', prefs.postGamePopup !== false)}</details><div class="setting-row"><b>对局结束后</b><select class="select" id="guide-after-game" aria-label="游戏结束后的指引">${afterGameOptions}</select></div><details class="ui-help"><summary>窗口与快捷键说明</summary><p>助手 Ctrl + Shift + Space；指引 Ctrl + Shift + G；海克斯三选一识卡 Alt + Q。窗口可移动、缩放，并在窗口设置恢复默认。</p><p>游戏建议使用无边框或窗口模式。独占全屏可能遮住指引并影响截屏识卡。</p>${button('window-info', '窗口检查', '', 'small')}</details></div></section>
 <section class="panel settings-connection"><div class="panel-head"><h3>游戏启动与连接</h3><span class="badge ${client.connected ? 'green' : ''}">${client.connected ? '已连接' : '未连接'}</span></div><div class="panel-body">${!client.connected ? `<p class="callout warning">${e(client.message)}</p>` : ''}<div class="settings-actions">${button('launch-game', '打开英雄联盟', 'arrow', 'primary')}${button('sync', manualSyncing ? '连接中…' : '重新连接', 'refresh', 'small', manualSyncing ? 'disabled' : '')}</div>${settingToggle('auto-sync', '自动同步选人', prefs.autoSync !== false)}${settingToggle('auto-live', '读取局内装备', prefs.autoLive !== false)}<details class="ui-help settings-launch-paths" data-disclosure-key="settings-launch-paths"><summary>启动与目录</summary><div class="setting-row"><div class="settings-path"><b>启动程序</b><p>${e(prefs.launchPath || '自动：优先 WeGame 英雄联盟')}</p></div><div class="settings-actions">${button('choose-launch-path', '选择程序', '', 'small')}${button('reset-launch-path', '恢复默认', '', 'small')}</div></div><div class="setting-row"><div class="settings-path"><b>游戏目录</b><p>${e(prefs.installPath || '自动检测')}</p></div>${button('choose-dir', '更改', '', 'small')}</div></details><details class="ui-help"><summary>连接与权限说明</summary><p>读取公开选人和本机局内数据是自动的，不需要先授权。</p><p>仅当英雄联盟客户端以管理员身份运行时，Windows 可能要求一次权限确认；确认后助手会自动继续读取。连接失败时仍可手动搭配和查资料。</p></details></div></section>
 ${appUpdatePanel({version: boot?.version, preferences: prefs, update: appUpdate, downloadDirectory: boot?.appUpdateDownloadDirectory})}
 <section class="panel"><div class="panel-head"><h3>游戏资料</h3><span class="badge">${e(data.version)}</span></div><div class="panel-body">${settingToggle('auto-check', '自动更新游戏资料', !!prefs.autoCheck)}<div class="setting-row"><span role="status">${e(data.dataFeed?.message || '使用本地资料')}</span>${data.dataFeed?.reason === 'manual-base' && data.dataFeed.release ? button('adopt-server-data', '采用服务器资料', '', 'small', `data-release="${e(data.dataFeed.release)}"`) : button('refresh-statistics', data.dataFeed?.phase === 'checking' ? '检查中…' : '检查更新', 'refresh', 'small', data.dataFeed?.phase === 'checking' ? 'disabled' : '')}</div><div class="setting-row"><span role="status">社区快照 · ${e(data.communityFeed?.message || '使用内置资料')}${data.communityFeed?.version ? ' · ' + e(data.communityFeed.version) : ''}</span></div><div class="setting-row"><span>峡谷组合库 · ${e(CATALOG_BASE_LABELS[data.catalogInfo?.baseKind] || '来源待确认')}${data.catalogInfo?.version ? ' · ' + e(data.catalogInfo.version) : ''}${data.catalogInfo?.personalCount ? ' · 含个人组合' : ''}</span></div><div class="setting-row"><span>基础资料 · 内容更新 ${dateLabel(data.fetchedAt)}${data.dataFeed?.mode === 'generation' && data.dataFeed?.serverCheckedAt ? ' · 核对 ' + dateLabel(data.dataFeed.serverCheckedAt) : ''}</span>${button('update', updating ? '更新中…' : '单独检查', 'refresh', 'small', updating ? 'disabled' : '')}</div><details class="ui-help data-channels-details" data-disclosure-key="settings-data-channels"><summary>自动资料频道详情</summary><ul class="data-channels-list">${channelsSummary}</ul></details>${updateMessage ? `<p id="update-message" role="status">${e(updateMessage)}</p>` : '<span id="update-message" role="status"></span>'}<details class="ui-help"><summary>版本与离线说明</summary><p>后台检查英雄资料、排行榜、配置和已复核社区玩法，选人和对局期间暂存，回到大厅后整体启用；失败继续使用本地资料。地域、段位和统计时间保留。</p><p>同补丁下与服务器不同的手动资料会保留，需你选择采用。国服版本以客户端为准；峡谷组合库中的社区玩法由人工复核后更新，自定义组合保留。</p></details></div></section>
 <details class="settings-details"><summary>组合库管理</summary>${catalogPanel(data)}</details>
 <details class="settings-details"><summary>数据来源与版本</summary><div class="panel-body">${sourceRows}<p class="bottom-note">机制规则 ${RULES_PATCH}，不预测胜率。${data.patch !== RULES_PATCH ? '基础资料已更新，规则仍需复核。' : ''}${data.augmentError ? e(data.augmentError) : ''}</p></div></details>
 <details class="settings-details"><summary>备份与关于</summary><div class="panel-body"><div class="settings-actions">${button('import', '导入备份', 'upload', 'small')}${button('export', '导出备份', 'download', 'small')}</div><p class="bottom-note">备份收藏、英雄池和偏好；导入时合并收藏与排除列表。</p><p class="bottom-note">${e(boot.dataPath || '当前浏览器')}<br>游戏资源归 Riot Games 所有。开黑搭子是独立工具，未获 Riot Games 或腾讯认可或赞助。</p></div></details></div>`;
}
