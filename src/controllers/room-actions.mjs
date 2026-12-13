// Room collaboration click action controller extracted from src/app.mjs.
import {proposalKey, decodeRoomInvitation, validPin, validRoomCode} from '../core/room.mjs';
import {roomBallotBoard} from '../core/room-ballot.mjs';
import {adoptRoomLineup, roomLineupIdentity} from '../core/room-lineup.mjs';
import {localPickEligibility} from '../core/pick-eligibility.mjs';
import {captureRoomStrategy, roomPreparation} from '../core/room-configuration.mjs';
import {preparationShare} from '../core/preparation-file.mjs';
import {creativeMemberCombo, creativeComboContext} from '../core/creative-plan.mjs';
import {recommendationKey} from '../core/preparation.mjs';
import {combinationDialog} from '../draft-library-view.mjs';
import {
  roomConfigurationDialog,
  roomConfigurationText,
  roomMissingConfigurationDialog,
  roomPreparationFileDialog,
} from '../room-view.mjs';
import {renderRoomBallotDetailsModal} from './picker-view.mjs';

export function roomErrorMessage(error) {
  const raw = String(error?.message || '').replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  if (/ECONNREFUSED/.test(raw)) return '连接被拒绝：确认房主已创建房间，地址和端口正确';
  if (/EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|ETIMEOUT|timeout|超时/i.test(raw)) {
    return '无法连接：确认和房主在同一局域网或虚拟局域网，并检查防火墙';
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(raw)) return '地址无法解析：请让房主重新发送邀请码';
  return raw || '操作失败，请重试';
}

export function createRoomActionHandler(ctx) {
  const resolveBallotBoard = ctx.roomBallotBoard || roomBallotBoard;
  const resolveAdoptRoomLineup = ctx.adoptRoomLineup || adoptRoomLineup;
  const resolveRoomLineupIdentity = ctx.roomLineupIdentity || roomLineupIdentity;
  const resolveCaptureRoomStrategy = ctx.captureRoomStrategy || captureRoomStrategy;
  const resolveRoomPreparation = ctx.roomPreparation || roomPreparation;
  const resolveRecommendationKey = ctx.recommendationKey || recommendationKey;
  const resolveLocalPickEligibility = ctx.localPickEligibility || localPickEligibility;
  const doc = () => ctx.document || document;

  const roomViewContext = () => ({room: ctx.state.room, client: ctx.state.client, streamer: !!ctx.history.state.streamer});

  const ballotRows = () => {
    const s = ctx.state;
    const eligibility = resolveLocalPickEligibility(s.client, s.slots, s.data.champions, {
      scope: s.scope, soloRole: ctx.taskOwnRole(), playerPosition: s.saved?.draft?.playerPosition,
    });
    return resolveBallotBoard(s.room, ctx.publicDraftContext(), s.data.champions, {
      scope: s.scope,
      soloRole: ctx.taskOwnRole(),
      clientSession: s.client.connected ? s.client.session : null,
      party: ctx.currentParty(),
      includePreselected: ctx.includePublicPreselection(),
      playerPosition: s.saved?.draft?.playerPosition,
      eligibleByRole: eligibility.eligibleByRole,
      patch: s.data.patch,
      catalogStatus: s.data.catalogInfo?.status,
    });
  };

  async function handleAction(action, el) {
    const s = ctx.state;
    const {api, overlay} = ctx;

    if (action === 'room-focus') {
      ctx.closeOverlay();
      if (s.windowLayout.docked) s.companionTab = 'room';
      else s.route = 'room';
      ctx.render();
      return true;
    }
    if (action === 'room-reconnect' || action === 'room-retry-current') {
      const manual = action === 'room-retry-current';
      const target = el.dataset.roomId ? {roomId: el.dataset.roomId, sessionGen: Number(el.dataset.sessionGen)} : null;
      const active = s.room && s.room.mode !== 'idle';
      if (target ? !active || s.room.room !== target.roomId || s.room.sessionGen !== target.sessionGen ||
          s.room.transport !== 'relay' || (manual ? s.room.auto || s.room.link !== 'failed' : !s.room.auto)
        : active || manual) throw Error('房间已变化，请按当前状态操作');
      if (!(manual ? api.roomRetryCurrent : api.roomReconnect)) throw Error('重新连接请在桌面版使用');
      if (s.roomBusy) return true;
      s.roomBusy = true;
      s.roomError = '';
      ctx.render();
      try {
        const result = await (manual ? api.roomRetryCurrent(target) : api.roomReconnect(target));
        if (manual && (s.room?.sessionGen !== target.sessionGen || s.room?.room !== target.roomId)) return true;
        ctx.applyRoomSnapshot(result);
        s.roomShareSig = '';
        await ctx.publishRoomShare({force: true});
        ctx.toast(manual ? '已重连原房间' : '已连接当前游戏组队的房间');
      } catch (error) {
        s.roomError = roomErrorMessage(error);
        ctx.toast(s.roomError, true);
      } finally {
        s.roomBusy = false;
        ctx.render();
      }
      return true;
    }
    if (action === 'room-to-draft') {
      s.route = 'draft';
      s.companionTab = 'recommend';
      ctx.closeOverlay();
      ctx.render();
      ctx.queueCompanionRecommendation();
      return true;
    }
    if (action === 'room-connect-focus') {
      doc().querySelector('#room-connection')?.scrollIntoView({block: 'start'});
      return true;
    }
    if (action === 'room-own-edit') {
      const plan = ctx.roomOwnPreparation();
      if (!plan) throw Error('请先选择自己的英雄与位置');
      ctx.showBuild(plan.selection.id, plan.selection.role, plan.selection.mode, plan.selection);
      return true;
    }
    if (action === 'room-combinations') {
      ctx.closeOverlay();
      s.comboView = {kind: 'trios', style: 'all', query: '', fit: false, source: 'all', configured: false};
      overlay.innerHTML = combinationDialog(s.data, s.comboView, s.slots);
      doc().querySelector('#combo-search')?.focus();
      return true;
    }
    if (action === 'room-copy-plan') {
      const share = ctx.roomSharePayload();
      if (!share?.configurations?.length) throw Error('请先准备阵容');
      await api.copy(share.configurations.map(c => roomConfigurationText(c, s.data, '本机方案', share.strategy)).join('\n\n'));
      ctx.toast('配合与配置已复制');
      return true;
    }
    if (action === 'room-host') {
      if (!api.roomHost) throw Error('局域网房间请在桌面版使用');
      if (s.roomBusy) return true;
      s.roomBusy = true;
      s.roomError = '';
      ctx.render();
      try {
        ctx.applyRoomSnapshot(await api.roomHost());
        s.roomAddresses = (await api.roomAddresses?.()) || [];
        s.roomShareSig = '';
        s.roomShareWarned = false;
        await ctx.publishRoomShare({force: true});
        ctx.toast('房间已创建，把邀请码和口令发给队友');
      } catch (error) {
        s.roomError = roomErrorMessage(error);
      } finally {
        s.roomBusy = false;
      }
      ctx.render();
      return true;
    }
    if (action === 'room-scan') {
      if (!api.roomScan) throw Error('局域网房间请在桌面版使用');
      if (s.roomScanning) return true;
      s.roomScanning = true;
      s.roomScanResults = null;
      s.roomError = '';
      ctx.render();
      try {
        s.roomScanResults = await api.roomScan();
      } catch (error) {
        s.roomError = roomErrorMessage(error);
      } finally {
        s.roomScanning = false;
      }
      ctx.render();
      return true;
    }
    if (action === 'room-refresh-addresses') {
      s.roomAddresses = (await api.roomAddresses?.()) || [];
      ctx.render();
      ctx.toast('已刷新本机地址');
      return true;
    }
    if (action === 'room-fill') {
      s.roomInvite = el.dataset.invite || '';
      s.roomError = '';
      ctx.render();
      return true;
    }
    if (action === 'room-join') {
      if (!api.roomJoin) throw Error('局域网房间请在桌面版使用');
      if (s.roomBusy) return true;
      const target = decodeRoomInvitation(s.roomInvite.trim());
      if (!target) throw Error('粘贴房主复制的完整邀请，或输入 192.168.1.5:47833#482913');
      const secret = target.pin || s.roomPin.trim();
      if (!validPin(secret)) throw Error('口令是 6 位数字');
      s.roomBusy = true;
      s.roomError = '';
      ctx.render();
      try {
        ctx.applyRoomSnapshot(
          await api.roomJoin({host: target.host, port: target.port, room: target.room, pin: secret}),
        );
        s.roomShareSig = '';
        s.roomShareWarned = false;
        await ctx.publishRoomShare({force: true});
      } catch (error) {
        s.roomError = roomErrorMessage(error);
      } finally {
        s.roomBusy = false;
      }
      ctx.render();
      return true;
    }
    if (action === 'room-leave') {
      if (!api.roomLeave) throw Error('局域网房间请在桌面版使用');
      ctx.applyRoomSnapshot(await api.roomLeave());
      s.roomScanResults = null;
      s.roomError = '';
      s.roomShareSig = '';
      s.roomShareWarned = false;
      ctx.render();
      ctx.toast('已离开房间');
      return true;
    }
    if (action === 'room-transport') {
      s.roomTransport = el.dataset.id === 'relay' ? 'relay' : 'lan';
      s.roomError = '';
      ctx.render();
      return true;
    }
    if (action === 'room-relay-join') {
      if (!api.roomRelay) throw Error('中继房间请在桌面版使用');
      // The address is handed over as typed: the service explains exactly why a
      // given one is unusable, which a second, vaguer check here would only hide.
      if (!validRoomCode(s.roomRelayRoom.trim())) throw Error('房间码是 6 位数字');
      if (!validPin(s.roomPin.trim())) throw Error('口令是 6 位数字');
      if (s.roomBusy) return true;
      s.roomBusy = true;
      s.roomError = '';
      ctx.render();
      try {
        ctx.applyRoomSnapshot(
          await api.roomRelay(
            {url: s.roomRelayUrl.trim(), room: s.roomRelayRoom.trim(), pin: s.roomPin.trim()},
          ),
        );
        s.roomShareSig = '';
        s.roomShareWarned = false;
        await ctx.publishRoomShare({force: true});
        ctx.toast('已加入中继房间');
      } catch (error) {
        s.roomError = roomErrorMessage(error);
      } finally {
        s.roomBusy = false;
      }
      ctx.render();
      return true;
    }
    if (action === 'propose-result') {
      const r = s.results[Number(el.dataset.index)];
      if (!r || s.resultsSignature !== resolveRecommendationKey(ctx.recommendationInput())) throw Error('候选已变化，请重新推荐');
      if (!s.room || s.room.mode === 'idle') {
        ctx.closeOverlay();
        if (s.windowLayout.docked) s.companionTab = 'room';
        else s.route = 'room';
        ctx.render();
        ctx.toast('连接组队房间后即可提议阵容');
        return true;
      }
      const proposal = structuredClone(ctx.roomResultProposal(r));
      const proposalContext = ctx.resultProposalContext();
      const snapshot = await api.roomBallot({version: 1, proposal, addVote: proposalKey(proposal)});
      ctx.resultProposalSnapshots.set(r, {context: proposalContext, proposal: structuredClone(proposal)});
      ctx.applyRoomSnapshot(snapshot);
      ctx.render();
      ctx.toast('已提议并投票，等待队友选择');
      return true;
    }
    if (action === 'room-ballot-details') {
      const row = ballotRows().find(r => r.key === el.dataset.key);
      if (!row) throw Error('候选已撤回');
      ctx.closeOverlay();
      overlay.innerHTML = renderRoomBallotDetailsModal({
        row,
        champ: ctx.champ,
        roleName: ctx.roleName,
        ...roomViewContext(),
      });
      return true;
    }
    if (action === 'room-ballot-hero') {
      const row = ballotRows().find(r => r.key === el.dataset.key);
      if (!row) throw Error('候选已撤回');
      if (!row.proposal.lineup.some(member => member.champion === el.dataset.id && member.role === el.dataset.role)) {
        throw Error('候选已变化，请按当前阵容选择');
      }
      if (el.dataset.readonly !== 'true' && el.dataset.prepareClick === 'true') {
        await ctx.prepareCandidate(el);
        return true;
      }
      const config = row.proposal.configurations?.find(c => c.champion === el.dataset.id && c.role === el.dataset.role);
      ctx.closeOverlay();
      if (config) {
        s.roomConfigurationView = {
          config: structuredClone(config),
          from: row.from,
          strategy: row.proposal.strategy ? structuredClone(row.proposal.strategy) : null,
          localStrategy: resolveCaptureRoomStrategy(s.slots, s.data, s.activeCreativePlan, config.mode, s.saved.draft?.catalogChoice),
        };
        overlay.innerHTML = roomConfigurationDialog(s.roomConfigurationView.config, s.data, row.from, s.roomConfigurationView.strategy, {
          localStrategy: s.roomConfigurationView.localStrategy,
          ...roomViewContext(),
        });
      } else {
        overlay.innerHTML = roomMissingConfigurationDialog({
          id: el.dataset.id,
          role: el.dataset.role,
          mode: 'rift',
          nick: row.from,
          champ: ctx.champ,
          ...roomViewContext(),
        });
      }
      return true;
    }
    if (action === 'room-vote') {
      if (!ballotRows().some(row => row.key === el.dataset.key)) throw Error('提议已失效，请重新选择');
      ctx.applyRoomSnapshot(await api.roomBallot({version: 1, toggleVote: el.dataset.key}));
      ctx.render();
      return true;
    }
    if (action === 'room-adopt-ballot') {
      const originRoom = s.room?.room || '';
      const originGen = s.room?.sessionGen;
      const row = ballotRows().find(r => r.key === el.dataset.key);
      if (!row) throw Error('候选已撤回');
      if (s.client.connected && s.client.phase === 'ChampSelect') {
        await ctx.sync(false, {fresh: true});
        if (!s.client.connected || s.client.phase !== 'ChampSelect' || !s.client.session) {
          throw Error('无法确认本局选人，请重新同步');
        }
      }
      if ((s.room?.room || '') !== originRoom || s.room?.sessionGen !== originGen) throw Error('房间已切换，请重新选择候选');
      const current = ballotRows().find(r => r.key === el.dataset.key);
      if (!current) throw Error('候选已撤回，请重新选择');
      ctx.preservePlayerPosition();
      const adopted = resolveAdoptRoomLineup(
        {kind: 'state', v: 1, from: current.from, ...current.proposal, pick: null, at: Date.now()},
        s.data,
        s.slots,
        s.client,
        resolveLocalPickEligibility(s.client, s.slots, s.data.champions, {
          scope: 'party',
          soloRole: s.soloRole,
          playerPosition: s.saved.draft?.playerPosition,
        }),
        {...ctx.clientSyncOptions(), ownRole: ctx.taskOwnRole()},
      );
      s.slots = adopted.slots;
      s.unassigned = adopted.unassigned;
      s.activeCreativePlan = adopted.creativePlan;
      if (s.saved.draft) delete s.saved.draft.catalogChoice;
      s.lastTaskSelection = null;
      s.draftComparing = false;
      s.scope = 'party';
      for (const selection of adopted.configurations) ctx.preparations.remember(selection);
      s.creativePlanNotice = [
        adopted.conflicts.length ? '已保留本局选人或手动位置，未完全采用提议。' : '',
        adopted.configurationErrors.length ? '有' + adopted.configurationErrors.length + '套发送方配置与当前资料不符，保留本机参考。' : '',
        !current.proposal.configurations?.length ? '未收到具体配置，使用本机参考。' : '',
      ]
        .filter(Boolean)
        .join(' ');
      ctx.cancelRecommendation();
      s.results = [];
      s.offset = 0;
      s.companionPreview = null;
      s.companionTab = 'recommend';
      await ctx.persist({throwOnError: true, publishRoom: false});
      ctx.render();
      if (await ctx.publishRoomShare({force: true, targetRoom: originRoom, targetGen: originGen})) {
        if (s.room?.room === originRoom && s.room?.sessionGen === originGen) await ctx.confirmRoomAdoption(current, adopted);
      } else {
        s.creativePlanNotice = [s.creativePlanNotice, '本机方案已保存，房间同步失败，请检查连接后重新采用。'].filter(Boolean).join(' ');
      }
      ctx.render();
      ctx.toast(
        '已采用阵容' +
          (adopted.configurations.length ? '及 ' + adopted.configurations.length + ' 套发送方配置' : '；使用本机配置参考') +
          '。' +
          s.creativePlanNotice,
        !!s.creativePlanNotice,
      );
      return true;
    }
    if (action === 'room-copy-relay') {
      const text = s.room?.auto
        ? `开黑搭子组队房间｜中继 ${s.room?.relayUrl || ''}｜房间 ${s.room?.room || ''}｜口令 ${s.room?.pin || ''}`
        : `开黑搭子中继房间｜中继 ${s.room?.relayUrl || ''}｜房间 ${s.room?.room || ''}`;
      await api.copy(text);
      ctx.toast(s.room?.auto ? '地址、房间码和口令已复制；可直接发给队友手动加入' : '地址和房间码已复制；口令请另行告知');
      return true;
    }
    if (action === 'room-copy-invite') {
      await api.copy(`开黑搭子房间 ${s.room?.room || ''}｜邀请码 ${el.dataset.invite}｜口令 ${s.room?.pin || ''}`);
      ctx.toast('邀请信息已复制');
      return true;
    }
    if (action === 'room-file-export') {
      if (!api.exportPreparation) throw Error('准备文件请在桌面版使用');
      if (s.preparationFileBusy) return true;
      const snapshot = preparationShare({...ctx.roomSharePayload(), from: ctx.roomNickname(), at: Date.now()});
      s.preparationFileBusy = true;
      ctx.render();
      try {
        if (await api.exportPreparation(snapshot)) ctx.toast('准备文件已导出；请自行发给队友，助手不会上传');
      } catch (error) {
        ctx.toast(roomErrorMessage(error), true);
      } finally {
        s.preparationFileBusy = false;
        ctx.render();
      }
      return true;
    }
    if (action === 'room-file-import') {
      if (!api.importPreparation) throw Error('准备文件请在桌面版使用');
      if (s.preparationFileBusy) return true;
      s.preparationFileBusy = true;
      ctx.render();
      try {
        const incoming = await api.importPreparation();
        if (incoming) {
          s.roomPreparationFile = preparationShare(incoming);
          ctx.closeOverlay();
          overlay.innerHTML = roomPreparationFileDialog(s.roomPreparationFile, ctx.champ, {streamer: !!ctx.history.state.streamer});
          ctx.toast('准备文件已打开；先核对再采用');
        }
      } catch (error) {
        ctx.toast(roomErrorMessage(error), true);
      } finally {
        s.preparationFileBusy = false;
        ctx.render();
      }
      return true;
    }
    if (action === 'room-file-preview') {
      if (!s.roomPreparationFile) throw Error('尚未打开准备文件');
      ctx.closeOverlay();
      overlay.innerHTML = roomPreparationFileDialog(s.roomPreparationFile, ctx.champ, {streamer: !!ctx.history.state.streamer});
      return true;
    }
    if (action === 'room-file-build') {
      const config = s.roomPreparationFile?.configurations.find(c => c.champion === el.dataset.id && c.role === el.dataset.role);
      if (!config) throw Error('文件中没有这位成员配置，请重新打开文件');
      ctx.closeOverlay();
      s.roomConfigurationView = {
        config: structuredClone(config),
        from: '准备文件 · ' + s.roomPreparationFile.from,
        strategy: s.roomPreparationFile.strategy ? structuredClone(s.roomPreparationFile.strategy) : null,
        localStrategy: resolveCaptureRoomStrategy(s.slots, s.data, s.activeCreativePlan, config.mode, s.saved.draft?.catalogChoice),
      };
      overlay.innerHTML = roomConfigurationDialog(
        s.roomConfigurationView.config,
        s.data,
        s.roomConfigurationView.from,
        s.roomConfigurationView.strategy,
        {localStrategy: s.roomConfigurationView.localStrategy, fromFile: true, streamer: !!ctx.history.state.streamer},
      );
      return true;
    }
    if (action === 'room-prepare') {
      if (!ctx.memberHeroAction(el.dataset.id, el.dataset.role).prepare) {
        throw Error('当前选人已变化，请先查看配置；队友已选英雄不会替你预选。');
      }
      const member = s.room?.members.find(m => m.nick === el.dataset.member);
      const config = member?.share?.configurations?.find(c => c.champion === el.dataset.id && c.role === el.dataset.role);
      if (!member?.share?.lineup.some(c => c.champion === el.dataset.id && c.role === el.dataset.role)) {
        throw Error('队友阵容已变化，请重新选择');
      }
      if (config) {
        s.clickedRoomPlan = {member: member.nick, id: config.champion, role: config.role};
        const plan = ctx.selectedClientPreparation('incoming-room');
        if (!plan) throw Error('配置已变化');
        const result = await ctx.useClientPreparation({dataset: {preparationView: 'incoming-room'}}, true);
        if (result.complete) ctx.toast('已预选并应用队友符文、D/F 和装备集；锁定请在客户端确认。');
      } else {
        if (member.share.mode !== 'rift') throw Error('收到的模式未确认或不支持，先查看队友分享');
        const combo = member.share.strategy && creativeMemberCombo(member.share.strategy, el.dataset.id, el.dataset.role);
        s.companionPreview = {id: el.dataset.id, role: el.dataset.role, mode: 'rift', ...creativeComboContext(combo)};
        s.companionTab = 'plan';
        ctx.render();
        const result = await ctx.useClientPreparation({dataset: {preparationView: 'companion'}}, true);
        if (result.complete) ctx.toast('只收到阵容，已按本机默认参考预选并配置；未收到队友的具体配置。');
      }
      return true;
    }
    if (action === 'room-adopt-lineup') {
      const originRoom = s.room?.room || '';
      const originGen = s.room?.sessionGen;
      const member = s.room?.members.find(m => m.nick === el.dataset.member);
      const identity = member?.share && resolveRoomLineupIdentity(member.share, member.nick);
      if (!identity || identity !== el.dataset.share) throw Error('队友阵容已变化，请重新核对再采用');
      if (s.client.connected && s.client.phase === 'ChampSelect') {
        await ctx.sync(false, {fresh: true});
        if (!s.client.connected || s.client.phase !== 'ChampSelect' || !s.client.session) {
          throw Error('无法确认本局选人，已保留当前阵容');
        }
      }
      if ((s.room?.room || '') !== originRoom || s.room?.sessionGen !== originGen) throw Error('房间已切换，请重新查看阵容');
      const current = s.room?.members.find(m => m.nick === el.dataset.member);
      if (!current?.share || resolveRoomLineupIdentity(current.share, current.nick) !== identity) {
        throw Error('队友刚更新了阵容，请重新查看再采用');
      }
      ctx.preservePlayerPosition();
      const availability = resolveLocalPickEligibility(s.client, s.slots, s.data.champions, {
        scope: 'party',
        soloRole: s.soloRole,
        playerPosition: s.saved.draft?.playerPosition,
      });
      const adopted = resolveAdoptRoomLineup(
        {...current.share, kind: 'state', v: 1, from: current.nick},
        s.data,
        s.slots,
        s.client,
        {eligibleByRole: availability.eligibleByRole, confirmedPick: availability.confirmedPick},
        {...ctx.clientSyncOptions(), ownRole: ctx.taskOwnRole()},
      );
      s.slots = adopted.slots;
      s.unassigned = adopted.unassigned;
      s.activeCreativePlan = adopted.creativePlan;
      if (s.saved.draft) delete s.saved.draft.catalogChoice;
      s.lastTaskSelection = null;
      s.draftComparing = false;
      s.scope = 'party';
      for (const selection of adopted.configurations) ctx.preparations.remember(selection);
      const conflicts = adopted.conflicts.filter(c => c.role).map(c => ctx.roleName(c.role) + '的' + (ctx.champ(c.champion)?.name || c.champion));
      s.creativePlanNotice = [
        conflicts.length ? '未采用' + conflicts.join('、') + '，已保留本局已选或手动安排。' : '',
        adopted.conflicts.some(c => c.kind === 'plan') ? '成员不一致，未采用发送方组合职责。' : '',
        adopted.configurationErrors.length ? '有' + adopted.configurationErrors.length + '套发送方配置与当前资料不符，保留本机参考。' : '',
      ]
        .filter(Boolean)
        .join(' ');
      ctx.cancelRecommendation();
      s.results = [];
      s.offset = 0;
      s.companionPreview = null;
      s.companionTab = 'recommend';
      ctx.closeOverlay();
      await ctx.persist({throwOnError: true, publishRoom: false});
      if (s.room?.room === originRoom && s.room?.sessionGen === originGen) s.lastAdoptedRoomShare = identity;
      ctx.companionScroll.delete('recommend');
      ctx.render();
      await ctx.publishRoomShare({force: true, targetRoom: originRoom, targetGen: originGen});
      ctx.toast(
        '已采用' +
          adopted.loadedMembers +
          '位阵容成员' +
          (adopted.configurations.length ? '及' + adopted.configurations.length + '套发送方配置' : '；未收到可用配置，使用本机参考') +
          '；点击自己的英雄预选并配置。' +
          (adopted.modeAssumed ? '本次按当前峡谷选人采用。' : ''),
        !!s.creativePlanNotice,
      );
      return true;
    }
    if (action === 'room-build') {
      const member = s.room?.members.find(m => m.nick === el.dataset.member);
      const config = member?.share?.configurations?.find(cfg => cfg.champion === el.dataset.id && cfg.role === el.dataset.role);
      ctx.closeOverlay();
      if (config) {
        s.roomConfigurationView = {
          config: structuredClone(config),
          from: member.nick,
          strategy: member.share.strategy ? structuredClone(member.share.strategy) : null,
          localStrategy: resolveCaptureRoomStrategy(s.slots, s.data, s.activeCreativePlan, config.mode, s.saved.draft?.catalogChoice),
        };
        overlay.innerHTML = roomConfigurationDialog(s.roomConfigurationView.config, s.data, member.nick, s.roomConfigurationView.strategy, {
          localStrategy: s.roomConfigurationView.localStrategy,
          ...roomViewContext(),
        });
      } else {
        overlay.innerHTML = roomMissingConfigurationDialog({
          id: el.dataset.id,
          role: el.dataset.role,
          mode: el.dataset.mode || null,
          nick: member?.nick || el.dataset.member || '队友',
          champ: ctx.champ,
          ...roomViewContext(),
        });
      }
      return true;
    }
    if (action === 'room-local-reference') {
      const {id, role, mode} = el.dataset;
      if (!['rift', 'hex'].includes(mode)) throw Error('请先选择本机参考模式');
      ctx.closeOverlay();
      ctx.showBuild(id, role, mode, {readOnly: !ctx.taskOwnRole() || ctx.taskOwnRole() !== role}, {browseOnly: true});
      ctx.toast('本机配置参考；不代表队友所选');
      return true;
    }
    if (action === 'room-copy-configuration') {
      if (!s.roomConfigurationView) throw Error('共享配置已变化，请重新打开');
      await api.copy(
        roomConfigurationText(s.roomConfigurationView.config, s.data, s.roomConfigurationView.from, s.roomConfigurationView.strategy),
      );
      ctx.toast('发送方配置已复制');
      return true;
    }
    if (action === 'room-configuration-jump') {
      const section = overlay.querySelector(`[data-room-section="${el.dataset.section}"]`);
      if (section) {
        section.style.scrollMarginTop = (overlay.querySelector('.modal-header')?.getBoundingClientRect().height || 84) + 16 + 'px';
        section.scrollIntoView({block: 'start'});
      }
      return true;
    }
    if (action === 'room-adopt-configuration') {
      if (!s.roomConfigurationView) throw Error('共享配置已变化，请重新打开');
      const localStrategy = resolveCaptureRoomStrategy(
        s.slots,
        s.data,
        s.activeCreativePlan,
        s.roomConfigurationView.config.mode,
        s.saved.draft?.catalogChoice,
      );
      if ((localStrategy?.id || '') !== (s.roomConfigurationView.localStrategy?.id || '')) {
        throw Error('本机组合已变化，请重新打开共享配置再采用');
      }
      const selection = resolveRoomPreparation(s.roomConfigurationView.config, s.data, s.roomConfigurationView.strategy, {localStrategy});
      ctx.showBuild(selection.id, selection.role, selection.mode, {
        ...selection,
        readOnly: !ctx.taskOwnRole() || ctx.taskOwnRole() !== selection.role,
      });
      s.roomConfigurationView = null;
      ctx.toast('已载入本机配置参考');
      return true;
    }

    return false;
  }

  return {handleAction};
}
