import {createFeedbackUI} from './feedback-view.mjs';
import {hexAugmentDetail} from './core/hex-augment-detail.mjs';
import {renderHexRankingsTabs,renderHexChampionsRanking,renderHexAugmentsRanking} from './hex-rankings-view.mjs';
import {renderHexRadar} from './hex-radar-view.mjs';
import {buildDataChannelsSummary} from './core/data-channels-status.mjs';
import {hexAugmentAcquisition,hexHandbookAugments,hexManualAugments,hexCurrentAugmentIds,hexFavoriteIsCurrent} from './core/hex-acquisition.mjs';
import {isCurrentHexData,isReadableHexData,HEX_DATA_PENDING} from './core/hex-data-current.mjs';
import {hexHeroPool} from './core/hex-pool.mjs';
import {hexPoolView,hexPoolBadge} from './hex-pool-view.mjs';
import {hexDraftView} from './hex-draft-view.mjs';
import {proposalKey} from './core/room.mjs';
import {roomBallotView} from './room-ballot-view.mjs';
import {recommendationMembers} from './core/recommendation-diversity.mjs';
import {roomFamiliarityContext} from './core/room-familiarity.mjs';
import {createRecommendationFamiliarityState} from './core/recommendation-familiarity-state.mjs';
import {roomBallotBoard} from './core/room-ballot.mjs';
import {roleClaimChoice,activeRoleClaim,roleRepresentatives} from './core/role-claim.mjs';
import {clientConnectionNotice} from './client-connection-view.mjs';
import {sidebarClock,sidebarCollapsed,sidebarRoomCount,SIDEBAR_AUTO_COLLAPSE_WIDTH} from './core/sidebar-layout.mjs';
import {preparationEquipment} from './core/complete-gear.mjs';
import {invalidatePreparationStatuses,confirmPreparationResource,samePreparationPayload,invalidateItemSetStatuses,itemSetSuccessStatus} from './preparation-receipts.mjs';
import {preparationProgressView} from './preparation-progress-view.mjs';
import {createDisclosureState} from './disclosure-state.mjs';
import {pregameControls} from './pregame-controls-view.mjs';
import {rankedDraftPolicy,selectionReferenceScope} from './core/ranked-draft.mjs';
import {resolvedRankedDraft,enemyRolesSignature} from './core/enemy-roles.mjs';
import {createPreparationContext} from './core/preparation-context.mjs';
import {createRendererDataState,awaitDataOperation,hasDataRevision} from './renderer-data-state.mjs';
import {createRecommendationRunner} from './recommendation-runner.mjs';
import {RECOMMENDATION_FACTORY_FIELDS,recommendationConditionsKey} from './core/recommendation-input.mjs';
let enemyRolePending=false;
import {rankedRefreshTargets} from './core/ranked-refresh.mjs';
import {rankedConfigurationAdvice,adoptRankedConfigurationAdvice} from './core/ranked-configuration.mjs';
import {prepareHeroWithSource} from './core/hero-source-preparation.mjs';
import {championStatisticsView} from './champion-statistics-view.mjs';
import {heroSelectionHint} from './hero-selection-affordance.mjs';
import {createGameTooltips} from './game-tooltip-view.mjs';
import {rankedEnemyRoster,rankedCurveReady,rankedCurveView,rankedCurveReplacesProposals,rankedCurveLink,acknowledgeRankedCurve} from './ranked-draft-view.mjs';
import {preselectionPicker} from './preselection-picker-view.mjs';
import {recommendationDraft,comparisonDraft,editableLocalDraft,localPickLocked,confirmedClientDraft,clientRecommendationDraft,companionRosterDraft} from './core/draft-intents.mjs';
import {adoptedTaskView} from './draft-task-view.mjs';
import {stateRecoveryView} from './state-recovery-view.mjs';
import {clientRenderIdentity,normalizePartyIds} from './core/client-party.mjs';
import {canonicalJSON} from './core/content-fingerprint.mjs';
import {validPartyCount,markedPartyCount,initialPartyCount,selectionPartyCount,reconcilePartyRange,movePartyMark,savedPartyCount,partyRangeMode,partyRangeCount} from './core/party-range.mjs';
import {pregamePhase,partyWithPregameIntents,restoredRoleClaim,pregameHeroRoleChange,pregameLobbyContext} from './core/pregame-intent.mjs';
import {companionHeroAction} from './core/companion-action.mjs';
import {adoptRoomLineup,roomLineupIdentity} from './core/room-lineup.mjs';
import {rankedClientRoles} from './core/builds.mjs';
import {playerFlowSettings} from './player-flow-settings.mjs';
import {rollbackUnacceptedState} from './core/save-state.mjs';
import {rebaseWindowState,equalWindowState} from './core/window-state.mjs';
import {localPickEligibility} from './core/pick-eligibility.mjs';
import {pickEligibilityView} from './pick-eligibility-view.mjs';
import {summonerSelector} from './summoner-selection-view.mjs';
import {heroCoach} from './core/hero-coach.mjs';
import {createItemSet} from './core/item-sets.mjs';
import {itemSetControls} from './item-sets-view.mjs';
import {buildSourceControls,cachedBuildAlternatives,setBuildSourceLocked} from './build-source-view.mjs';
import {buildSourceKey,buildSourcePendingKey,normalizeBuildSource,sameBuildSource,buildSourceLabel,requireBuildSource} from './core/build-source.mjs';
import {normalizeMirrorBase} from './core/app-update.mjs';
import {heroCoachView} from './hero-coach-view.mjs';
import {duoPlayView} from './duo-play-view.mjs';
import {matchupView} from './matchup-view.mjs';
import {matchupTargetKey,publicMatchupOpponent} from './core/matchup-plans.mjs';
import {matchupTargetView} from './matchup-plan-view.mjs';
import {reviewBaseline,reviewSourceAnchors} from './core/catalog-review.mjs';
import {buildFavoriteId,selectedBuildFields,findSavedBuild} from './core/build-favorites.mjs';
import {teamFavoriteId,findSavedTeam,captureTeamConfigurations,restoreTeamFavorite} from './core/team-favorites.mjs';
import {pairRefreshTargets,pairRefreshView} from './pair-refresh-view.mjs';
import {strategySummary,summarizeEnemyTraits} from './core/strategy.mjs';
import {runeWriteContext} from './core/rune-context.mjs';
import {resultAsText} from './result-text.mjs';
import {captureCreativePlan,selectPartyRoute,creativePlanMatches,creativePlanCompatible,validateCreativePlan,creativeMemberCombo,creativeComboContext,roomCompatiblePlan} from './core/creative-plan.mjs';
import {catalogPanel,catalogPreviewDialog,catalogEditorDialog,editorLoadouts,playControls} from './catalog-view.mjs';
import {appUpdatePanel,patchAppUpdateProgress} from './app-update-view.mjs';
import {resultPlayCard} from './play-card-view.mjs';
import {applyPresentation,updatePresentationDialog,updateThemeDialog} from './presentation-view.mjs';
import {changePresentation} from './core/presentation.mjs';
import {configurationChoices,heroClickSelection} from './core/configuration-choices.mjs';
import {companionView,companionPlanView,readOnlyConfigurationMarkup,readOnlyConfigurationAction} from './companion-view.mjs';
import {createVueRouteHost} from './vue/route-host.mjs';
import {windowInfoDialog,windowInfoText} from './window-info-view.mjs';
import {roomPanel,roomConfigurationDialog,roomConfigurationText,roomMissingConfigurationDialog,roomPreparationFileDialog} from './room-view.mjs';
import {preparationShare} from './core/preparation-file.mjs';
import {clientPreparationPlan,clientPreparationControls,clientPreparationKey,preparationGameId} from './client-preparation-view.mjs';
import {shareFromSlots,decodeRoomInvitation,sanitizeNick,validPin,validRoomCode} from './core/room.mjs';
import {captureRoomStrategy,captureRoomConfigurations,roomPreparation,roomPlayerRole,roomClientPlan} from './core/room-configuration.mjs';
import {normalizeRelayUrl,initialRelayUrl} from './core/room-relay.mjs';
import {AUTO_QUIET_MS} from './core/room-auto.mjs';
import {changeCompanionPlan,companionPickIntent,localConfigurationPreview,configurationReadOnly,assertConfigurationEditable} from './core/companion-plan.mjs';
import {opponentBuildKey} from './core/opponent-build-source.mjs';
import {matchupPreparation,selectMatchupPreparation} from './core/matchup-preparation.mjs';
import {matchupPreparationView} from './matchup-preparation-view.mjs';
import {comboMembers} from './core/combo-members.mjs';
import {catalogChoiceFor,catalogChoiceCompatible,catalogChoiceMatches,catalogContextRevision} from './core/catalog-choice.mjs';
import {personalCombo,loadPersonalCombo} from './core/personal-combo.mjs';
import {ROLES,STYLES,DUOS,TRIOS,CROSS_SYNERGIES,COMBINATION_SOURCE,profile,matchesSearch,RULES_PATCH,RULES_VERSION} from './core/rules.mjs';
import {createSlots,recommend,analyzeTeam,mergeClientSession,validateSlots,clearClientPicks,currentCombo,comboContextKnown,automaticCreativePlan} from './core/recommend.mjs';
import {DRAFT_SCOPES,CLIENT_POSITION_ROLES,draftTargets,scopeSlots,effectiveDraftScope,moveChampion,moveDisplayedChampion,selectManualChampion,assignClientChampion,clientDraftStatus,clearDraftPicks,manualPlayerSlot,restorePlayerPosition,clearManualPlayerPosition,publicClientGameId,reconcileClientDraft,pickerMatches,publicDraftPicks,unassignedPublicPicks} from './core/draft.mjs';
import {combinationDialog,combinationRows} from './draft-library-view.mjs';
import {findRoleSubstitutes} from './core/bp-substitutes.mjs';
import {renderRoleSubstitutesView} from './cooperation-view.mjs';
import {getBuild,buildAsText,SHARDS,isFreshBuildReference,buildRoleEvidence,validReferenceForUse} from './core/builds.mjs';
import {attributeReference} from './core/skill-summary.mjs';
import {preparationSummary,runeApplicationKey} from './preparation-view.mjs';
import {loadoutSelector,runeSelector,skillSelector,comboSourceLinks,laterItemSelector,bottomQuestPlanControl,gearSelector,sourceOpponentNotice} from './build-options-view.mjs';
import {augmentCategories,AUGMENT_CATEGORIES} from './core/hex-compare.mjs';
import {renderHexComparison,renderHexSourceReference,renderHexAdvice} from './hex-view.mjs';
import {createHexRoundStore,hexRoundForHero} from './core/hex-round.mjs';
import {hexAugmentReference} from './core/hex-augment-reference.mjs';
import {resolveHexAugmentInput} from './core/hex-recommendations.mjs';
import {preserveOverlay,foldConfigurationSections} from './overlay.mjs';
import {createClientSync} from './core/async-tasks.mjs';
import {currentPlayerSelection,phaseLabel} from './core/guide.mjs';
import {createPreparationStore,createRuneApplicationState,recommendationKey,configurationPatch,configurationKey as buildChoiceKey,CONFIGURATION_FIELDS,preparationIdentity,recallPreparation,validatePreparation} from './core/preparation.mjs';
import {renderResultCard,coreRouteChoices,recommendationLoading} from './draft-result-view.mjs';
import {escape as e,icon,portrait,rosterPortrait,asset,button,dateLabel,gameDescription,roleIcon} from './ui.mjs';
import {rankingsView} from './rankings-view.mjs';
import {nationalRankingsView,nationalBuildView} from './national-reference-view.mjs';
import {createNationalReferenceController} from './national-reference-controller.mjs';
import {NATIONAL_TIERS,nationalRequest} from './core/national-reference.mjs';
import {rankingKey,rankingReference,validRankingReference} from './core/rankings.mjs';
import {patchNotesView} from './patch-notes-view.mjs';
import {championReferenceView,referenceHeroTiles} from './champion-reference-view.mjs';
import {runeReferenceView,referenceRune} from './rune-reference-view.mjs';
import {itemReferenceView,referenceItemTiles} from './item-reference-view.mjs';
import {createHistoryController} from './match-history-controller.mjs';
import {matchHistoryView as baseHistoryView,matchHistorySearchView} from './match-history-view.mjs';
import {patchChampionUsage} from './champion-usage-view.mjs';
import {holdRenderDuringPointer} from './pointer-render.mjs';
import {advancedHistoryFilters} from './match-history-filters-view.mjs';
import {createOngoingGameController} from './ongoing-game-controller.mjs';
import {ongoingGameView} from './ongoing-game-view.mjs';
import {captureScroll,restoreScroll} from './scroll-state.mjs';
import {ongoingGameAnalysisView} from './ongoing-game-analysis-view.mjs';
import {analyzeAkariHistory,analyzeAkariTeam,compactAkariTimeline,inferHistoricalGroups} from './core/akari/bridge.mjs';
import {matchHistoryToolsView,privateHistoryState,privateHistoryFilterTab} from './match-history-tools-view.mjs';
import {parseHistoryFilterTree} from './core/match-history/filters.mjs';
import {historyNavigationView} from './match-history-navigation-view.mjs';
import {bindHistoryTooltips} from './match-history-hover.mjs';
import {historyCardsView,historySummaryView} from './match-history-view.mjs';
import {nextTick} from './generated/vue.runtime.mjs';
import {installLazyDetails} from './lazy-details.mjs';
import {ongoingTooltipView} from './ongoing-game-hover.mjs';
import {updateHistoryFilterTree,saveHistoryFilterPreset,loadHistoryFilterPreset,removeHistoryFilterPreset,historyRelativeTimeRange} from './match-history-filter-tree.mjs';
function matchHistoryView(state,data){
  const shown={...privateHistoryState(state),championUsage,familiarityMass:saved?.preferences?.familiarityMass,compact:window.innerWidth<=1050},tab=shown.tabs.find(t=>t.id===state.current);for(const entry of shown.tabs)if(entry.page)entry.page={...entry.page,fullAnalysis:entry.analysis};const html=baseHistoryView(shown,data,{vueCards:true});if(!tab?.page)return html;
 const filtered=Object.entries(tab.filter).some(([key,value])=>key!=='excludePve'&&key!=='advanced'&&!!value)||!!tab.filter.advanced?.rules.length;
 const tools=matchHistoryToolsView(tab,{streamer:state.streamer,note:ongoing.state.notes[tab.page.player.puuid]||'',data,masteryQuery:tab.masteryQuery||''}),analysis=ongoingGameAnalysisView(tab.analysis,data,{streamer:state.streamer}),filterTab=state.streamer?privateHistoryFilterTab(tab):tab;
 const filters=state.streamer?`<fieldset disabled style="border:0;padding:0;min-width:0"><small>隐私展示期间暂停编辑含身份的筛选条件</small>${advancedHistoryFilters(filterTab,data)}</fieldset>`:advancedHistoryFilters(filterTab,data);
   const result=html.replace('<div data-history-slot="sidebar-controls"></div>',()=>historyNavigationView(tab,state)).replace('<div data-history-slot="advanced-filters"></div>',()=>filters).replace('<div data-history-slot="sidebar-extra"></div>',()=>tools+'<details class="history-full-analysis" data-disclosure-key="history-full-analysis"><summary>完整战绩分析</summary><div data-history-analysis-body>'+analysis+'</div></details>').replace('<summary>页内筛选</summary>',()=>`<summary>页内筛选${filtered?' · 已设置条件':''}</summary>`);
  return window.innerWidth<=1050?result.replace('<aside class="history-summary">',()=>'<details class="history-compact-summary" data-disclosure-key="history-compact-summary"><summary>近期表现、常用英雄与共同对局</summary><aside class="history-summary">').replace('</aside>',()=>'</aside></details>'):result;
}
window.matchMedia('(max-width: 1050px)').addEventListener('change',()=>{if(route==='history'&&data)render();});
window.matchMedia(`(max-width: ${SIDEBAR_AUTO_COLLAPSE_WIDTH-1}px)`).addEventListener('change',()=>{
 if(data&&saved&&!windowLayout.docked&&typeof saved.preferences.sidebarCollapsed!=='boolean')refreshMainSidebar();
});

let championUsage=null;
let draftAdvanced=false,lastClientRead=null,lastRenderedClient='';
let rankedRolesCache=null;const currentRankedRoles=()=>{const source=JSON.stringify(normalizeBuildSource(data.buildSource));if(rankedRolesCache?.builds!==data.builds||rankedRolesCache?.patch!==data.patch||rankedRolesCache?.source!==source)rankedRolesCache={builds:data.builds,patch:data.patch,source,value:rankedClientRoles(data)};return rankedRolesCache.value;};
const includePublicPreselection=()=>!rankedDraftPolicy(client).ranked&&saved.preferences.includePreselected===true;
const currentParty=()=>rankedDraftPolicy(client).ranked?client.party:partyWithPregameIntents(client.party,room,saved.draft?.preselection);
const clientSyncOptions=()=>({autoArrange:saved.preferences.autoArrange!==false,autoParty:saved.preferences.autoParty!==false,party:currentParty(),partyCount:partyRangeCount(saved.draft),partyRangeMode:partyRangeMode(saved.draft?.partyRangeMode),roleOrder:currentRankedRoles(),ownRole:taskOwnRole(),creativePlan:activeCreativePlan});
function refreshPartyRange(){
 if(!client.connected||!client.session&&!pregamePhase(client.phase))return false;
 const count=validPartyCount(partyRangeCount(saved.draft))?partyRangeCount(saved.draft):initialPartyCount(client.party);
 const next=reconcilePartyRange(slots,client.session,data.champions,{count,party:currentParty(),ownRole:taskOwnRole(),roleOrder:currentRankedRoles(),initial:pregamePhase(client.phase),mode:partyRangeMode(saved.draft?.partyRangeMode)});
 if(JSON.stringify(next)===JSON.stringify(slots))return false;
 saved.draft={...saved.draft,partyRangeMode:partyRangeMode(saved.draft?.partyRangeMode),partyAutoCount:count};slots=next;markResultStale();cancelRecommendation();results=[];offset=0;persist({derived:true});queueCompanionRecommendation();return true;
}
const selectedInClient=s=>!!s&&Number.isInteger(s.clientCellId)&&client.session?.myTeam?.some(p=>p.cellId===s.clientCellId&&Number(p.championId)>0);
function guardClientSlot(s){if(selectedInClient(s))throw Error('这位英雄已在客户端选定，可以换位；更换或取消请在客户端操作。');}
function refreshClientClock(){
 const remaining=clientDraftStatus(client,slots,data.champions).remaining;
 for(const el of document.querySelectorAll('[data-client-countdown]'))el.textContent=remaining===null?'':` · 约剩 ${remaining} 秒`;
 for(const el of document.querySelectorAll('[data-client-countdown-short]'))el.textContent=sidebarClock(remaining)||el.dataset.clientCountdownShort;
 for(const el of document.querySelectorAll('[data-sidebar-game-time]'))el.textContent=mainSidebarGameTime()||el.dataset.sidebarGameTime;
}

const previewHexRounds=createHexRoundStore();
const previewAPI={
 hexRound:async value=>{if(value?.operation==='select')previewHexRounds.select(value.hero,data);else if(value&&value.operation!=='snapshot')previewHexRounds.change(value,data);return previewHexRounds.snapshot();},
 bootstrap:async()=>{const r=await fetch('/api/bootstrap');if(!r.ok)throw Error('无法读取本地资料');const b=await r.json();try{const s=JSON.parse(localStorage.getItem('rift-buddy-preview'));if(s?.schema===1)b.state=s;}catch{}return b;},
 windowInfo:async()=>{throw Error('桌面版支持读取屏幕和窗口资料');},
 presentation:async change=>{saved.preferences.presentation=changePresentation(saved.preferences.presentation,change);await previewAPI.saveState(saved);return saved.preferences.presentation;},
 saveState:async s=>localStorage.setItem('rift-buddy-preview',JSON.stringify(s)),
 client:async()=>({connected:false,phase:'Offline',message:'浏览器预览中；桌面版支持连接客户端'}),
 updateData:async()=>{throw Error('请在桌面版中更新资料');},
 checkAppUpdate:async()=>{throw Error('请在桌面版中检查软件更新');},
 downloadAppUpdate:async()=>{throw Error('请在桌面版中下载软件更新');},
 pauseAppUpdate:async()=>false,
 cancelAppUpdate:async()=>true,
 installAppUpdate:async()=>{throw Error('请在桌面版中安装软件更新');},
 deleteAppUpdate:async()=>true,
 refreshBuild:async()=>{throw Error('请在桌面版中刷新版本配置');},
 refreshOpponentBuild:async()=>{throw Error('请在桌面版选人时刷新对手参考');},
 refreshPairs:async()=>{throw Error('请在桌面版中刷新同队数据');},
 refreshRankings:async()=>{throw Error('请在桌面版中刷新排行榜；浏览器可查看随程序提供的离线榜单');},
 authorizeClient:async()=>{throw Error('请在桌面版中连接客户端');},
 applyRunes:async()=>{throw Error('请在桌面版中连接客户端后应用符文');},
 importItemSet:async()=>{throw Error('桌面版连接客户端后可导入商店装备集；也可先导出 JSON');},
 exportItemSet:async itemSet=>{const blob=new Blob([JSON.stringify(itemSet,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=itemSet.uid+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return {exported:true,title:itemSet.title};},
 copy:async text=>navigator.clipboard.writeText(text),
 openLink:async url=>window.open(url,'_blank','noopener,noreferrer'),
 chooseDirectory:async()=>{throw Error('请在桌面版中选择目录');},
 togglePin:async()=>{throw Error('请在桌面版中使用置顶');},
 openGuide:async selection=>{const query=new URLSearchParams({hero:selection?.id||'Ashe',role:selection?.role||'bottom',mode:selection?.mode||'rift'});window.open('/src/guide.html?'+query,'rift-buddy-guide');return true;},
 updateGuide:async()=>({updated:false}),
 exportState:async()=>{const blob=new Blob([JSON.stringify(saved,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='开黑搭子-备份.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);return true;},
 importState:async()=>{throw Error('请在桌面版中导入备份');},
};
const api=window.buddy||previewAPI;
let buildSourceEpoch=0,pendingBuildSourceEpoch=null,buildSourceDraft=null,buildSourceLocked=false,lockedBuildSource=null;
api.onBuildSourceLock?.(value=>{buildSourceLocked=value?.locked===true;lockedBuildSource=buildSourceLocked?requireBuildSource(value.source):null;setBuildSourceLocked(buildSourceLocked);dataState.selectSource();render();if(buildView)renderBuild();if(!buildSourceLocked)drainExternalState();});
async function changeWindowBuildSource(source){
 const epoch=++buildSourceEpoch;pendingBuildSourceEpoch=epoch;buildSourceDraft=source;
 try{if(api.noteBuildSource)await api.noteBuildSource({source,epoch});if(epoch!==buildSourceEpoch)return false;saved.preferences.buildSource=source;dataState.selectSource();invalidate();if(buildView)renderBuild();return true;}
 catch(error){if(epoch===buildSourceEpoch){toast(error.message,true);render();if(buildView)renderBuild();}return false;}
 finally{if(pendingBuildSourceEpoch===epoch){pendingBuildSourceEpoch=null;buildSourceDraft=null;drainExternalState();}}
}
const historyRequest=(operation,payload)=>api.matchHistory?api.matchHistory(operation,payload):Promise.reject(Error('请在桌面版连接客户端后查询战绩'));
function currentHistoryCards(){
 const shown=privateHistoryState(history.state),tab=shown.tabs.find(t=>t.id===shown.current);
 return historyCardsView({...shown,tabs:tab?.page?[{...tab,page:{...tab.page,fullAnalysis:tab.analysis}}]:shown.tabs},data);
}
function refreshHistoryAnalysis(){
 const tab=privateHistoryState(history.state).tabs.find(t=>t.id===history.state.current);if(!tab?.page)return;
 const focus=disclosureState.captureFocus(app);disclosureState.capture(renderedDisclosureScope,app);
 const summary=app.querySelector('.history-summary');if(summary){const holder=document.createElement('template');const visible=history.visible().map(game=>tab.page.games.find(row=>row.id===game.id)||game);holder.innerHTML=historySummaryView(data,visible,{...tab.page,fullAnalysis:tab.analysis});summary.replaceWith(holder.content);}
 const analysis=app.querySelector('.history-full-analysis');if(analysis){const body=analysis.querySelector('[data-history-analysis-body]');if(body)body.innerHTML=ongoingGameAnalysisView(tab.analysis,data,{streamer:history.state.streamer});}
 disclosureState.restore(renderedDisclosureScope,app);disclosureState.restoreFocus(focus,app);
}
// Card-local state (detail tabs, charts, event filters, table search) patches
// only the Vue card list; the full shell renders when Vue does not own the list.
function updateHistoryCards(){if(route!=='history'||!data||!vueRoutes.update('history',currentHistoryCards()))return false;historyTooltips.close();return true;}
let historySearchResults=null,historySearchLayer=null,historySearchPrivate=false,historySearchIntent=null;
function submitHistorySearch(){historySearchIntent={query:String(history.state.query).trim(),source:history.state.source,server:history.state.server};return history.search();}
function presentHistorySearchResults(explicit=false){
 if(route!=='history')return;
 const results=history.state.searchResults,privateMode=!!history.state.streamer,changed=results!==historySearchResults,privacyChanged=privateMode!==historySearchPrivate;
 historySearchResults=results;historySearchPrivate=privateMode;
 if(!results.length){historySearchLayer=null;return;}
 const layer=overlay.firstElementChild;
 if(changed||explicit){
  const query=String(document.getElementById('history-query')?.value??history.state.query).trim();
  if(layer&&layer!==historySearchLayer||!explicit&&(!historySearchIntent||query!==historySearchIntent.query||history.state.source!==historySearchIntent.source||history.state.server!==historySearchIntent.server)){historySearchLayer=null;return;}
 }
 else if(!privacyChanged||!historySearchLayer||layer!==historySearchLayer)return;
 const restore=layer&&layer===historySearchLayer?preserveOverlay(overlay):null;
 overlay.innerHTML=matchHistorySearchView(privateHistoryState(history.state));historySearchLayer=overlay.firstElementChild;restore?.();
}
const history=createHistoryController({request:historyRequest,analyze:analyzeAkariHistory,onChange:change=>{
 if(route!=='history')historySearchIntent=null;
 if(route==='history'&&data){
 // A profile shows only in its own tab; a background tab's late profile needs no render.
 if(change?.type==='profile'&&change.tabId!==history.state.current)return;
 if(change?.type==='detail'){if(change.tabId!==history.state.current)return;if(updateHistoryCards()){if(change.analysisChanged)refreshHistoryAnalysis();return;}}render();presentHistorySearchResults();if(history.state.error)toast(history.state.streamer?'查询失败，请检查连接':history.state.error,true);}}});
function acceptChampionUsage(value){
 if(!value||!Number.isSafeInteger(value.revision)||championUsage&&value.revision<=championUsage.revision)return;
 const accountChanged=!!championUsage&&value.session!==championUsage.session;
 const before=data?recommendationKey(recommendationInput()):null;
 championUsage=value;history.observeClient({...client,historySession:value.session||''});
 if(accountChanged||before&&before!==recommendationKey(recommendationInput())){markResultStale();cancelRecommendation({releaseFactory:accountChanged});results=[];offset=0;if(data){if(windowLayout.docked||route==='draft')render();queueCompanionRecommendation();}}
 if(route==='history'&&data){if(!patchChampionUsage(app,value,data,{mass:saved.preferences.familiarityMass}))render();history.autoLoadOwn(client,value).catch(error=>toast(error.message,true));}
}
const historyTooltips=bindHistoryTooltips({document,getData:()=>data,getGame:element=>{
 const tab=privateHistoryState(history.state).tabs.find(value=>value.id===history.state.current),id=Number(element.dataset.tipGame??element.closest('[data-history-match]')?.dataset.historyMatch);
 return tab?.details[id]?.game||tab?.page?.games.find(game=>game.id===id);
}});
// Loading ten players emits a change per page, rank and sample batch, and each
// one repaints the whole page. Paint at most every 150 ms; the last change still paints.
let ongoingPainted=0,ongoingPaint=null;
function paintOngoing(){ongoingPaint=null;if(route!=='ongoing'||!data)return;ongoingPainted=performance.now();render();}
const ongoing=createOngoingGameController({request:historyRequest,analyze:analyzeAkariHistory,teamAnalyze:analyzeAkariTeam,infer:inferHistoricalGroups,compact:compactAkariTimeline,onChange:()=>{if(route!=='ongoing'||!data||ongoingPaint)return;const wait=150-(performance.now()-ongoingPainted);if(wait<=0)paintOngoing();else ongoingPaint=setTimeout(paintOngoing,wait);}});
const ongoingTooltips=bindHistoryTooltips({document,attribute:'data-ongoing-tip',getData:()=>data,render:(element,value)=>value?ongoingTooltipView(ongoing.state,element,value):''});
function syncStreamerPreference(){
 const streamer=saved.preferences.ongoing?.streamer===true;
 if(history.state.streamer!==streamer){
  history.state.streamer=streamer;
  if(streamer){
   // Hide the previous room markup even if a drag or native menu delays repaint.
   for(const surface of app.querySelectorAll('.room-panel,.room-ballot-board,.ballot-adoption[title]'))surface.hidden=true;
   renderInteraction.invalidate();
   restoredDraftRenderInteraction.invalidate();
   if(overlay.querySelector('.room-configuration,[data-action="room-adopt-ballot"]'))closeOverlay();
  }
  const focused=document.activeElement;
  if(route==='history'&&focused?.id==='history-query')focused.value=streamer?'':history.state.query;
  historyTooltips.close();ongoingTooltips.close();presentHistorySearchResults();
 }
 if(ongoing.state.settings.streamer!==streamer)ongoing.configure({streamer}).catch(()=>{});
}
async function setStreamerPreference(streamer){
 saved.preferences.ongoing={...saved.preferences.ongoing,streamer};
 syncStreamerPreference();
 if(route==='ongoing'&&ongoing.state.settings.enabled)ongoing.start();
 const saving=persist();render();return saving;
}
let ongoingObservedPhase='Offline';
function acceptOngoingClient(value){
 ongoing.observeClient(value);
 const phase=value?.phase||'Offline',starting=['ChampSelect','GameStart','InProgress'].includes(phase)&&!['ChampSelect','GameStart','InProgress','Reconnect'].includes(ongoingObservedPhase);ongoingObservedPhase=phase;
 if(!windowLayout.docked&&ongoing.state.settings.autoRoute&&ongoing.state.settings.enabled&&starting&&!overlay.firstElementChild){route='ongoing';closeOverlay();render();ongoing.start();}
}
async function ongoingAction(action,el){
 const key=el.dataset.player,member=ongoing.state.roster?.players.find(p=>p.key===key),entry=ongoing.state.players[key];
 if(action==='ongoing-refresh')await ongoing.refresh({force:true});
 else if(action==='ongoing-player-refresh')await ongoing.reloadPlayer(key);
 else if(action==='ongoing-exit-draft')await ongoing.exitDraft();
 else if(action==='ongoing-clear'){ongoing.stop();ongoing.clear();ongoing.start();await ongoing.refresh();}
 else if(action==='ongoing-history'&&member?.puuid){
  history.state.streamer=ongoing.state.settings.streamer;ongoing.stop();route='history';render();
  const opening=history.open({puuid:member.puuid,server:ongoing.state.roster?.server||'',source:ongoing.state.settings.source}),tab=history.current(),ticket=tab?.ticket;
  await opening;
  if(route!=='history'||history.current()!==tab||!history.state.tabs.includes(tab)||tab.ticket!==ticket)return;
  if(el.dataset.champion||el.dataset.position)await history.collect({champion:Number(el.dataset.champion)||null,position:el.dataset.position||'',expectedCount:ongoing.state.settings.count,useFilters:true,scanFromStart:true});
 }
 else if(action==='ongoing-note'&&member?.puuid){overlay.innerHTML=`<div class="modal-backdrop" data-backdrop="true"><section class="modal"><header class="modal-header"><h2>本次运行备注</h2>${button('close','','close','quiet icon-only')}</header><div class="panel-body"><label>仅保存在本机当前运行内存<input id="ongoing-note-input" maxlength="200" value="${e(ongoing.state.settings.streamer?'':ongoing.state.notes[member.puuid]||'')}"></label>${button('ongoing-note-save','保存','','',`data-player="${e(key)}"`)}</div></section></div>`;}
 else if(action==='ongoing-note-save'){ongoing.note(key,document.getElementById('ongoing-note-input')?.value);closeOverlay();}
 else if(action==='ongoing-preview'&&entry?.page){
  const game=entry.page.games.find(g=>g.id===Number(el.dataset.id));if(!game)return;history.state.streamer=ongoing.state.settings.streamer;route='history';ongoing.stop();render();
  const opening=history.open({puuid:member.puuid,server:entry.page.server||'',source:entry.page.source,handle:entry.page.handle,start:entry.page.start,count:entry.page.count}),tab=history.current(),ticket=tab?.ticket;
  await opening;
  if(route!=='history'||history.current()!==tab||!history.state.tabs.includes(tab)||tab.ticket!==ticket||!tab.page)return;
  if(!tab.page.games.some(g=>g.id===game.id))tab.page.games.unshift(game);await history.detail(game.id,'summary');
  if(route==='history'&&history.current()===tab&&tab.ticket===ticket)document.querySelector(`[data-history-match="${game.id}"]`)?.scrollIntoView({block:'start'});
 }
}
function historyActionFocus(el){
 if(document.activeElement!==el)return async()=>{};
 const layer=overlay.firstElementChild;let diverted=false;
 const changed=()=>{diverted=true;};document.addEventListener('focusin',changed,true);
 return async(tab,ticket,selectors)=>{
  try{
   await nextTick();
   if(diverted||route!=='history'||history.current()!==tab||tab&&tab.ticket!==ticket||overlay.firstElementChild!==layer||document.activeElement!==document.body&&document.activeElement!==el)return;
   const target=selectors.flatMap(selector=>[...document.querySelectorAll(selector)]).find(node=>!node.disabled&&node.checkVisibility?.()!==false);
   target?.focus({preventScroll:true});
  }finally{document.removeEventListener('focusin',changed,true);}
 };
}
async function loadHistoryPage(tab,change,el,action){
 const restore=historyActionFocus(el),pending=history.load(tab,change),ticket=tab.ticket;
 try{await pending;}finally{await restore(tab,ticket,[`[data-action="${action}"]`,'.history-pagination button','#history-query']);}
}
async function historyAction(action,el,background=false){
 const tab=history.current(),id=Number(el.dataset.id);
  if(action==='champion-usage-refresh'){acceptChampionUsage(await api.refreshChampionUsage());return;}
  if(action==='champion-usage-import'){if(!api.importChampionUsage)throw Error('请在桌面版导入英雄统计');const value=await api.importChampionUsage();if(value){acceptChampionUsage(value);toast('已导入当前账号的英雄统计');}return;}
  if(action==='history-self'){const search=document.querySelector('.history-search-disclosure');if(search)search.open=false;await history.open({source:history.state.source,server:''});}
 else if(action==='history-search-results')presentHistorySearchResults(true);
 else if(action==='history-tab')history.select(id);
 else if(action==='history-close'){const restore=historyActionFocus(el);history.close(id);const remaining=history.current();await restore(remaining,remaining?.ticket,remaining?[`[data-action="history-tab"][data-id="${remaining.id}"]`]:['#history-query']);}
 else if(action==='history-refresh'&&tab)await history.load(tab,{...(tab.page?{}:{handle:undefined}),fresh:true});
 else if(action==='history-next'&&tab?.page)await loadHistoryPage(tab,{start:tab.page.start+tab.page.count},el,action);
 else if(action==='history-prev'&&tab?.page)await loadHistoryPage(tab,{start:Math.max(0,tab.page.start-tab.page.count)},el,action);
 else if(action==='history-first'&&tab)await loadHistoryPage(tab,{start:0},el,action);
 else if(action==='history-page-go'&&tab?.page){const value=Number(document.querySelector('[data-history-page="number"]')?.value);if(!Number.isInteger(value)||value<1||value>Math.ceil(10000/tab.page.count))throw Error('请输入范围内的页数');await loadHistoryPage(tab,{start:(value-1)*tab.page.count},el,action);}
   else if(action==='history-detail'){
    const section=el.dataset.section,ticket=tab?.ticket,tablist=el.closest?.('.history-detail-tabs');
    if(tablist&&document.activeElement!==el&&el.matches?.('.history-detail-tabs [role="tab"]')&&document.activeElement?.closest?.('.history-detail-tabs')===tablist)el.focus({preventScroll:true});
    const restore=historyActionFocus(el);
    try{await history.detail(id,section);}
    finally{await restore(tab,ticket,section==='toggle'?[`[data-history-match="${id}"] .history-expand`]:tab?.details[id]?.section===section?[`#history-tab-${id}-${section}`]:[]);}
   }
 else if(action==='history-collect')await history.collect();
 else if(action==='history-collect-active')await history.collect({useFilters:true,scanFromStart:true,expectedCount:500});
 else if(action==='history-search-cancel')history.cancelSearch();
 else if(action==='history-collect-filtered'){const value=name=>document.querySelector(`[data-history-tool="${name}"]`)?.value;await history.collect({champion:Number(value('collect-champion'))||null,position:String(value('collect-position')||'').toUpperCase(),expectedCount:Number(value('collect-count'))||50,useFilters:true,scanFromStart:true});}
 else if(action==='history-analysis-details')await history.loadAnalysisDetails();
 else if(action==='history-challenges')await history.challenges();
 else if(action==='history-copy-id'&&tab?.page)await api.copy(tab.page.player.name);
 else if(action==='history-note-save'&&tab?.page){const notes=ongoing.state.notes;notes[tab.page.player.puuid]=String(document.querySelector('[data-history-tool="note"]')?.value||'').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,200);for(const key of Object.keys(notes).slice(0,-300))delete notes[key];render();}
 else if(action==='history-simulate'&&tab?.page){const game=tab.page.games.find(g=>g.id===id);if(game){route='ongoing';closeOverlay();await ongoing.setDraft({...game,server:tab.page.server});render();}}
 else if(action==='history-stop')history.stop();
 else if(action==='history-replay')await history.replay(id,el.dataset.replay);
 else if(action==='history-champion')history.filter('champion',id);
 else if(action==='history-filter-clear'&&tab){tab.filter={};history.filter('excludePve',true);}
 else if(action==='history-rule-add'&&tab){const advanced=tab.filter.advanced||{mode:'all',rules:[]};if(advanced.rules.length<20)history.filter('advanced',{...advanced,rules:[...advanced.rules,{scope:'self',field:'kills',measure:'value',operator:'>=',value:'0'}]});}
 else if(action==='history-rule-remove'&&tab){const advanced=tab.filter.advanced;history.filter('advanced',{...advanced,rules:advanced.rules.filter((_,i)=>i!==Number(el.dataset.index))});}
 else if(action==='history-filter-tree'&&tab){const value=document.querySelector('[data-history-tool="filter-tree"]')?.value||'',tree=parseHistoryFilterTree(value);history.filter('advanced',{mode:'all',rules:[],...tab.filter.advanced,tree});}
 else if(['history-tree-add','history-tree-remove','history-tree-kind'].includes(action)&&tab){const advanced=tab.filter.advanced||{mode:'all',rules:[]},tree=updateHistoryFilterTree(advanced.tree,{action:action.slice('history-tree-'.length),path:el.dataset.path||'',kind:el.dataset.kind});history.filter('advanced',{...advanced,tree});}
 else if(action==='history-tree-preset'&&tab){const operation=el.dataset.presetAction,name=operation==='save'?document.querySelector('[data-history-tool="filter-preset-name"]')?.value:el.dataset.name;if(operation==='save')tab.filterPresets=saveHistoryFilterPreset(tab.filterPresets,name,tab.filter);else if(operation==='remove')tab.filterPresets=removeHistoryFilterPreset(tab.filterPresets,name);else if(operation==='load'){tab.filter=loadHistoryFilterPreset(tab.filterPresets,name);history.filter('excludePve',tab.filter.excludePve!==false);}render();}
 else if(action==='history-relative-time'&&tab){const range=historyRelativeTimeRange(el.dataset.value,Date.now());tab.filter={...tab.filter,...range};history.filter('excludePve',tab.filter.excludePve!==false);}
 else if(action==='history-player'){closeOverlay();await history.open({puuid:el.dataset.puuid,server:el.dataset.server||tab?.page?.server||'',source:history.state.source,background});}
}
let stateRecovery=null;
const initialSlots=()=>createSlots().map(slot=>({...slot,party:slot.role==='top'}));
let data,saved,savedBase,boot,slots=initialSlots(),results=[],resultsSignature='',route='draft',style='fun',offset=0,scope='solo',soloRole='',showAllCandidates=false;
let rankingSource=null,rankingRole='top',rankingQuery='',rankingSort='rank';
let rankingProvider='opgg',nationalTier='emerald_plus',nationalController=null,nationalDetail=null;
const nationalRankInput=()=>({kind:'rankings',tier:nationalTier});
const nationalState=()=>nationalController||=createNationalReferenceController({request:input=>{if(!api.nationalReference)throw Error('此预览不支持国服查询');return api.nationalReference(input);},getData:()=>data,getGeneration:()=>dataState.baseGeneration(),onChange:()=>{render();repaintNationalDetail();}});
const rankingContent=(compact=false)=>rankingProvider==='tencent101'?nationalRankingsView(data,{tier:nationalTier,role:rankingRole,query:rankingQuery,sort:rankingSort,state:nationalState().snapshot(nationalRankInput()),compact}):rankingsView(data,{...rankingOptions(),compact});
function repaintNationalDetail(){
 if(!nationalDetail||!overlay.querySelector('[data-national-detail]'))return;
 const current=nationalDetail.generation===dataState.baseGeneration(),input=nationalDetail.input;
 overlay.innerHTML=`<div class="modal-backdrop" data-backdrop="true"><section class="modal" role="dialog" aria-modal="true" aria-label="国服配置参考">${nationalBuildView(data,input,current?nationalState().snapshot(input):{error:'基础资料已变化，请关闭后重新打开国服参考。'})}</section></div>`;
}
let patchVersion='',patchQuery='';
let referenceHero='',referenceQuery='',referenceRole='all',referenceTab='skills',referenceSkill='Q',referenceVariant=0;
let referenceKind='champions',referenceItem='',referenceItemQuery='',referenceItemMode='rift',referenceItemScope='shop',referenceRuneId='',referenceShardRow='';
let renderedItemReference=null;
function renderReference(){
 const tabs=[['champions','英雄'],['items','装备'],['runes','符文']].map(([id,name])=>`<button type="button" class="segment ${referenceKind===id?'active':''}" data-action="reference-kind" data-kind="${id}" aria-pressed="${referenceKind===id}">${name}</button>`).join('');
 return `<nav class="segmented reference-kind" aria-label="图鉴分类">${tabs}</nav>`+(referenceKind==='items'?itemReferenceView(data,{id:referenceItem,query:referenceItemQuery,mode:referenceItemMode,scope:referenceItemScope}):referenceKind==='runes'?runeReferenceView(data,{id:referenceRuneId,shardRow:referenceShardRow}):championReferenceView(data,{id:referenceHero,query:referenceQuery,role:referenceRole,tab:referenceTab,skill:referenceSkill,variant:referenceVariant}));
}
const rankingPending=new Set(),rankingErrors=new Map();
const rankingOptions=()=>{const source=rankingSource||data.buildSource,key=rankingKey(data.patch,source);return {source,role:rankingRole,query:rankingQuery,sort:rankingSort,pending:rankingPending.has(key),error:rankingErrors.get(key)||'',heroAction:id=>companionHeroAction(client,champ(id),saved.preferences.clickPrepare!==false)};};
async function refreshRanking(){
 const source={...(rankingSource||data.buildSource)},patch=data.patch,baseGeneration=dataState.baseGeneration(),key=rankingKey(patch,source);if(rankingPending.has(key))return;
 rankingPending.add(key);rankingErrors.delete(key);render();
 try{const result=await dataOperation(api.refreshRankings(source));if(data.patch!==patch||dataState.baseGeneration()!==baseGeneration)return;
  if(result.reference){if(result.reference.key!==key||!validRankingReference(result.reference,data))throw Error('排行榜响应与当前筛选不匹配');if(!hasDataRevision(result))dataState.local({rankings:{...data.rankings,[key]:result.reference}});}
  if(result.refreshError)rankingErrors.set(key,result.refreshError);else toast('排行榜已更新');
 }catch(error){rankingErrors.set(key,String(error.message||'排行榜暂不可用').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,''));}
 finally{rankingPending.delete(key);render();}
}
const pairRefreshes=new Set(),pairRefreshErrors=new Map();
let pairRefreshOpen=false;
const currentPairTargets=()=>pairRefreshTargets(slots,scope,soloRole);
const pairRefreshKey=()=>JSON.stringify([data.patch,data.version,data.buildSource,currentPairTargets(),slots.map(s=>[s.role,s.champion,s.party,s.locked]),scope,soloRole]);
const pairRefreshStatus=()=>({pending:pairRefreshes.has(JSON.stringify([selectionRequestContext(),pairRefreshKey()])),error:pairRefreshErrors.get(pairRefreshKey())||'',open:pairRefreshOpen});
async function refreshPairData(){
 const key=pairRefreshKey(),context=selectionRequestContext(),requestKey=JSON.stringify([context,key]);if(pairRefreshes.has(requestKey))return;
 const members=currentPairTargets(),source={...data.buildSource};pairRefreshes.add(requestKey);pairRefreshErrors.delete(key);render();
 try{
  const next=await dataOperation(api.refreshPairs(members,source));
  if(key!==pairRefreshKey()||context!==selectionRequestContext())return;
  if(!hasDataRevision(next)){dataState.local({pairStatistics:next});invalidate();}await generate();if(key===pairRefreshKey()&&context===selectionRequestContext())toast('已刷新所选成员的同队数据，并重新搭配');
 }catch(error){if(key===pairRefreshKey()&&context===selectionRequestContext()){const message=String(error.message||'同队数据暂不可用').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,'');pairRefreshErrors.set(key,message);while(pairRefreshErrors.size>20)pairRefreshErrors.delete(pairRefreshErrors.keys().next().value);toast('刷新未完成，原同队参考保留：'+message,true);}}
 finally{pairRefreshes.delete(requestKey);render();}
}
let catalogPreview=null,catalogBusy=false,catalogRequest=0,catalogEditorKind="trio",resultDraftSignature="";
let comboView=null,dragPick=null,draggedAt=0,pendingDragRender=false,activeRecommendation=null,generating=false,recommendationRun=0,recommendationSearchActive=false,recommendationRunner=null,recommendationFactoryGeneration=0,communityAfter='';
let cancelRecommendationReveal=()=>{};
function cancelRecommendation({releaseFactory=false}={}){cancelRecommendationReveal();recommendationRun++;autoRecommendationKey='';recommendationSearchActive=false;communityAfter='';if(activeRecommendation){activeRecommendation.cancel();activeRecommendation=null;}if(releaseFactory)recommendationRunner?.dispose();else recommendationRunner?.invalidate();generating=false;}
// Background reads can overlap unrelated paints; only an explicit sync owns busy controls.
let client={connected:false,phase:'Offline',message:'正在检查客户端…'},syncing=false,manualSyncing=false,unassigned=[],enemy=[],clientBans=[];
let picker=null,buildView=null,detailResult=null,updating=false,pinned=false;
let libraryQuery='',libraryRole='all',hexQuery='',hexRarity='all',hexHero=null,hexSelected=[],hexSelectedOnly=false,hexForHero=false;
let hexTab='handbook',hexRankQuery='',hexRankSort='winRate',hexAugRarity='all',hexAugSort='winRate',hexAugQuery='',hexShowCombos=false;
let hexRadarQuery='',hexRadarSource='all',hexRadarStatOnly=false;
let hexPoolRound=0,hexPoolFilter='all',hexMechanism='unknown';
let hexOptions=[],hexOwned=[],hexCategory='all',hexRoundSnapshot={revision:-1,live:null,manual:null};
function currentHexRound(){return windowLayout.docked?hexRoundForHero(hexRoundSnapshot,companionPreview?.id)||hexRoundSnapshot.live||hexRoundSnapshot.manual:hexRoundForHero(hexRoundSnapshot,hexHero);}
function refreshHexNotes(){const record=currentHexRound();hexOptions=record?[...record.options]:[];hexOwned=record?[...record.owned]:[];}
function acceptHexRound(value){
 if(!value||!Number.isSafeInteger(value.revision)||value.revision<=hexRoundSnapshot.revision)return;
 const oldLive=hexRoundSnapshot.live,oldContext=currentHexRound()?.context;hexRoundSnapshot=value;
 if(value.live&&(!hexHero||hexHero===oldLive?.hero))hexHero=value.live.hero;
 if(oldContext!==currentHexRound()?.context){hexMechanism='unknown';hexPoolRound=0;}
 refreshHexNotes();
 if(dataReady&&(route==='hex'||windowLayout.docked))render();
 if(dataReady&&buildView?.hexWorkbench)renderBuild();
}
let hexHeroSelectionRevision=0;
function hexChoiceOwner(){
 const layer=overlay.firstElementChild,page=route,docked=windowLayout.docked,tab=companionTab,context=selectionRequestContext();
 return ()=>overlay.firstElementChild===layer&&route===page&&windowLayout.docked===docked&&(!docked||companionTab===tab)&&selectionRequestContext()===context;
}
async function chooseHexHero(id){
 const revision=++hexHeroSelectionRevision;
 hexPoolRound=0;hexPoolFilter='all';if(hexHero!==id)hexMechanism='unknown';const value=await api.hexRound({operation:'select',hero:id});
 if(revision!==hexHeroSelectionRevision)return false;
 hexHero=id;acceptHexRound(value);refreshHexNotes();return true;
}
async function changeHexRound(operation,id,element){
 const scope=element?.closest('[data-hex-context]');
 let record=scope?[hexRoundSnapshot.live,hexRoundSnapshot.manual].find(row=>row?.context===scope.dataset.hexContext):currentHexRound();
 if(scope&&!record)throw Error('本局强化记录已变化，请按当前页面重试');
 if(!record){if(!hexHero)throw Error('先选择当前英雄，再记录本轮强化');if(!await chooseHexHero(hexHero))return;record=currentHexRound();}
 const context=record.context,revision=scope?Number(scope.dataset.hexRevision):record.revision;
 acceptHexRound(await api.hexRound({operation,id,context,revision}));refreshHexNotes();
}
let toastTimer,saveChain=Promise.resolve(),favoriteSaving=false,updateMessage='',appUpdate={phase:'idle',release:null,received:0,total:null,error:'',via:null},lastSyncStarted=0,restoringSave=false;const pendingSaves=new Set();
let windowLayout={docked:false},companionTab='recommend',companionPreview=null,lastCompanionOwn='',lastCompanionIntent='',lastCompanionLocked='',autoRecommendTimer,autoRecommendationKey='';
let lastHexDraft=null;
const companionScroll=new Map();
const disclosureState=createDisclosureState();let renderedDisclosureScope='',renderedDraftResults=null,selectionUiReset=false;
let pendingIntentPreparation=null,pendingIntentPlanId='';
let stateRevision=0,externalState=null,externalStateTimer;
let room=null,roomScanning=false,roomScanResults=null,roomError='',roomInvite='',roomPin='',roomAddresses=[],roomShareTimer=null,roomShareSig='',roomShareRoom='',roomBusy=false,roomShareWarned=false,roomAutoQuiet=false,roomQuietTimer=null;
let roomConfigurationView=null,roomStrategySnapshot=null,roomPreparationFile=null,preparationFileBusy=false;
let roomRoleChoice=null,clickedRoomPlan=null;
let roomTransport='relay',roomRelayUrl=initialRelayUrl(),roomRelayRoom='';
let activeCreativePlan=null,creativePlanNotice='';
function resultCreativePlan(result){const plan=captureCreativePlan(result,data);if(plan)result.creativePlan=plan;return plan;}
function reconcileCreativePlan({ownIntentChanged=false}={}){
 // Preview changes update the visible hero/configuration, but only confirmed
 // client picks can invalidate an accepted recommendation.
 let base=slots,session=client.connected?client.session:null;
 if(!ownIntentChanged)({slots:base,session}=editableLocalDraft(base,session,data.champions,taskOwnRole()));
 const context=recommendationDraft(base,session,data.champions,{ownRole:taskOwnRole(),party:currentParty(),confirmedOnly:true});
 let choiceChanged=false;
 if(saved.draft?.catalogChoice&&!catalogChoiceCompatible(saved.draft.catalogChoice,context)){delete saved.draft.catalogChoice;choiceChanged=true;}
 const considered=scopeSlots(slots,effectiveDraftScope(slots,scope));
 const own=session?.myTeam?.find(p=>p.cellId===session.localPlayerCellId),ownId=data.champions.find(c=>c.key===Number(own?.championId||own?.championPickIntent))?.id;
 const changedOwnMember=ownIntentChanged&&localPickLocked(session)&&activeCreativePlan?.members.some(m=>m.role===taskOwnRole()&&m.champion!==ownId);
 if(activeCreativePlan&&(changedOwnMember||!creativePlanCompatible(activeCreativePlan,context)||activeCreativePlan.members.some(m=>!considered.some(s=>s.role===m.role)))){
  if(lastTaskSelection?.comboId===activeCreativePlan.id)lastTaskSelection=null;
  activeCreativePlan=null;draftComparing=true;creativePlanNotice='队伍选人已变化，请重新搭配。';return true;
 }
 return choiceChanged;
}
let currentWindowInfo=null;
let itemSetPending='',clientPreparing=false,lastAdoptedRoomShare='',preparationPendingKey='',preparationTarget=null,candidatePreparing=false,lastTaskSelection=null,draftComparing=false,positionClaim=null,clickedHeroPreparation=null;let preparationRevision=0,selectionUiRevision=0,hexQuickSelectionRevision=0;const itemSetStatuses=new Map(),clientPreparationStatuses=new Map();
const selectionRequestContext=()=>JSON.stringify([selectionUiRevision,dataState.baseGeneration(),client.connected,client.phase,publicClientGameId(client),client.session?.localPlayerCellId,client.mode?.id]);
function clearSelectionUi(){
 selectionUiRevision++;pairRefreshErrors.clear();pairRefreshOpen=false;opponentRefreshErrors.clear();buildErrors.clear();matchupFocusError=null;
 lastHexDraft=null;
 lastTaskSelection=null;lastAdoptedRoomShare='';clickedRoomPlan=null;roomRoleChoice=null;positionClaim=null;draftComparing=false;
 companionTab='recommend';companionPreview=null;lastCompanionOwn='';lastCompanionIntent='';if(windowLayout.docked)lastCompanionLocked='';
 pendingIntentPreparation=null;pendingIntentPlanId='';showAllCandidates=false;recommendationError='';
 hexOptions=[];hexOwned=[];
 clientPreparationStatuses.clear();itemSetStatuses.clear();runeAppliedKeys.clear(true);matchupTargets.clear();unassigned=[];
 cancelRecommendation();results=[];offset=0;renderedDraftResults=null;companionScroll.clear();disclosureState.clear();renderedDisclosureScope='';selectionUiReset=true;
 closeOverlay();
}
function resetCompanionRankingScroll(){
 const pane=app.querySelector('.companion-content[data-view="rankings"]');
 if(pane)pane.scrollTop=0;
 companionScroll.delete('rankings');
}
let activeAppSelect=null,pendingAppRender=false,renderedSelectContext=null,appSelectVersion=0;
let activeOverlaySelect=null,pendingBuildRender=false,renderedBuildContext=null,overlaySelectVersion=0;
function appSelectionContext(prepared){
 const own=currentPlayerSelection(client.session,data.champions,slots),plan=windowLayout.docked?(prepared?prepared.displayPlan:companionPreparation()):null;
 return JSON.stringify([windowLayout.docked,route,companionTab,companionPreview,client.connected,client.phase,client.mode?.id,
  own?.id,own?.formalRole,own?.role,assignedPlayerRole(),soloRole,scope,data.patch,data.buildSource,plan?.selection,plan?.build.reference?.fetchedAt,publicClientGameId(client)]);
}
function finishAppSelect(version=appSelectVersion){if(version!==appSelectVersion)return;activeAppSelect=null;appSelectVersion++;if(pendingAppRender)render();}
function finishOverlaySelect(version=overlaySelectVersion){if(version!==overlaySelectVersion)return;activeOverlaySelect=null;overlaySelectVersion++;if(pendingBuildRender&&buildView)renderBuild();}
const deferAppSelect=()=>{const version=appSelectVersion;setTimeout(()=>finishAppSelect(version),0);};
const deferOverlaySelect=()=>{const version=overlaySelectVersion;setTimeout(()=>finishOverlaySelect(version),0);};
const recommendationMenus=':is(.recommendation-ui,.recommendation-app) details:is(.pregame-more,.companion-header-menu,.companion-navigation-more,.client-connection-options,.window-tools,.room-actions-menu)';
const gameTooltips=createGameTooltips({document,getData:()=>data,getMode:()=>buildView?.mode||(windowLayout.docked?(client.mode?.id==='hex'?'hex':companionPreparation()?.selection?.mode):route==='hex'?'hex':route==='reference'&&referenceKind==='items'?referenceItemMode:'rift')||'rift'});
function closeRecommendationMenus({except=null,restoreFocus=false}={}){
 let closed=false;
 for(const menu of app.querySelectorAll(recommendationMenus+'[open]')){
  if(menu===except)continue;
  const summary=restoreFocus&&menu.contains(document.activeElement)?menu.querySelector(':scope>summary'):null;
  menu.open=false;closed=true;summary?.focus({preventScroll:true});
 }
 return closed;
}
document.addEventListener('pointerdown',event=>closeRecommendationMenus({except:event.target.closest?.(recommendationMenus)}),true);
document.addEventListener('focusin',event=>closeRecommendationMenus({except:event.target.closest?.(recommendationMenus)}));
installLazyDetails(document);
document.addEventListener('toggle',event=>{if(event.target.open&&event.target.matches?.(recommendationMenus))closeRecommendationMenus({except:event.target});},true);
document.addEventListener('click',event=>{if(event.target.closest?.('[data-action]')?.closest(recommendationMenus))closeRecommendationMenus();},true);
document.addEventListener('pointerdown',event=>{if(event.target.tagName==='SELECT'){if(app.contains(event.target)){activeAppSelect=event.target;appSelectVersion++;}if(overlay.contains(event.target)){activeOverlaySelect=event.target;overlaySelectVersion++;}}});
document.addEventListener('keydown',event=>{
 if(event.target.tagName==='SELECT'&&overlay.contains(event.target)){if(['ArrowDown','ArrowUp',' '].includes(event.key)){activeOverlaySelect=event.target;overlaySelectVersion++;}if(['Enter','Tab'].includes(event.key))deferOverlaySelect();}
 if(event.target.tagName!=='SELECT'||!app.contains(event.target))return;
 if(['ArrowDown','ArrowUp',' '].includes(event.key)){activeAppSelect=event.target;appSelectVersion++;}
 if(['Escape','Enter','Tab'].includes(event.key))deferAppSelect();
});
document.addEventListener('focusout',event=>{if(event.target===activeAppSelect){const version=appSelectVersion;setTimeout(()=>{if(!app.contains(document.activeElement))finishAppSelect(version);},0);}});
document.addEventListener('focusout',event=>{if(event.target===activeOverlaySelect){const version=overlaySelectVersion;setTimeout(()=>{if(document.activeElement!==activeOverlaySelect)finishOverlaySelect(version);},0);}});
document.addEventListener('click',event=>{if(activeAppSelect&&event.target!==activeAppSelect)deferAppSelect();});
document.addEventListener('click',event=>{if(activeOverlaySelect&&event.target!==activeOverlaySelect)deferOverlaySelect();});
document.addEventListener('change',event=>{if(event.target===activeAppSelect){activeAppSelect=null;setTimeout(()=>{if(pendingAppRender)render();},0);}},true);
document.addEventListener('change',event=>{if(event.target===activeOverlaySelect){activeOverlaySelect=null;setTimeout(()=>{if(pendingBuildRender&&buildView)renderBuild();},0);}},true);
window.addEventListener('blur',()=>finishAppSelect());
window.addEventListener('blur',()=>finishOverlaySelect());
function queueCompanionRecommendation(){
 clearTimeout(autoRecommendTimer);
 if((!windowLayout.docked&&route!=='draft')||generating||syncing||['party','context'].includes(scope)&&!slots.some(slot=>slot.party)||['InProgress','GameStart','Reconnect','WaitingForStats','PreEndOfGame','EndOfGame'].includes(client.phase)||client.mode?.id==='hex')return;
 const key=recommendationKey(recommendationInput());if(key===autoRecommendationKey||key===resultsSignature&&results.length)return;
 autoRecommendTimer=setTimeout(()=>{if((!windowLayout.docked&&route!=='draft')||generating||syncing)return;autoRecommendationKey=key;generate(false,true);},80);
}
function acceptWindowLayout(value){if(JSON.stringify(windowLayout)===JSON.stringify(value))return;windowLayout=value;render();queueCompanionRecommendation();}
const refreshingBuilds=new Map(),refreshAttempts=new Map(),buildErrors=new Map();let recommendationError='';
const preparations=createPreparationStore();
const matchupTargets=new Map();let lastMatchupGame='',lastMatchupOwn='',lastMatchupSession='',lastMatchupSync='',matchupFocusError=null;let matchupFocusChain=Promise.resolve();
const publicMatchupIds=()=>client.connected&&client.phase==='ChampSelect'?enemy:[];
const matchupContext=()=>JSON.stringify([client.connected,client.phase,publicClientGameId(client)||'',publicMatchupIds(),enemyRolesSignature(resolvedRankedDraft(client,data,saved.draft?.enemyRoles))]);
const matchupPreparationContext=()=>JSON.stringify([matchupContext(),client.mode?.id,currentPlayerSelection(client.session,data.champions,slots)]);
const sameMatchupSelection=(a,b)=>a&&b&&['id','role','mode'].every(field=>a[field]===b[field]);
const chosenMatchupOpponent=selection=>{const key=matchupTargetKey(selection),pending=sameMatchupSelection(selection,client.opponentFocus)?client.opponentFocus.opponentId:'',prepared=sameMatchupSelection(selection,guideSelection)&&guideSelection.matchupGameId===publicClientGameId(client)?guideSelection.threatId:'';return publicMatchupOpponent(data,publicMatchupIds(),matchupTargets.has(key)?matchupTargets.get(key):pending||prepared);};
const opponentRefreshes=new Set(),opponentRefreshErrors=new Map();
const opponentRequestKey=selection=>{const opponent=chosenMatchupOpponent(selection);return opponent?opponentBuildKey(selection.id,selection.role,opponent.id,data.buildSource,data.patch):'';};
const opponentRefreshStatus=selection=>{const key=opponentRequestKey(selection);return {pending:opponentRefreshes.has(JSON.stringify([selectionRequestContext(),matchupPreparationContext(),key])),error:opponentRefreshErrors.get(key)||''};};
async function refreshOpponentConfiguration(el){
 const drawer=overlay.contains(el),selection=drawer?buildSelection():companionPreparation()?.selection,target=selection&&chosenMatchupOpponent(selection);
 if(!target||selection.mode!=='rift'||el.dataset.plan!==[selection.id,selection.role,selection.mode].join(':'))throw Error('请重新确认英雄、位置与公开对手');
 const publicContext=matchupPreparationContext(),model=matchupPreparation({data,selection,enemyIds:publicMatchupIds(),targetId:target.id,publicContext});
 if(!model||model.context!==el.dataset.context)throw Error('当前比较已变化，请重新刷新');
 const source={...data.buildSource},patch=data.patch,key=opponentBuildKey(selection.id,selection.role,target.id,source,patch),context=selectionRequestContext(),requestKey=JSON.stringify([context,publicContext,key]);
 if(opponentRefreshes.has(requestKey))return;opponentRefreshes.add(requestKey);opponentRefreshErrors.delete(key);render();if(buildView)renderBuild();
 try{
  const ref=await dataOperation(api.refreshOpponentBuild(selection.id,selection.role,target.id,source));
  if(data.patch!==patch)return;
  if(!sameBuildSource(ref,source)||!validReferenceForUse(ref,champ(selection.id),selection.role,data,{opponent:target.id}))throw Error('所选对手来源未通过核对');
  if(!hasDataRevision(ref))dataState.local({opponentBuildSources:{...data.opponentBuildSources,[opponentBuildKey(selection.id,selection.role,target.id,source,ref.patch)]:ref}});
  if(key===opponentRequestKey(selection)&&context===selectionRequestContext()&&publicContext===matchupPreparationContext())toast('已取得所选对手的统计参考；选择配置后才会采用');
 }catch(error){if(context===selectionRequestContext()&&publicContext===matchupPreparationContext()){const message=String(error.message||'对手来源暂不可用').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,'');opponentRefreshErrors.set(key,message);while(opponentRefreshErrors.size>30)opponentRefreshErrors.delete(opponentRefreshErrors.keys().next().value);}}
 finally{opponentRefreshes.delete(requestKey);render();if(buildView)renderBuild();}
}
function resetOpponentConfiguration(el){
 const drawer=overlay.contains(el),plan=drawer?{selection:buildSelection()}:companionPreparation();
 if(!plan||el.dataset.plan!==[plan.selection.id,plan.selection.role,plan.selection.mode].join(':'))throw Error('英雄或位置已变化，请重新确认');
 const selection=changeCompanionPlan(data,plan.selection,'source-opponent-reset');
 if(drawer){for(const field of CONFIGURATION_FIELDS)delete buildView[field];Object.assign(buildView,selection);renderBuild();}
 else{rememberPreparation(selection);if(plan.intent)rememberIntentPreparation(selection);if(!plan.preview)syncPreparedGuide(selection);render();}
 toast('已恢复普通同位置来源；自选符文、加点与 D/F 继续保留');
}
const matchupFocusStatus=selection=>{
 const target=chosenMatchupOpponent(selection);if(!target)return client.opponentFocusNotice||'';
 if(matchupFocusError&&matchupFocusError.selectionContext===client.selectionContext&&matchupFocusError.opponentId===target.id)return '未同步到局内指引：'+matchupFocusError.message+'；请同步客户端后重新选择。';
 if(sameMatchupSelection(selection,guideSelection)&&guideSelection.threatId===target.id&&guideSelection.matchupGameId===publicClientGameId(client))return '已与本局绑定，进入游戏后沿用此对手。';
 if(sameMatchupSelection(selection,client.opponentFocus)&&client.opponentFocus.opponentId===target.id&&client.opponentFocus.status==='confirmed')return '已与本局绑定，进入游戏后沿用此对手。';
 if(sameMatchupSelection(selection,client.opponentFocus)&&client.opponentFocus.opponentId===target.id)return '已记住选择，等待客户端确认本局；连接中断或重启后需重选。';
 return sameMatchupSelection(selection,myPreparation()?.selection)&&api.matchupFocus?'正在同步本局对手…':'当前只调整这套方案；选定自己的英雄后再确认本局对手。';
};
function syncMatchupFocus(selection,opponentId){
 const own=myPreparation(),gameId=publicClientGameId(client);
 if(!api.matchupFocus||client.phase!=='ChampSelect'||!client.selectionContext||!own||!sameMatchupSelection(selection,own.selection))return;
 const context={id:selection.id,role:selection.role,mode:selection.mode,opponentId:opponentId||'',gameId,selectionContext:client.selectionContext},key=JSON.stringify(context);if(key===lastMatchupSync)return;
 lastMatchupSync=key;matchupFocusError=null;matchupFocusChain=matchupFocusChain.catch(()=>{}).then(async()=>{await saveChain;return api.matchupFocus(context);}).then(result=>{if(context.selectionContext===client.selectionContext){client={...client,opponentFocus:result.focus,opponentFocusNotice:result.notice};}render();if(buildView)renderBuild();}).catch(error=>{if(lastMatchupSync===key&&context.selectionContext===client.selectionContext){lastMatchupSync='';matchupFocusError={...context,message:error.message};toast('本局对手尚未同步：'+error.message,true);render();if(buildView)renderBuild();}});
}
function currentMatchupSelect(el){
 if(!el?.hasAttribute('data-matchup-target'))return true;
 const ids=[...new Set(publicMatchupIds())].filter(id=>champ(id));
 const target=chosenMatchupOpponent(overlay.contains(el)?buildView:companionPreparation()?.selection);
 return JSON.stringify([...el.options].map(option=>option.value))===JSON.stringify(['',...ids])&&el.value===(target?.id||'');
}
function changeMatchupTarget(el){
 const selection=el.closest('#overlay-root')?buildView:companionPreparation()?.selection,key=matchupTargetKey(selection);
 assertConfigurationEditable(selection&&{...selection,readOnly:configurationReadOnly(selection,client,taskOwnRole())});
 if(!selection||selection.mode!=='rift'||el.dataset.plan!==key)throw Error('英雄或位置已变化，请重新选择对手');
 if(el.value&&!publicMatchupOpponent(data,publicMatchupIds(),el.value))throw Error('对手已不在公开选人中，请重新确认');
 matchupTargets.set(key,el.value);syncMatchupFocus(selection,el.value);
 render();if(buildView)renderBuild();
}
let buildReturn=null,guideSelection=null,lastGuideSyncKey='',guideSyncChain=Promise.resolve(),guideSyncPending=0,guideSyncBase=null,guideRevision=0,runeApplying=false;const runeAppliedKeys=createRuneApplicationState();
// Each explicit click replaces one editable page; remember the applied scheme.
const app=document.getElementById('app'),overlay=document.getElementById('overlay-root');
const renderInteraction=holdRenderDuringPointer({document,root:app,render,compositionSelector:'input:not([type]),input[type=text],input[type=search],input[type=url],textarea',compositionContext:()=>route+':'+windowLayout.docked});
const restoredDraftRenderInteraction=holdRenderDuringPointer({document,root:{contains:node=>app.contains(node)&&document.activeElement?.restoredChangeDraft===true},render,selector:'button[data-action]'});
const buildRenderInteraction=holdRenderDuringPointer({document,root:overlay,render:renderBuild});
const vueRoutes=createVueRouteHost();
const champ=id=>data.champions.find(c=>c.id===id);
const roleName=id=>ROLES.find(r=>r.id===id)?.name||id;
const assignedPlayerRole=()=>CLIENT_POSITION_ROLES[String(client.session?.myTeam?.find(p=>p.cellId===client.session.localPlayerCellId)?.assignedPosition||'').toUpperCase()];
const rarityName={kSilver:'白银',kGold:'黄金',kPrismatic:'棱彩'};
const navGroups=[
 ['开黑',[['draft','开黑推荐','team'],['room','开黑房间','link'],['ongoing','实时对局','live']]],
 ['我的',[['history','历史战绩','history'],['favorites','我的收藏','star']]],
 ['资料库',[['builds','符文与出装','rune'],['reference','图鉴','book'],['rankings','各路排行','podium'],['patches','版本改动','patch'],['hex','海克斯手册','hex']]],
];
const settingsNav=['settings','数据与连接','database'];
const nav=[...navGroups.flatMap(([,items])=>items),settingsNav];
function toast(message,error=false){clearTimeout(toastTimer);const el=document.getElementById('toast');el.textContent=error&&typeof message==='string'?message.replace(/Error invoking remote method '[^'\r\n]+': Error:\s*/g,''):message;el.className=`show ${error?'error':''}`;toastTimer=setTimeout(()=>el.className='',error?7000:3800);}
function restoreRejectedSave(before,failed){
 const previousSource=normalizeBuildSource(saved.preferences.buildSource);
 const previousStreamer=saved.preferences.ongoing?.streamer===true;
 saved.preparations=preparations.snapshot();
 const viewed=buildView&&buildSelection();
 const restoredView=viewed&&rollbackUnacceptedState(before,failed,{preparations:[viewed]}).preparations.find(value=>['id','role','mode'].every(field=>value[field]===viewed[field])&&(value.comboId||'')===(viewed.comboId||''));
 saved=rollbackUnacceptedState(before,failed,saved);preparations.restore(saved.preparations);
 if(globalThis.localStorage)migrateBpPrivateSlots(slots,saved.draft?.slots);
 slots=saved.draft?.slots||initialSlots();scope=saved.draft?.scope||'party';soloRole=saved.draft?.soloRole||'';style=saved.draft?.style||saved.preferences.style||'fun';activeCreativePlan=saved.draft?.creativePlan||null;
 if(pendingIntentPreparation)pendingIntentPreparation=preparations.recall(pendingIntentPreparation);
 if(buildView&&!buildView.snapshotPreview){for(const field of [...CONFIGURATION_FIELDS,'augmentIds','compareIds','ownedAugmentIds'])delete buildView[field];Object.assign(buildView,{conditions:[],coreIndex:0},restoredView||{id:viewed.id,role:viewed.role,mode:viewed.mode});}
 if(!buildSourceLocked&&pendingBuildSourceEpoch===null&&!sameBuildSource(previousSource,saved.preferences.buildSource)){
  const source=normalizeBuildSource(saved.preferences.buildSource),epoch=++buildSourceEpoch;
  api.noteBuildSource?.({source,epoch}).catch(error=>{if(epoch===buildSourceEpoch){saved.preferences.buildSource=previousSource;dataState.selectSource();toast(error.message,true);render();if(buildView)renderBuild();}});
 }
 dataState.selectSource();markResultStale();cancelRecommendation();results=[];offset=0;
 if(previousStreamer!==(saved.preferences.ongoing?.streamer===true))syncStreamerPreference();
 restoringSave=true;try{render();if(buildView)renderBuild();}finally{restoringSave=false;}
}
function persist({throwOnError=false,derived=false,rangeEdit=null,preparationGuard=null,publishRoom=true}={}){
 if(!derived&&saved.draft?.scopeSelection&&scope!==saved.draft.scope)saved.draft={...saved.draft,scopeSelection:['party','context'].includes(scope)?scope:undefined};
 if(validPartyCount(saved.draft?.partyCount)){
  if(scope!=='context')scope='party';
  slots=reconcilePartyRange(slots,client.connected?client.session:null,data.champions,{count:partyRangeCount(saved.draft),party:currentParty(),ownRole:taskOwnRole(),roleOrder:currentRankedRoles(),mode:partyRangeMode(saved.draft?.partyRangeMode)});
 }
 // Keep an accepted plan across preview changes. Save those public heroes as
 // unknown while retaining their player bindings and manual lane ownership.
 let draftSlots=slots;
 if(activeCreativePlan&&!creativePlanCompatible(activeCreativePlan,draftSlots)){
  const confirmed=confirmedClientDraft(slots,client.connected?client.session:null,data.champions).slots;
  const editable=editableLocalDraft(slots,client.connected?client.session:null,data.champions,taskOwnRole()).slots.map(slot=>Number.isInteger(slot.clientCellId)&&!confirmed.find(value=>value.role===slot.role)?.champion?{...slot,champion:null,locked:false}:slot);
  if(creativePlanCompatible(activeCreativePlan,editable))draftSlots=editable;
 }
 saved.draft={slots:draftSlots,style,scope,soloRole,partyRangeMode:partyRangeMode(saved.draft?.partyRangeMode),...(validPartyCount(saved.draft?.partyAutoCount??saved.draft?.partyCount)?{partyAutoCount:saved.draft.partyAutoCount??saved.draft.partyCount}:{}),...(saved.draft?.catalogChoice?{catalogChoice:saved.draft.catalogChoice}:{}),...(saved.draft?.enemyRoles?.length?{enemyRoles:saved.draft.enemyRoles}:{}),...(Number.isInteger(saved.draft?.referenceQueue)?{referenceQueue:saved.draft.referenceQueue}:{}),...(['party','context'].includes(saved.draft?.scopeSelection)?{scopeSelection:saved.draft.scopeSelection}:{}),...(saved.draft?.preselection?{preselection:saved.draft.preselection}:{}),...(savedPartyCount(draftSlots,saved.draft?.partyCount)!==undefined?{partyCount:savedPartyCount(draftSlots,saved.draft?.partyCount)}:{}),...(activeCreativePlan&&creativePlanCompatible(activeCreativePlan,draftSlots)?{creativePlan:activeCreativePlan}:{}),...(saved.draft?.clientGameId?{clientGameId:saved.draft.clientGameId}:{}),...(saved.draft?.playerPosition?{playerPosition:saved.draft.playerPosition}:{})};saved.preferences.style=style;saved.preparations=preparations.snapshot();
 const pending={snapshot:structuredClone(saved),sourceEpoch:buildSourceEpoch};pendingSaves.add(pending);
 const request=saveChain.catch(()=>{}).then(async()=>{
  const before=structuredClone(savedBase);
  try{
   const response=rangeEdit&&api.partyRange?await api.partyRange(rangeEdit):await api.saveState(pending.snapshot,before,preparationGuard,pending.sourceEpoch),accepted=response?.state||pending.snapshot;
   for(const queued of pendingSaves)if(queued!==pending)queued.snapshot=rebaseWindowState(pending.snapshot,queued.snapshot,accepted);
   acceptSavedState(accepted,response?.revision||stateRevision,pending.snapshot);
  }
  catch(error){for(const queued of pendingSaves)if(queued!==pending)queued.snapshot=rollbackUnacceptedState(before,pending.snapshot,queued.snapshot);restoreRejectedSave(before,pending.snapshot);
   // A background public snapshot may lose a race to a player's newer lane
   // choice in the other window. Keep that accepted choice, without retrying
   // or concealing conflicts from explicit edits or failures to write disk.
   if(derived&&/选人配置同时发生变化|客户端已选英雄不能移除或解锁/.test(error.message)){
    const latest=await api.ready();if(!latest?.state)throw error;
    for(const queued of pendingSaves)if(queued!==pending)queued.snapshot=rebaseWindowState(before,queued.snapshot,latest.state);
    acceptSavedState(latest.state,latest.revision||stateRevision);return;
   }throw error;
  }
  finally{pendingSaves.delete(pending);drainExternalState();}
 });
 saveChain=request.catch(err=>{if(!throwOnError)toast('保存失败，已恢复上次保存的配置：'+err.message,true);});if(!preparationGuard&&publishRoom)scheduleRoomPublish();return throwOnError?request:saveChain;
}
function acceptSavedState(accepted,revision,base=savedBase){
 let viewed=buildView&&buildSelection();
 const previousStreamer=saved.preferences.ongoing?.streamer===true;
 if(globalThis.localStorage)migrateBpPrivateSlots(savedBase?.draft?.slots,accepted.draft?.slots,true);
 const recommendationBefore=recommendationKey(recommendationInput());
 const previousPlanId=activeCreativePlan?.id;
 const previousChoice=JSON.stringify(saved.draft?.catalogChoice||null);
 const previous=JSON.stringify(saved),draftBefore=saved.draft,sourceBefore=JSON.stringify(saved.preferences.buildSource),guideBefore=JSON.stringify(saved.guide?.selection);
 saved=rebaseWindowState(base,saved,accepted);savedBase=structuredClone(accepted);stateRevision=Math.max(stateRevision,revision);
 preparations.restore(saved.preparations);slots=saved.draft?.slots||initialSlots();scope=saved.draft?.scope||'party';soloRole=saved.draft?.soloRole||'';style=saved.draft?.style||saved.preferences.style||'fun';activeCreativePlan=saved.draft?.creativePlan||null;
 if(draftBefore?.clientGameId&&draftBefore.clientGameId!==saved.draft?.clientGameId||validPartyCount(draftBefore?.partyCount)&&!validPartyCount(saved.draft?.partyCount))clearSelectionUi();
 if(previousPlanId!==activeCreativePlan?.id&&(activeCreativePlan||lastTaskSelection?.comboId===previousPlanId))lastTaskSelection=null;
 if(previousChoice!==JSON.stringify(saved.draft?.catalogChoice||null)){
  lastTaskSelection=null;pendingIntentPreparation=null;pendingIntentPlanId='';
  // An open drawer belongs to the old explicit choice. Do not let a later
  // render or click apply it after another window selects a different group.
  if(buildView){closeOverlay();viewed=null;toast('组合已在另一窗口变化，请重新打开配置。');}
 }
 // Configuration edits are already included in saved.preparations. Hydrate
 // open views before rendering; rendering an old drawer must not save its
 // stale defaults over a change accepted from the other window.
 if(viewed&&buildView&&!buildView.snapshotPreview){const currentGuide=saved.guide?.selection,guideChanged=!guideSyncPending&&guideBefore!==JSON.stringify(currentGuide)&&['id','role','mode'].every(field=>currentGuide?.[field]===viewed[field]);const next=guideChanged?currentGuide:saved.preparations.find(value=>preparationIdentity(value)===preparationIdentity(viewed));for(const field of [...CONFIGURATION_FIELDS,'augmentIds','compareIds','ownedAugmentIds'])delete buildView[field];Object.assign(buildView,{conditions:[],coreIndex:0},next||{id:viewed.id,role:viewed.role,mode:viewed.mode,...(viewed.comboId?{comboId:viewed.comboId,creativePlan:viewed.creativePlan}:{})});}
 if(companionPreview&&!companionPreview.readOnly&&!companionPreview.localReference){
  const next=saved.preparations.find(value=>preparationIdentity(value)===preparationIdentity(companionPreview));
  if(next)companionPreview={...structuredClone(next),readOnly:false};
 }
 if(pendingIntentPreparation){if(pendingIntentPlanId!==(activeCreativePlan?.id||'')){pendingIntentPreparation=null;pendingIntentPlanId='';}else pendingIntentPreparation=preparations.recall(pendingIntentPreparation);}
 if(!guideSyncPending){guideSelection=saved.guide?.selection||null;guideSyncBase=guideSelection;lastGuideSyncKey=guideSelection?buildChoiceKey(guideSelection):'';}
 if(sourceBefore!==JSON.stringify(saved.preferences.buildSource))dataState.selectSource();
 if(draftBefore?.clientGameId!==saved.draft?.clientGameId||recommendationBefore!==recommendationKey(recommendationInput())){markResultStale();cancelRecommendation();results=[];offset=0;queueCompanionRecommendation();}
 if(previousStreamer!==(saved.preferences.ongoing?.streamer===true))syncStreamerPreference();
 if(previous!==JSON.stringify(saved)){render();if(buildView)renderBuild();}
}
function drainExternalState(){
 clearTimeout(externalStateTimer);
 if(!externalState||externalState.revision<=stateRevision){externalState=null;return;}
 if(pendingSaves.size||guideSyncPending||clientPreparing||runeApplying||candidatePreparing||buildSourceLocked||pendingBuildSourceEpoch!==null){externalStateTimer=setTimeout(drainExternalState,100);return;}
 const next=externalState;externalState=null;acceptSavedState(next.state,next.revision);
}
let dataReady=false;
function captureItemReferenceFocus(){
 if(route!=='reference'||referenceKind!=='items')return null;
 const root=app.querySelector('.item-reference[data-item-reference-mode]'),focused=document.activeElement;
 if(!root||!focused)return null;
 const scope={route:'reference',mode:root.dataset.itemReferenceMode,selected:root.dataset.itemReferenceId||''},detail=root.querySelector('#item-reference-detail'),list=root.querySelector('#item-reference-grid');
 const button=focused.closest?.('button[data-action]');
 if(button===focused&&(list?.contains(button)||detail?.contains(button)||root.querySelector('.item-reference-toolbar')?.contains(button)||app.querySelector('.reference-kind')?.contains(button))){
  const area=list?.contains(button)?'list':detail?.contains(button)?'detail':root.contains(button)?'toolbar':'nav';
  const region=area==='detail'?button.closest('[data-item-region]')?.dataset.itemRegion||'detail':area;
  const attributes=[...button.attributes].filter(a=>a.name.startsWith('data-')).map(a=>[a.name,a.value]).sort(([a],[b])=>a.localeCompare(b));
  return {...scope,kind:'button',area,region,attributes,label:button.textContent.trim()};
 }
 if(detail?.contains(focused)){
  const region=focused.closest?.('[data-item-region]')?.dataset.itemRegion||'detail';
  if(focused.tagName==='SUMMARY')return {...scope,kind:'summary',area:'detail',region,label:focused.textContent.trim()};
  if(focused===detail)return {...scope,kind:'detail',area:'detail',region:'detail'};
 }
 return null;
}
function restoreItemReferenceFocus(focus){
 if(!focus||windowLayout.docked||route!==focus.route||referenceKind!=='items'||referenceItemMode!==focus.mode||referenceItem!==focus.selected)return;
 const root=app.querySelector('.item-reference[data-item-reference-mode]'),detail=root?.querySelector('#item-reference-detail'),map=focus.mode==='hex'?'12':'11';
 const valid=!focus.selected||data.items?.[focus.selected]?.maps?.[map]===true;
 let target=null;
 if(valid&&focus.kind==='detail')target=detail;
 else if(valid&&focus.kind==='summary'){
  const region=focus.region==='detail'?detail:[...detail?.querySelectorAll('[data-item-region]')||[]].find(node=>node.dataset.itemRegion===focus.region);
  const matches=[...region?.querySelectorAll('summary')||[]].filter(node=>node.textContent.trim()===focus.label);if(matches.length===1)target=matches[0];
 }else if(valid&&focus.kind==='button'){
  const region=focus.area==='nav'?app.querySelector('.reference-kind'):focus.area==='toolbar'?root?.querySelector('.item-reference-toolbar'):focus.area==='list'?root?.querySelector('#item-reference-grid'):focus.region==='detail'?detail:[...detail?.querySelectorAll('[data-item-region]')||[]].find(node=>node.dataset.itemRegion===focus.region);
  const matches=[...region?.querySelectorAll('button[data-action]')||[]].filter(node=>node.textContent.trim()===focus.label&&JSON.stringify([...node.attributes].filter(a=>a.name.startsWith('data-')).map(a=>[a.name,a.value]).sort(([a],[b])=>a.localeCompare(b)))===JSON.stringify(focus.attributes));
  if(matches.length===1)target=matches[0];
 }
 if(target?.disabled||target?.checkVisibility?.()===false)target=null;
 (target||document.getElementById('item-reference-search'))?.focus({preventScroll:true});
}
function captureChampionReferenceFocus(){
 if(route!=='reference'||referenceKind!=='champions')return null;
 const root=app.querySelector('.reference-detail[data-reference-champion]'),focused=document.activeElement;
 if(!root||!focused||focused.tagName!=='BUTTON'||!root.contains(focused)||!['reference-skill','reference-variant','reference-tab','link'].includes(focused.dataset.action))return null;
 const tab=root.querySelector('.reference-tabs button[aria-pressed="true"]')?.dataset.tab;
 const skill=root.querySelector('[data-reference-skill]')?.dataset.referenceSkill||'';
 return {hero:root.dataset.referenceChampion,tab,skill,action:focused.dataset.action,key:focused.dataset.skill,tabKey:focused.dataset.tab,variant:focused.dataset.variant,url:focused.dataset.url};
}
function restoreChampionReferenceFocus(focus){
 if(!focus||windowLayout.docked||route!=='reference'||referenceKind!=='champions'||referenceHero!==focus.hero||referenceTab!==focus.tab)return;
 if(document.activeElement!==document.body&&document.activeElement!==document.documentElement)return;
 const root=app.querySelector('.reference-detail[data-reference-champion]');
 if(!root||root.dataset.referenceChampion!==focus.hero||(root.querySelector('[data-reference-skill]')?.dataset.referenceSkill||'')!==focus.skill)return;
 const matches=[...root.querySelectorAll('button[data-action]')].filter(node=>node.dataset.action===focus.action&&node.dataset.skill===focus.key&&node.dataset.tab===focus.tabKey&&node.dataset.variant===focus.variant&&node.dataset.url===focus.url);
 if(matches.length===1&&!matches[0].disabled&&matches[0].checkVisibility?.()!==false)matches[0].focus({preventScroll:true});
}
function captureRuneReferenceFocus(){
 if(route!=='reference'||referenceKind!=='runes')return null;
 const focused=document.activeElement,root=app.querySelector('.rune-reference'),nav=app.querySelector('.reference-kind');
 if(!focused||focused.tagName!=='BUTTON')return null;
 const action=focused.dataset.action;
 if(nav?.contains(focused)&&action==='reference-kind')return {selected:referenceRuneId,selectedRow:referenceShardRow,area:'nav',action,kind:focused.dataset.kind};
 if(root?.contains(focused)&&action==='reference-rune')return {selected:referenceRuneId,selectedRow:referenceShardRow,area:'rune',action,id:focused.dataset.id,shardRow:focused.dataset.shardRow};
 if(root?.contains(focused)&&action==='link')return {selected:referenceRuneId,selectedRow:referenceShardRow,area:'source',action,url:focused.dataset.url};
 return null;
}
function restoreRuneReferenceFocus(focus){
 if(!focus||windowLayout.docked||route!=='reference'||referenceKind!=='runes'||referenceRuneId!==focus.selected||referenceShardRow!==focus.selectedRow)return;
 if(document.activeElement!==document.body&&document.activeElement!==document.documentElement)return;
 const root=focus.area==='nav'?app.querySelector('.reference-kind'):app.querySelector('.rune-reference');
 const matches=[...root?.querySelectorAll('button[data-action]')||[]].filter(node=>node.dataset.action===focus.action&&(focus.area==='nav'?node.dataset.kind===focus.kind:focus.area==='rune'?node.dataset.id===focus.id&&node.dataset.shardRow===focus.shardRow:node.dataset.url===focus.url));
 const target=matches.length===1?matches[0]:null;
 if(target&&!target.disabled&&target.checkVisibility?.()!==false)target.focus({preventScroll:true});
}
const dataState=createRendererDataState({getSource:()=>lockedBuildSource||saved?.preferences.buildSource,
 requestSnapshot:()=>api.dataSnapshot?api.dataSnapshot():api.bootstrap().then(value=>({data:value.data,revision:value.dataRevision||0})),
 beforeApply:change=>dataReady&&change.origin==='remote'&&!change.statusOnly?recommendationKey(recommendationInput()):null,
 onChange:acceptDataState,onError:error=>{if(dataReady)toast('资料同步未完成，继续保留已接受的资料：'+error.message,true);}});
function acceptDataState(change,before){
 const factoryChanged=change.baseChanged||change.catalogChanged||change.sourceChanged||change.keys.includes('pairStatistics');if(factoryChanged)recommendationFactoryGeneration++;
 if(change.baseChanged||change.assetsChanged||change.keys.includes('patchNotes'))renderedItemReference=null;
 data=change.data;bindPlayerBuildPreferences();
 if(!dataReady||change.origin!=='remote')return;
 if(change.statusOnly){if(route==='settings')render();return;}
 if(factoryChanged||before!==recommendationKey(recommendationInput())){markResultStale();cancelRecommendation();results=[];offset=0;resultsSignature='';}
 render();if(buildView)renderBuild();if(change.baseChanged)repaintNationalDetail();queueCompanionRecommendation();
}
function acceptSharedData(value){dataState.accept(value);}
const dataOperation=operation=>awaitDataOperation(operation,dataState);
async function restorePreparationSnapshot(snapshot){
 if(!snapshot||snapshot.revision<preparationRevision)return;
 clientPreparationStatuses.clear();itemSetStatuses.clear();runeAppliedKeys.clear(true);preparationRevision=0;positionClaim=null;
 for(const event of snapshot.events||[])await acceptSharedPreparation(event,false);
 preparationRevision=Math.max(preparationRevision,snapshot.revision||0);positionClaim||=restoredRoleClaim(saved.draft?.preselection,client,data.champions);if(positionClaim){draftComparing=true;companionTab='recommend';}render();
}
async function acceptSharedPreparation(event,fresh=true){
 if(!event||event.revision&&event.revision<=preparationRevision)return;
 preparationRevision=Math.max(preparationRevision,event.revision||0);
 if(event.kind==='invalidate'){
  if(event.reset||event.operation==='selection')positionClaim=event.current!==false?event.positionClaim||null:null;
  if(positionClaim){draftComparing=true;companionTab='recommend';companionPreview=null;lastTaskSelection=null;creativePlanNotice='';}
  if(event.reset)clientPreparationStatuses.clear();else invalidatePreparationStatuses(clientPreparationStatuses,event.affects||[]);
  if(event.reset||event.affects?.includes('items'))invalidateItemSetStatuses(itemSetStatuses,{reset:!!event.reset});
  if(event.reset||event.affects?.includes('runes'))runeAppliedKeys.clear(!!event.reset);render();return;
 }
 if(event.current===false)return;
 const claimOnly=event.kind==='selection'&&(event.value?.preselectOnly===true||event.value?.claimPosition===true);
 if(claimOnly)positionClaim=event.result?.steps?.hover?.status==='done'?{...event.ledgerContext,championId:event.value.championId,role:event.value.role,pending:false}:null;
 if(fresh)await sync(false,{fresh:true});
 if(event.revision&&event.revision<preparationRevision)return;
 const ledger=event.ledgerContext,context=event.kind==='selection'?event.value?.context:event.context;
 const own=client.session?.myTeam?.find(p=>p.cellId===client.session.localPlayerCellId),gameId=ledger?.gameId||context?.gameId;
 if(!client.connected||client.phase!=='ChampSelect'||!gameId||preparationGameId(client)!==gameId||ledger&&own?.cellId!==ledger.cellId)return;
 if(claimOnly){
  if(activeRoleClaim(positionClaim,client)){draftComparing=true;companionTab='recommend';companionPreview=null;lastTaskSelection=null;creativePlanNotice='';}
  render();queueCompanionRecommendation();return;
 }
 const page=event.kind==='selection'?event.value?.page:event.page,championId=event.kind==='selection'?event.value?.championId:context?.championId||context?.championPickIntent;
 const id=data.champions.find(c=>c.key===championId)?.id;
 if(event.kind==='runes'&&page&&event.result?.complete!==false&&!event.result?.message){confirmPreparationResource(clientPreparationStatuses,'runes',payload=>samePreparationPayload({page:payload.page},{page}));if(id)runeAppliedKeys.confirm(runeAppliedKeys.begin(runeApplicationKey(id,myPreparation()?.selection.role||companionPreparation()?.selection.role,page)));}
 if(event.kind==='items'&&event.itemSet&&event.result&&event.result.complete!==false&&!event.result.message){
  const candidates=[ownTaskPreparation(),myPreparation(),companionPreparation({currentOnly:true}),buildView&&{selection:buildView,build:buildView.build}].map(plan=>clientPreparationPlan(data,plan)).filter(Boolean).map(prepared=>({key:clientPreparationKey(client,prepared),payload:prepared.value}));
  confirmPreparationResource(clientPreparationStatuses,'items',payload=>JSON.stringify(payload.itemSet)===JSON.stringify(event.itemSet),candidates);
  itemSetStatuses.set(JSON.stringify(event.itemSet),itemSetSuccessStatus(event.result));
 }
 if(event.kind==='selection'){
  // Reconstruct the exact historical payload, never relabel a newer editor state
  // as the payload that was actually written.
  const selection=event.selection,record=selection&&champ(selection.id)?{selection,build:getBuild(champ(selection.id),selection.role,data,selection)}:null;
  if(record&&!event.snapshotPreview&&event.result?.steps?.hover?.status==='done'&&(own?.championId||own?.championPickIntent)===champ(selection.id)?.key){lastTaskSelection=selection;returnToTeamAfterPreparation(selection);}
  for(const plan of [record,ownTaskPreparation(),myPreparation(),companionPreparation({currentOnly:true})]){
   const prepared=clientPreparationPlan(data,plan);if(prepared&&samePreparationPayload(prepared.value,event.value))clientPreparationStatuses.set(clientPreparationKey(client,prepared),event.result);
  }
  if(id&&event.result?.steps?.runes?.status==='done'&&page)runeAppliedKeys.confirm(runeAppliedKeys.begin(runeApplicationKey(id,event.value.role,page)));
 }
 render();if(buildView)renderBuild();
}

function roomErrorMessage(error){
 const raw=String(error?.message||'').replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/,'');
 if(/ECONNREFUSED/.test(raw))return '连接被拒绝：确认房主已创建房间，地址和端口正确';
 if(/EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|ETIMEOUT|timeout|超时/i.test(raw))return '无法连接：确认和房主在同一局域网或虚拟局域网，并检查防火墙';
 if(/ENOTFOUND|EAI_AGAIN/.test(raw))return '地址无法解析：请让房主重新发送邀请码';
 return raw||'操作失败，请重试';
}
const resultProposalSnapshots=new WeakMap();
const resultProposalContext=()=>JSON.stringify([room?.transport||'',room?.relayUrl||'',room?.host||'',room?.port||0,room?.room||'',publicClientGameId(client)]);
function roomResultProposal(result){
 const cached=resultProposalSnapshots.get(result);
 if(cached?.context===resultProposalContext())return structuredClone(cached.proposal);
 const strategy=resultCreativePlan(result),members=recommendationMembers(result),included=new Set(members.map(m=>m.role)),lineup=shareFromSlots(result.slots.map(s=>included.has(s.role)?s:{...s,champion:null}),null,'rift').lineup;
 return {lineup,mode:'rift',configurations:captureRoomConfigurations(members,data,preparations,{creativePlan:strategy,guide:guideSelection,mode:'rift'}),...(strategy?{strategy:roomCompatiblePlan(strategy)}:{})};
}
function roomSharePayload(){
 const mode=client.connected?(client.mode?.id||null):'rift',own=client.connected&&client.phase==='ChampSelect'?client.session?.myTeam?.find(p=>p.cellId===client.session.localPlayerCellId):null;
 const currentPlan=automaticCreativePlan(activeCreativePlan,data.catalogInfo?.status,data.patch);
 const plannedRole=own&&(currentPlan||saved.draft?.catalogChoice)?taskOwnRole():'',plannedSlot=slots.find(s=>s.role===plannedRole);
 const role=roomOwnRole()||(plannedSlot&&(!Number.isInteger(plannedSlot.clientCellId)||plannedSlot.clientCellId===own.cellId)?plannedRole:'');
 const ownId=data.champions.find(c=>c.key===Number(own?.championId||own?.championPickIntent))?.id;
 let visible=publicDraftContext();
 // A later room poll (including one from another window) must not advertise a
 // private board choice as an offline pick, even while that window has the old role.
 const storage=globalThis.localStorage;
 if(storage&&(!client.connected||!client.session))visible=visible.map(slot=>
  slot.champion&&slots.some(({role})=>storage.getItem(bpPrivateSlotKey(role,slot.champion)))?{...slot,champion:null,locked:false}:slot);
 // Share the adopted proposal while our replaceable old hover is still in
 // the client. Public teammates and completed picks continue to constrain it.
 const chosenMember=saved.draft?.catalogChoice?.members.find(m=>m.role===role);
 const chosenCombo=chosenMember&&currentCombo(slots,chosenMember.champion,role,data.catalogInfo?.status,null,null,{patch:data.patch,catalogChoice:saved.draft.catalogChoice});
 const proposedMember=currentPlan?.members.find(m=>m.role===role)||(chosenCombo&&chosenCombo.id===saved.draft?.catalogChoice?.id?chosenMember:null);
 if(own&&proposedMember&&!localPickLocked(client.session)){
  const editable=editableLocalDraft(slots,client.session,data.champions,role),proposed=recommendationDraft(editable.slots,editable.session,data.champions,{ownRole:role,party:currentParty(),confirmedOnly:true});
  const target=slots.find(s=>s.role===role),availability=localPickEligibility(client,slots,data.champions,{scope:'party',soloRole:role,playerPosition:saved.draft?.playerPosition}),eligible=availability.eligibleByRole?.[role];
  if(editable.session!==client.session&&(!currentPlan||creativePlanCompatible(currentPlan,proposed))&&target?.party&&target.champion===proposedMember.champion&&(!Number.isInteger(target.clientCellId)||target.clientCellId===own.cellId)&&(!Array.isArray(eligible)||eligible.includes(proposedMember.champion))&&!clientBans.includes(proposedMember.champion)&&!enemy.includes(proposedMember.champion)&&companionHeroAction(client,champ(proposedMember.champion),true).prepare)visible=proposed.map(s=>s.role===role&&!s.champion?{...s,champion:proposedMember.champion,locked:false}:s);
 }
 if(own&&!ownId&&!proposedMember)visible=visible.map(s=>s.role===role&&s.automaticPosition&&!s.manualPosition&&(!Number.isInteger(s.clientCellId)||s.clientCellId===own.cellId)?{...s,champion:null,locked:false}:s);
 const share=shareFromSlots(visible,role,mode);if(!share)return null;
 // A proposed lineup and the actual public pick are separate facts.
 if(own)share.pick=ownId&&role?{champion:ownId,role,mode}:null;
 const candidate=captureRoomStrategy(visible,data,activeCreativePlan,mode,saved.draft?.catalogChoice);if(candidate?.id!==roomStrategySnapshot?.id)roomStrategySnapshot=candidate;
 return {...share,...(!rankedDraftPolicy(client).ranked&&saved.draft?.preselection?{intent:{role:saved.draft.preselection.role,champion:saved.draft.preselection.champion}}:{}),configurations:mode==='aram'?[]:captureRoomConfigurations(visible,data,preparations,{creativePlan:roomStrategySnapshot,catalogChoice:saved.draft?.catalogChoice,guide:guideSelection,current:buildView&&!buildView.snapshotPreview?buildSelection():null,mode}),...(roomStrategySnapshot?{strategy:roomCompatiblePlan(roomStrategySnapshot)}:{})};
}
async function confirmRoomAdoption(row,adopted){
 const role=taskOwnRole(),targetRoom=room?.room,targetGen=room?.sessionGen;
 const stillCurrent=()=>room?.room===targetRoom&&room?.sessionGen===targetGen;
 if(!room?.adoptions||!api.roomBallot||adopted.conflicts.length||adopted.configurationErrors.length||!row.proposal.lineup.some(s=>s.role===role&&s.champion))return;
 try{
  const snapshot=await api.roomBallot({version:1,accepted:{key:row.key,role},...(targetRoom?{roomId:targetRoom}:{}),...(targetGen===undefined?{}:{sessionGen:targetGen})});
  if(stillCurrent())applyRoomSnapshot(snapshot);
 }
 catch{if(stillCurrent())creativePlanNotice=[creativePlanNotice,'采用状态暂未同步，请重新点击采用重试。'].filter(Boolean).join(' ');}
}
async function publishRoomShare({force=false}={}){
 if(!room||room.mode==='idle'||!api.roomPublish)return false;
 const {targetRoom,targetGen}={targetRoom:room.room,targetGen:room.sessionGen,...arguments[0]};
 const stillCurrent=()=>room&&room.mode!=='idle'&&room.room===targetRoom&&room.sessionGen===targetGen;
 if(!stillCurrent())return false;
 try{const share=roomSharePayload();if(!share)return false;
  const signature=JSON.stringify(share);if(!force&&signature===roomShareSig)return true;
  roomShareSig=signature;const snapshot=await api.roomPublish(targetGen===undefined?share:{...share,sessionGen:targetGen});
  if(!stillCurrent())return false;
  applyRoomSnapshot(snapshot);roomShareWarned=false;return true;}
 catch{if(stillCurrent()){roomShareSig='';if(!force&&!roomShareWarned){roomShareWarned=true;toast('阵容暂时没有同步到房间，请检查房间连接',true);}}return false;}
}
function scheduleRoomPublish(){
 if(!room||room.mode==='idle'||!api.roomPublish)return;
 clearTimeout(roomShareTimer);
 roomShareTimer=setTimeout(()=>{publishRoomShare();},600);
}
// The quiet hint is a claim about the room, not about a single update: it
// starts on the first connected snapshot of an auto room (including the one a
// rebuilt window reads at boot) and is reset by any snapshot that is not a
// connected auto room. A rebuilt room also has to hear the current share
// again: the payload signature alone would suppress an unchanged one.
function applyRoomSnapshot(snapshot){
 const before=data?recommendationKey(recommendationInput()):null;
 const wasActive=!!(room&&room.mode!=='idle'&&room.sessionGen===snapshot?.sessionGen);
 room=snapshot;
 const identity=snapshot&&snapshot.mode!=='idle'?String(snapshot.room||''):'';
 // A same-room reconnect (for example the automatic nickname upgrade) must
 // republish: the relay keeps no share state for the returning member.
 if(identity!==roomShareRoom||(!wasActive&&identity)){roomShareRoom=identity;roomShareSig='';if(identity)scheduleRoomPublish();}
 const quiet=!!(snapshot?.auto&&snapshot.mode!=='idle'&&snapshot.link==='connected');
 if(quiet&&!roomQuietTimer)roomQuietTimer=setTimeout(()=>{roomQuietTimer=null;roomAutoQuiet=true;if(windowLayout.docked||route==='draft'||route==='room')render();},AUTO_QUIET_MS);
 if(!quiet){if(roomQuietTimer){clearTimeout(roomQuietTimer);roomQuietTimer=null;}roomAutoQuiet=false;}
 if(before&&before!==recommendationKey(recommendationInput())){markResultStale();cancelRecommendation();results=[];offset=0;queueCompanionRecommendation();}
}
function rememberPreparation(value){if(restoringSave)return value;const before=preparations.recall(value),next=preparations.remember(value);if(JSON.stringify(before)!==JSON.stringify(next))persist();return next;}
function rememberIntentPreparation(selection){pendingIntentPreparation=structuredClone(selection);pendingIntentPlanId=activeCreativePlan?.id||'';}
function currentPickIntent(){return companionPickIntent(client,data.champions,slots,{scope,soloRole,playerPosition:saved.draft?.playerPosition,creativePlan:activeCreativePlan,catalogChoice:saved.draft?.catalogChoice,catalogStatus:data.catalogInfo?.status,patch:data.patch});}
function selectionReviewStamp(selection,snapshot=saved,{includeSource=true}={}){
 const choice=snapshot.draft?.catalogChoice,plan=snapshot===saved?activeCreativePlan:snapshot.draft?.creativePlan,curated=selection?.creativePlan?.curated?.id||plan?.curated?.id;
 return JSON.stringify([data.patch,data.catalog?.version,choice||null,choice?data.catalogInfo?.status?.[choice.id]||null:null,curated||null,curated?data.catalogInfo?.status?.[curated]||null:null,plan?.id||'',catalogContextRevision(data,selection,choice,plan,{includeSource})]);
}
function pendingReviewChanged(selection){return !!externalState?.state&&externalState.revision>stateRevision&&(selectionReviewStamp(selection,externalState.state)!==selectionReviewStamp(selection)||(externalState.state.draft?.creativePlan?.id||'')!==(activeCreativePlan?.id||''));}
function invalidate({rangeEdit=null,publishRoom=true}={}){preservePlayerPosition();reconcileCreativePlan();const own=currentPlayerSelection(client.session,data.champions,slots);if(scope==='solo'&&own?.positionKnown)soloRole=own.role;recommendationError='';markResultStale();cancelRecommendation();results=[];offset=0;autoRecommendationKey='';persist({rangeEdit,publishRoom});render();queueCompanionRecommendation();}
function candidateScrollPosition(){
 const pane=app.querySelector('.task-candidate-list');if(!pane)return null;
 const top=pane.getBoundingClientRect().top,rows=[...pane.querySelectorAll('.compact-candidate,.room-ballot-row')];
 const anchor=rows.find(row=>row.getBoundingClientRect().bottom>top);
 return {top:pane.scrollTop,proposal:anchor?.dataset.proposalKey,index:anchor?.dataset.resultIndex,offset:anchor?anchor.getBoundingClientRect().top-top:0,results:renderedDraftResults,context:renderedSelectContext};
}
function restoreCandidateScroll(position,context){
 const pane=app.querySelector('.task-candidate-list');
 if(!pane||!position||position.results!==results||position.context!==context)return;
 if(position.top<=1){pane.scrollTop=0;return;}
 const anchor=[...pane.querySelectorAll('.compact-candidate,.room-ballot-row')].find(row=>position.proposal?row.dataset.proposalKey===position.proposal:position.index!==undefined&&row.dataset.resultIndex===position.index);
 pane.scrollTop=anchor?anchor.getBoundingClientRect().top-pane.getBoundingClientRect().top-position.offset:position.top;
}
function markNewRoomProposals(previous){
 for(const row of app.querySelectorAll('.room-ballot-row'))if(!previous.has(row.dataset.proposalKey))row.dataset.arrival='true';
}
// Removing a focused input may synchronously emit change before the new DOM is ready.
let replacingApp=false;
function render(){
 if(renderInteraction.defer()||restoredDraftRenderInteraction.defer())return;
 const poolTab=app.querySelector('.hex-config-pool-tabs input:checked'),poolSelection=poolTab?{name:poolTab.name,value:poolTab.value}:null;
 const ballotKey=overlay.querySelector('[data-action="room-adopt-ballot"][data-key]')?.dataset.key;
 if(ballotKey&&!roomBallotBoard(room,publicDraftContext(),data.champions,{scope,soloRole:taskOwnRole(),clientSession:client.connected?client.session:null,party:currentParty(),includePreselected:includePublicPreselection(),patch:data.patch,catalogStatus:data.catalogInfo?.status}).some(row=>row.key===ballotKey))closeOverlay();
 const formFocus=app.contains(document.activeElement)&&(['history','ongoing','settings','room'].includes(route)||windowLayout.docked&&companionTab==='room')&&document.activeElement.matches('input,textarea,select')?{room:document.activeElement.tagName==='INPUT'&&/^room-(nick|invite|pin|relay-room|relay-url)$/.test(document.activeElement.id),tag:document.activeElement.tagName,id:document.activeElement.id,data:{...document.activeElement.dataset},value:document.activeElement.value,start:document.activeElement.selectionStart,end:document.activeElement.selectionEnd}:null;
 const rankingFocus=['ranking-search','patch-search','reference-search','item-reference-search','library-search','hex-search','hex-rank-search','hex-aug-search','hex-radar-search'].includes(document.activeElement?.id)?{id:document.activeElement.id,start:document.activeElement.selectionStart,end:document.activeElement.selectionEnd}:app.contains(document.activeElement)&&document.activeElement?.matches('[data-ranking-filter]')?{filter:document.activeElement.dataset.rankingFilter}:null;
 const disclosureFocus={scope:renderedDisclosureScope,context:renderedSelectContext,key:disclosureState.captureFocus(app)};
 if(dragPick){pendingDragRender=true;return;}
 const selectPreparation=windowLayout.docked?preparationContext():null,selectContext=appSelectionContext(selectPreparation);
 if(activeAppSelect?.isConnected&&app.contains(activeAppSelect)&&renderedSelectContext===selectContext&&currentMatchupSelect(activeAppSelect)){pendingAppRender=true;return;}
 const itemReferenceFocus=captureItemReferenceFocus(),runeReferenceFocus=captureRuneReferenceFocus(),championReferenceFocus=captureChampionReferenceFocus();
 const previousProposals=new Set([...app.querySelectorAll('.room-ballot-row')].map(row=>row.dataset.proposalKey));
 const candidateScroll=candidateScrollPosition();
 activeAppSelect=null;pendingAppRender=false;renderedSelectContext=selectContext;
 if(!selectionUiReset)disclosureState.capture(renderedDisclosureScope,app);
 applyPresentation(saved.preferences.presentation);
 const old=document.querySelector('.companion-content');if(old&&!selectionUiReset){
   companionScroll.set(old.dataset.view,{top:old.scrollTop,inner:captureScroll(old)});
 }
 if(windowLayout.docked||selectionUiReset)renderedItemReference=null;
 selectionUiReset=false;
 document.body.classList.toggle('companion-mode',windowLayout.docked);
 const lockedNavigation=localPickLocked(client.session)?preparationGameId(client)+':'+client.session.myTeam.find(p=>p.cellId===client.session.localPlayerCellId)?.championId:'';
 if(!windowLayout.docked&&lockedNavigation!==lastCompanionLocked){
  lastCompanionLocked=lockedNavigation;
  if(route==='draft'&&lockedNavigation&&client.mode?.id!=='hex'){
   const own=ownQuickBuildIdentity();
   if(own)queueMicrotask(()=>{
    if(windowLayout.docked||route!=='draft'||overlay.firstElementChild||buildView?.snapshotPreview||lastCompanionLocked!==lockedNavigation||!localPickLocked(client.session))return;
    const current=ownQuickBuildIdentity();if(!current||!['gameId','cellId','id','role','mode'].every(field=>current[field]===own[field]))return;
    const plan=ownTaskPreparation();if(!plan?.selection||plan.selection.readOnly||!['id','role','mode'].every(field=>plan.selection[field]===current[field]))return;
    showBuild(plan.selection.id,plan.selection.role,plan.selection.mode,{...plan.selection,quickConfiguration:true},{followOwn:true});
   });
  }
 }
 if(windowLayout.docked){
  vueRoutes.unmount();
  // Keep this snapshot in the sidebar presentation only. All writes and room
  // state continue to use the current, disconnected client until it recovers.
  const gameId=publicClientGameId(client);
  if(client.connected&&client.phase==='ChampSelect'&&client.mode?.id==='hex'&&client.session&&gameId)lastHexDraft=client;
  else if(client.transportInterrupted!==true)lastHexDraft=null;
  const reconnectDraft=!client.connected&&client.transportInterrupted===true&&lastHexDraft&&publicClientGameId(lastHexDraft)===saved.draft?.clientGameId&&Date.now()-Date.parse(lastHexDraft.receivedAt)<8000?lastHexDraft:null;
  const focused=document.activeElement,focus=formFocus?.room?formFocus:app.contains(focused)&&['INPUT','SELECT'].includes(focused.tagName)?{id:focused.id,tag:focused.tagName,data:{...focused.dataset}}:null;
  const preparation=selectPreparation.own,own=preparation?.own.id||'',claiming=activeRoleClaim(positionClaim,client);
  if(!reconnectDraft&&own!==lastCompanionOwn){lastCompanionOwn=own;companionPreview=null;lastCompanionIntent='';companionScroll.delete('plan');}
  // A missing session during reconnect cannot turn the same lock into a new one.
  if(lockedNavigation&&lockedNavigation!==lastCompanionLocked){
   lastCompanionLocked=lockedNavigation;
   if(companionTab==='recommend'&&client.mode?.id!=='hex'){companionPreview=null;companionTab='plan';companionScroll.delete('plan');}
  }
  const intent=own?null:currentPickIntent(),intentId=intent?.selection.id||'';
  if(intentId!==lastCompanionIntent){lastCompanionIntent=intentId;if(!own)pendingIntentPreparation=null;}
  const prepared=preparationContext(),plan=prepared.displayPlan;
  const view=companionTab==='plan'?companionTab+(companionPreview?':'+companionPreview.id:plan?.intent?':intent:'+plan.selection.id+':'+plan.selection.role:''):companionTab;
  if(plan?.intent&&(!pendingIntentPreparation||pendingIntentPlanId!==(activeCreativePlan?.id||'')||!['id','role','mode'].every(field=>pendingIntentPreparation[field]===plan.selection[field])))rememberIntentPreparation(plan.selection);
  const disclosureScope=view+':'+[plan?.selection.id,plan?.selection.role,plan?.selection.mode].join(':');
  const configurationKey=plan&&buildKey(plan.selection.id,plan.selection.role,plan.selection.mode);
  const ownPrepared=clientPreparationPlan(data,preparation||prepared.currentOnly);
  const focusScope=JSON.stringify([client.connected,client.phase,client.game?.gameId||'',own,client.mode?.id||'']);
  if(plan)maybeRefreshBuild(plan.selection.id,plan.selection.role,plan.selection.mode);
  lastRenderedClient=clientRenderIdentity(client);replacingApp=true;try{app.innerHTML=companionView({data,client,reconnectDraft,partyRangeMode:partyRangeMode(saved.draft?.partyRangeMode),displayedRoster:companionDisplayRoster(),hexRound:hexRoundForHero(hexRoundSnapshot,companionPreview?.id)||hexRoundSnapshot.live||hexRoundSnapshot.manual,enemyRoles:saved.draft?.enemyRoles,connectionBusy:manualSyncing,slots,unassigned,enemy,bans:clientBans,scope,soloRole,playerPosition:saved.draft?.playerPosition,preselection:displayedPreselection(),style,tab:companionTab,results,ballotKeys:room?.mode!=='idle'&&room?.ballots?results.map(r=>proposalKey(roomResultProposal(r))):[],generating,error:recommendationError,preparation,plan,favorites:saved.favorites,preferences:saved.preferences,room,roomContent:companionTab==='room'?roomPanelHTML():'',rankings:companionTab==='rankings'?rankingContent(true):'',activePlan:activeCreativePlan,adoptedShare:lastAdoptedRoomShare,draftNotice:creativePlanNotice,preparationStatus:clientPreparing?{message:'正在预选并配置…'}:ownPrepared&&clientPreparationStatuses.get(clientPreparationKey(client,ownPrepared)),configurationStatus:{heroStatistics:plan?championStatisticsView(client,data,plan.selection):'',rankedAdvice:plan?rankedConfigurationAdvice(client,data,plan.selection,plan.build,saved.draft?.enemyRoles):null,pending:clientPreparing||runeApplying||!!itemSetPending,itemSetStatuses,clientControls:clientControls(plan,'companion'),refreshing:refreshingBuilds.has(configurationKey),error:buildErrors.get(configurationKey),enemyIds:publicMatchupIds(),publicContext:matchupPreparationContext(),opponentId:plan?chosenMatchupOpponent(plan.selection)?.id||'':'',matchupStatus:plan?matchupFocusStatus(plan.selection):'',opponentRefresh:plan?opponentRefreshStatus(plan.selection):{}},applied:!!preparation&&runeAppliedKeys.has(runeApplicationKey(own,preparation.build.role,preparation.build.runePage)),guideAutoShow:saved.preferences.guideAutoShow!==false,appVersion:boot.version,pairRefresh:pairRefreshStatus(),overlap:windowLayout.overlap,recovery:stateRecovery,taskControls:taskControls(prepared.task),taskPlan:prepared.task,taskComparing:draftComparing,claimingPosition:claiming,showAllCandidates}).replaceAll('loading="lazy"','loading="eager"');}finally{replacingApp=false;}
  const content=document.querySelector('.companion-content');content.dataset.view=view;content.dataset.disclosureScope=disclosureScope;content.dataset.focusScope=focusScope;
  if(client.mode?.id!=='hex'&&companionTab==='recommend'){
   const bp=bpSubstituteContext();
   for(const tile of app.querySelectorAll('.companion-team-now [data-drop-role]')){
    const slot=slots.find(s=>s.role===tile.dataset.dropRole);
    if(slot)tile.insertAdjacentHTML('beforeend',bpSlotControls(slot,bp));
   }
   content.insertAdjacentHTML('afterbegin',bpSubstitutePanels(bp));
  }
  renderedDisclosureScope='companion:'+disclosureScope;disclosureState.restore(renderedDisclosureScope,app);markNewRoomProposals(previousProposals);
  if(poolSelection){const input=[...app.querySelectorAll('.hex-config-pool-tabs input')].find(node=>node.name===poolSelection.name&&node.value===poolSelection.value);if(input)input.checked=true;}
  if(disclosureFocus.scope===renderedDisclosureScope&&old?.dataset.focusScope===focusScope)disclosureState.restoreFocus(disclosureFocus.key,app);
  const scroll=companionScroll.get(view);content.scrollTop=scroll?.top||0;restoreScroll(content,scroll?.inner);
  renderedSelectContext=appSelectionContext(prepared);reflectRunePending();
  if(view==='rankings'&&old?.dataset.view===view&&rankingFocus)restoreRankingFocus(rankingFocus);
  if(focus&&(focus.room&&companionTab==='room'||old?.dataset.focusScope===focusScope)){const target=focus.id?document.getElementById(focus.id):[...app.querySelectorAll('button,input,select')].find(control=>control.tagName===focus.tag&&Object.keys(focus.data).length&&Object.entries(focus.data).every(([key,value])=>control.dataset[key]===value));if(target&&!target.disabled&&(!focus.room||!target.readOnly)){if(focus.room){target.value=focus.value;if(['room-nick','room-relay-url'].includes(target.id))target.restoredChangeDraft=true;}target.focus({preventScroll:true});if(focus.room)try{target.setSelectionRange(focus.start,focus.end);}catch{}}}return;
 }
 const collapsed=sidebarCollapsed(saved.preferences.sidebarCollapsed,window.innerWidth);
 const shell=`<div class="app-shell recommendation-app sidebar-shell" data-sidebar-collapsed="${collapsed}">${mainSidebar(collapsed)}<div class="workspace"><header class="topbar">${mainWindowActions()}</header>${clientConnectionNotice(client,saved.preferences,manualSyncing)}<main class="page" id="main" data-page="${route}" aria-label="${e(nav.find(([id])=>id===route)?.[1]||'开黑搭子')}">${stateRecoveryView(stateRecovery)}`;
 // Search already updates its live input, tiles and count without repainting the page.
 const itemReference=route==='reference'&&referenceKind==='items'?[shell,referenceItem,referenceItemMode,referenceItemScope]:null;
 if(itemReference&&renderedItemReference&&itemReference.every((value,index)=>value===renderedItemReference[index]))return;
 const keptScroll=captureScroll(app);
 const sidebarPosition=captureSidebarPosition();
 const content=route==='ongoing'?ongoingGameView(ongoing.state,data):route==='history'?matchHistoryView(history.state,data):route==='draft'?renderDraft():route==='room'?renderRoom():route==='builds'?renderLibrary():route==='reference'?renderReference():route==='rankings'?rankingContent():route==='patches'?patchNotesView(data,{patch:patchVersion,query:patchQuery}):route==='hex'?renderHex():route==='favorites'?renderFavorites():renderSettings();
 historyTooltips.close();ongoingTooltips.close();replacingApp=true;
 try{vueRoutes.render(app,shell+content+'</main></div></div>',{route,props:route==='favorites'?{data,favorites:saved.favorites}:route==='history'?currentHistoryCards():undefined});}finally{replacingApp=false;}
 renderedItemReference=itemReference;
 restoreSidebarPosition(sidebarPosition);
 renderedDisclosureScope='main:'+route+':'+(route==='draft'?activeCreativePlan?.id||'':route==='reference'?(referenceKind==='items'?['items',referenceItemMode,referenceItem].join(':'):referenceKind==='runes'?['runes',referenceRuneId].join(':'):[referenceHero,referenceRole,referenceTab].join(':')):'');disclosureState.restore(renderedDisclosureScope,app);restoreScroll(app,keptScroll);markNewRoomProposals(previousProposals);
 if(disclosureFocus.scope===renderedDisclosureScope&&disclosureFocus.context===selectContext)disclosureState.restoreFocus(disclosureFocus.key,app);
 restoreCandidateScroll(candidateScroll,selectContext);renderedDraftResults=route==='draft'?results:null;
 reflectRunePending();
  if(rankingFocus)restoreRankingFocus(rankingFocus);
  if(formFocus){const focusRoute=route,focusTab=history.state.current,restore=()=>{if(route!==focusRoute||route==='history'&&history.state.current!==focusTab)return;const target=formFocus.id?document.getElementById(formFocus.id):[...app.querySelectorAll('input,textarea,select')].find(node=>node.tagName===formFocus.tag&&Object.keys(formFocus.data).length&&Object.entries(formFocus.data).every(([key,value])=>node.dataset[key]===value));if(target&&!target.disabled&&(!formFocus.room||!target.readOnly)){if(formFocus.room||target.tagName==='TEXTAREA'||['text','search','url','number','date'].includes(target.type))target.value=formFocus.value;if(['room-nick','room-relay-url','update-mirror'].includes(target.id))target.restoredChangeDraft=true;target.focus({preventScroll:true});try{target.setSelectionRange(formFocus.start,formFocus.end);}catch{}}};restore();if(route==='history')nextTick(restore);}
  restoreItemReferenceFocus(itemReferenceFocus);restoreRuneReferenceFocus(runeReferenceFocus);restoreChampionReferenceFocus(championReferenceFocus);
}
function restoreRankingFocus({id,filter,start,end}){
 const input=id?document.getElementById(id):app.querySelector('[data-ranking-filter="'+CSS.escape(filter)+'"]');
 input?.focus({preventScroll:true});
 if(id)try{input?.setSelectionRange(start,end);}catch{}
}
const mainSidebarInGame=()=>client.connected&&['InProgress','Reconnect'].includes(client.phase);
function mainSidebarGameTime(){
 const match=saved.guide?.match,gameId=publicClientGameId(client),age=Date.now()-match?.liveAt;
 return mainSidebarInGame()&&gameId&&gameId===match?.gameId&&age>=0&&age<=12000?sidebarClock(match.gameTime):'';
}
function sidebarTooltip(label){
 return `aria-label="${e(label)}" title="${e(label)}" data-sidebar-tooltip="${e(label)}"`;
}
function mainSidebarStatus(count,inGame){
 const connecting=manualSyncing||client.connecting,paused=saved.preferences.autoSync===false;
 const roomSize=count===null?'':`${count} 人`;
 let state='lobby',title=phaseLabel(client.phase),detail=count===null?'':`房间 · ${count<=5?`${count}/5`:roomSize}`;
 let action='navigate',label='进入开黑房间',ico='link',ringIcon='team',attributes='data-route="room"',variant='small';
 let time='',timeAttribute='',miniText=roomSize||'已连接',secondary='';
 if(!client.connected){
  state='offline';title='未连接客户端';miniText='离线';
  detail=paused?'自动连接已关闭':'启动英雄联盟后会自动连接';
  action='sync';label=connecting?'连接中…':client.needsElevation?'重试读取':paused?'开启自动连接':'立即连接';
  ringIcon='link';attributes=`data-client-connect ${connecting?'disabled aria-busy="true"':''}`;variant='primary small';
  secondary=button('launch-game','打开游戏','play','quiet small');
 }else if(client.phase==='ChampSelect'){
  state='champ';title='选人中';detail=client.mode?.label||'';miniText=title;
  time=sidebarClock(clientDraftStatus(client,slots,data.champions).remaining);timeAttribute='data-client-countdown-short';
  action='companion-attach';label='打开选人侧栏';ico=ringIcon='panel';attributes='';variant='primary small';
 }else if(inGame){
  state='game';title=miniText='对局中';detail='';
  time=mainSidebarGameTime();timeAttribute='data-sidebar-game-time';
  label='查看实时对局';ico=ringIcon='live';attributes='data-route="ongoing"';
 }
 return `<section class="sidebar-live" data-state="${state}" aria-label="客户端状态">
  <div class="sidebar-live-top"><span class="sidebar-live-dot" aria-hidden="true"></span><strong>${e(title)}</strong>${timeAttribute?`<span class="sidebar-live-time" ${timeAttribute}="">${time}</span>`:''}</div>
  ${detail?`<div class="sidebar-live-sub">${e(detail)}</div>`:''}
  <div class="sidebar-live-actions">${button(action,label,ico,variant,attributes)}${secondary}</div>
  <div class="sidebar-live-mini"><button type="button" class="sidebar-live-ring" data-action="${action}" ${attributes} ${sidebarTooltip(`${title} · ${label}`)}>${icon(ringIcon)}</button>
   <span class="sidebar-live-mini-text" ${timeAttribute?`${timeAttribute}="${miniText}"`:''}>${e(time||miniText)}</span></div>
 </section>`;
}
function mainNavigationItem([id,name,ico],{badge='',meta=''}={}){
 const hint=badge||meta;
 return `<button type="button" class="sidebar-nav-item" data-action="navigate" data-route="${id}" ${route===id?'aria-current="page"':''} ${sidebarTooltip(hint?`${name} · ${hint}`:name)}>
  ${icon(ico)}<span class="sidebar-nav-label">${name}</span>
  ${badge?`<span class="sidebar-nav-badge" data-badge="${id==='ongoing'?'game':id}" aria-hidden="true"><span>${badge}</span></span>`:''}
  ${meta?`<span class="sidebar-nav-meta">${e(meta)}</span>`:''}</button>`;
}
function mainNavigation(count,inGame){
 const favoriteCount=saved.favorites.filter(f=>hexFavoriteIsCurrent(data,f)).length;
 const badges={room:count===null?'':`${count} 人`,ongoing:inGame?'进行中':'',favorites:favoriteCount?String(favoriteCount):''};
 return `<nav class="sidebar-nav" id="main-sidebar-nav" aria-label="主导航">${navGroups.map(([name,items])=>`<div class="sidebar-nav-group" role="group" aria-label="${name}">
  <div class="sidebar-group-label" aria-hidden="true"><span>${name}</span></div>${items.map(item=>mainNavigationItem(item,{badge:badges[item[0]]})).join('')}</div>`).join('')}</nav>`;
}
function mainSidebar(collapsed){
 const count=sidebarRoomCount(room),inGame=mainSidebarInGame(),toggle=collapsed?'展开侧边栏':'折叠侧边栏';
 return `<aside class="sidebar sidebar-v2" aria-label="主窗口侧边栏">
  <div class="sidebar-brand"><img class="brand-mark" src="../assets/icon.svg" alt="" />
   <div class="sidebar-brand-names"><div class="brand-name">开黑搭子</div><div class="brand-en">RIFT BUDDY</div></div>
   <button type="button" class="sidebar-toggle" data-action="sidebar-toggle" aria-controls="main-sidebar-nav" aria-expanded="${!collapsed}" aria-label="${toggle}" title="${toggle}">${icon(collapsed?'uncollapse':'collapse')}</button>
  </div>${mainSidebarStatus(count,inGame)}${mainNavigation(count,inGame)}
  <footer class="sidebar-bottom sidebar-v2-bottom">${mainNavigationItem(settingsNav,{meta:`资料 ${data.version}`})}
   <div class="sidebar-foot"><span class="sidebar-version">v${e(boot.version||'0.1.0')}</span><button type="button" class="sidebar-feedback" data-action="feedback-open" ${sidebarTooltip('反馈')}>${icon('feedback')}<span class="sidebar-nav-label">反馈</span></button></div>
  </footer></aside>`;
}
function captureSidebarPosition(){
 return {
  scroll:app.querySelector('.sidebar>nav')?.scrollTop||0,
  route:document.activeElement?.closest('.sidebar .sidebar-nav-item')?.dataset.route,
  toggle:document.activeElement?.matches('.sidebar-toggle'),
 };
}
function restoreSidebarPosition(position){
 const navigation=app.querySelector('.sidebar>nav');
 if(navigation)navigation.scrollTop=position.scroll;
 if(position.route)app.querySelector(`.sidebar .sidebar-nav-item[data-route="${CSS.escape(position.route)}"]`)?.focus({preventScroll:true});
 if(position.toggle)app.querySelector('.sidebar-toggle')?.focus({preventScroll:true});
}
function refreshMainSidebar(){
 const shell=app.querySelector('.sidebar-shell'),sidebar=shell?.querySelector('.sidebar-v2');
 if(!sidebar)return;
 const position=captureSidebarPosition(),collapsed=sidebarCollapsed(saved.preferences.sidebarCollapsed,window.innerWidth);
 shell.dataset.sidebarCollapsed=String(collapsed);
 sidebar.outerHTML=mainSidebar(collapsed);
 restoreSidebarPosition(position);
}
function mainWindowActions(){return `<div class="top-actions">${button('companion-attach','打开侧栏','panel','small')}<details class="window-tools"><summary class="btn quiet small">${icon('settings')}窗口与设置</summary><div class="window-tools-content">${client.connected?button('sync',manualSyncing?'同步中…':'同步客户端','link','quiet small',manualSyncing?'disabled':''):''}${button('window-fold','收起窗口','','quiet small','title="暂时收起到屏幕边缘；点小拉手恢复"')}${route==='draft'?button('guide-current','本局指引','book','quiet small'):''}${button('theme-open','配色','','quiet small')}${button('presentation-open','字号与指引','settings','quiet small')}${button('recover-guide','找回指引','book','quiet small')}${button('pin',pinned?'取消置顶':'置顶窗口','pin','quiet small')}${typeof saved.preferences.sidebarCollapsed==='boolean'?button('sidebar-restore-auto','侧边栏：恢复自动折叠','','quiet small'):''}<button class="btn quiet small" data-action="navigate" data-route="settings">资料 ${e(data.version)} · 查看状态</button></div></details></div>`;}
function myPreparation(){return preparationContext().own;}
function preparationContext(){return createPreparationContext({data,client,slots,ownRole:taskOwnRole(),guideSelection,activePlan:activeCreativePlan,catalogChoice:saved.draft?.catalogChoice,lastTaskSelection,
 preview:companionPreview,intent:currentPickIntent(),pendingIntent:pendingIntentPreparation,pendingPlanId:pendingIntentPlanId,recall:rememberedPreparation});}
function companionPreparation({currentOnly=false}={}){const context=preparationContext();return currentOnly?context.currentOnly:context.displayPlan;}
function roomRoleContext(){return JSON.stringify([client.connected,preparationGameId(client),client.session?.localPlayerCellId]);}
function roomOwnRole(){const target=slots.find(s=>s.role===roomRoleChoice?.role),valid=!client.connected||!Number.isInteger(target?.clientCellId)||target.clientCellId===client.session?.localPlayerCellId;return valid&&roomRoleChoice?.context===roomRoleContext()?roomRoleChoice.role:roomPlayerRole(slots,data.champions,client,soloRole);}
function chooseRoomRole(role){
 if(role&&!ROLES.some(r=>r.id===role))throw Error('请确认位置');
 const own=currentPlayerSelection(client.session,data.champions,slots),cell=client.session?.localPlayerCellId,target=slots.find(s=>s.role===role);
 if(client.connected&&role&&Number.isInteger(target?.clientCellId)&&target.clientCellId!==cell)throw Error('这个位置已有其他玩家，请先在阵容页核对');
 if(own){roomRoleChoice=null;setCompanionRole(role);return;}
 roomRoleChoice={role,context:roomRoleContext()};soloRole=role;persist();render();
}
for(const type of ['focusout','keydown'])document.addEventListener(type,event=>{const el=event.target;if(!el.restoredChangeDraft||!['room-nick','room-relay-url','update-mirror'].includes(el.id)||replacingApp||el.isConnected===false||el.readOnly||event.type==='keydown'&&(event.key!=='Enter'||event.isComposing||event.keyCode===229))return;if(event.type==='keydown')event.preventDefault();el.dispatchEvent(new Event('change',{bubbles:true}));});
function roomNickname(){const nick=saved.preferences.roomNick?.trim();return client.playerName||(nick&&nick!=='队友'?nick:'队友');}
function roomPanelHTML(){return api.roomStatus?roomBallotView(room,publicDraftContext(),data.champions,{scope,soloRole:taskOwnRole(),clientSession:client.connected?client.session:null,party:currentParty(),includePreselected:includePublicPreselection(),patch:data.patch,catalogStatus:data.catalogInfo?.status,streamer:!!history.state.streamer})+roomPanel({room,streamer:!!history.state.streamer,transport:roomTransport,relayUrl:roomRelayUrl,relayRoom:roomRelayRoom,nick:roomNickname(),detectedNick:client.playerName||'',busy:roomBusy,scanning:roomScanning,scanResults:roomScanResults,error:roomError,invite:roomInvite,pin:roomPin,addresses:roomAddresses,champ,hasPreparationFile:!!roomPreparationFile,preparationFileBusy,autoEnabled:saved.preferences.roomAuto===true,autoSync:saved.preferences.autoSync!==false,autoError:room?.autoError||'',autoQuiet:roomAutoQuiet&&(room?.members?.length??0)<=1}):'<p>连接队友房间请使用桌面版。</p>';}
function roomOwnPreparation(){
 const role=roomOwnRole(),slot=slots.find(s=>s.role===role),mode=client.connected?client.mode?.id:'rift';
 if(!slot?.champion||!['rift','hex'].includes(mode))return null;
 const combo=mode==='rift'?currentCombo(slots,slot.champion,role,data.catalogInfo?.status,null,activeCreativePlan,{patch:data.patch,catalogChoice:saved.draft?.catalogChoice}):null;
 const context={id:slot.champion,role,mode,...creativeComboContext(combo)},selection={...rememberedPreparation(context),...context};
 return {selection,build:getBuild(champ(slot.champion),role,data,selection)};
}
function taskOwnRole(){
 if(client.connected&&pregamePhase(client.phase))return saved.draft?.preselection?.role||'';
 const own=currentPlayerSelection(client.session,data.champions,slots);
 return manualPlayerSlot(slots,client.session?.localPlayerCellId)?.role||(saved.draft?.playerPosition?.cellId===client.session?.localPlayerCellId?saved.draft?.playerPosition?.role:'')||assignedPlayerRole()||soloRole||(own?.positionKnown?own.role:'');
}
function publicDraftContext(){return clientRecommendationDraft(slots,client.connected?client.session:null,data.champions,{includePreselected:includePublicPreselection(),ownRole:taskOwnRole()}).slots;}
function companionDisplayRoster(){return companionRosterDraft(slots,client.connected?client.session:null,data.champions,{ownRole:taskOwnRole(),party:currentParty()});}
function ownManualRole(){const cell=client.session?.localPlayerCellId;return manualPlayerSlot(slots,cell)?.role||(saved.draft?.playerPosition?.cellId===cell?saved.draft.playerPosition.role:'')||'';}
function afterPositionChange(previousRole){
 const role=manualPlayerSlot(slots,client.session?.localPlayerCellId)?.role;
 if(!role||role===previousRole)return;
 saved.draft={...saved.draft,playerPosition:{role,cellId:client.session.localPlayerCellId}};soloRole=role;
 lastTaskSelection=null;companionPreview=null;pendingIntentPreparation=null;pendingIntentPlanId='';clickedHeroPreparation=null;
}
function ownTaskPreparation(){return preparationContext().task;}
function setPartyRangeMode(mode){
 if(!['auto','manual'].includes(mode))return;
 const count=(saved.draft?.partyAutoCount??saved.draft?.partyCount)>0?(saved.draft.partyAutoCount??saved.draft.partyCount):initialPartyCount(client.party);
 saved.draft={...saved.draft,partyRangeMode:mode,partyAutoCount:count};
 slots=reconcilePartyRange(slots,client.connected?client.session:null,data.champions,{count,party:currentParty(),ownRole:taskOwnRole(),roleOrder:currentRankedRoles(),mode});
 if(client.phase==='ChampSelect'||validPartyCount(saved.draft.partyCount))saved.draft.partyCount=markedPartyCount(slots);
 const rangeEdit=client.connected&&client.phase==='ChampSelect'?{mode,gameId:publicClientGameId(client),cellId:client.session?.localPlayerCellId}:null,membersOpen=!!overlay.querySelector('.task-members-dialog');
 invalidate({rangeEdit});if(membersOpen)renderTaskMembers();
}
function renderTaskMembers(){overlay.innerHTML=`<div class="modal-backdrop" data-backdrop="true"><section class="modal task-members-dialog" role="dialog" aria-modal="true" aria-label="成员与本人位置"><header class="modal-header"><h3>成员与位置</h3>${button('close','','close','quiet icon-only','aria-label="关闭"')}</header><div class="modal-body"><label>你负责的位置<select id="task-own-role" class="select"><option value="">待确认</option>${ROLES.map(r=>`<option value="${r.id}" ${taskOwnRole()===r.id?'selected':''}>${r.name}</option>`).join('')}</select></label><p>${['known','lobby'].includes(client.party?.status)?`游戏组队 ${client.party.lobbyCount||client.party.members?.length||1} 人 · 助手房间 ${room?.mode!=='idle'?room?.members?.length||0:0} 人`:'暂未完整识别组队；下方可手动标记。'}</p><ul class="task-party-list">${(client.party?.members||[]).map((m,i)=>'<li><span>'+e(m.displayName||(m.local?'我':'队友 '+(i+1)))+(m.local?' · 你':'')+'</span><small>'+e(slots.find(s=>Number.isInteger(m.cellId)&&s.clientCellId===m.cellId)?roleName(slots.find(s=>s.clientCellId===m.cellId).role):CLIENT_POSITION_ROLES[m.firstPosition]?roleName(CLIENT_POSITION_ROLES[m.firstPosition]):'位置待定')+'</small></li>').join('')}</ul><div class="task-member-roles">${slots.map(s=>`<div>${roleName(s.role)} · ${e(champ(s.champion)?.name||'等待选择')} ${button('toggle-party',s.party?'我们':'队友','','small',`data-role="${s.role}" aria-pressed="${s.party}"`)}${s.champion?button('move-slot','换位','','quiet small',`data-role="${s.role}"`):''}</div>`).join('')}</div></div></section></div>`;}
function taskControls(plan=ownTaskPreparation()){if(!plan)return '';return preparationProgressView({data,plan,client,view:'task',available:!!api.prepareSelection,busy:clientPreparing||runeApplying||!!itemSetPending,pendingKey:preparationPendingKey,statuses:clientPreparationStatuses,runeApplied:!!plan&&runeAppliedKeys.has(runeApplicationKey(plan.selection.id,plan.selection.role,plan.build.runePage)),compact:windowLayout.docked});}
function memberHeroAction(id,role){return companionHeroAction(client,champ(id),saved.preferences.clickPrepare!==false);}
let riftHeroClickRevision=0,riftHeroConfigurationFlight=Promise.resolve(),riftHeroPending=0;
function reflectSwitchedConfiguration(selection){
 const same=value=>value&&['id','role','mode'].every(field=>value[field]===selection[field]);
 if(same(buildView)){
  for(const field of CONFIGURATION_FIELDS)delete buildView[field];
  Object.assign(buildView,{coreIndex:0,conditions:[]},selection);
 }
 if(windowLayout.docked&&companionTab==='plan'&&(same(companionPreview)||!companionPreview&&selection.mode!=='hex'))companionPreview=structuredClone(selection);
}
async function selectRiftHero(context,{preserveConfiguration=false}={}){
 const revision=++riftHeroClickRevision,gameId=preparationGameId(client),writeContext=runeWriteContext(client),manualRole=ownManualRole();
 // A candidate can show this hero in another player's lane. Its avatar
 // chooses the hero, while the player's confirmed position chooses the build.
 const role=manualRole||CLIENT_POSITION_ROLES[writeContext.assignedPosition]||context.role;
 const selection=preserveConfiguration?{...context,mode:'rift'}:heroClickSelection(data,{...context,role});
 const current=()=>revision===riftHeroClickRevision&&client.connected&&client.phase==='ChampSelect'&&client.mode?.id==='rift'&&preparationGameId(client)===gameId&&client.session?.localPlayerCellId===writeContext.cellId&&ownManualRole()===manualRole&&String(client.session?.myTeam?.find(player=>player.cellId===writeContext.cellId)?.assignedPosition||'').toUpperCase()===writeContext.assignedPosition;
 const changed=()=>{if(lastTaskSelection?.id===selection.id&&lastTaskSelection?.role===selection.role)lastTaskSelection=null;throw Error('选人或配置已变化，请按当前英雄重新选择配置');};
 // This request contains no build, catalog adoption, rune or equipment work.
 // It remains available while an older configuration is finishing.
 let selected,handedOff=false;
 riftHeroPending++;
 try{
  try{selected=await api.prepareSelection({champion:selection.id,role:selection.role,mode:'rift',preselectOnly:true,sessionGameId:gameId,context:writeContext});}
  catch(error){if(!current())return {complete:false,superseded:true};throw error;}
  if(revision!==riftHeroClickRevision||selected.superseded)return selected;
  if(selected.steps?.hover?.status!=='done'){
   if(current())toast(selected.steps?.hover?.message||'客户端未确认预选，请重试',true);
   return selected;
  }
  if(!current())changed();
  lastTaskSelection=selection;
  if(!preserveConfiguration){
   companionPreview=null;closeOverlay();
   if(!selected.steps.hover.locked)toast(`${champ(selection.id)?.name||selection.id}已预选，正在准备配置`);
  }
  render();
  const previous=riftHeroConfigurationFlight;
  handedOff=true;
  const preparing=(async()=>{
   try{
    await previous.catch(()=>{});if(revision!==riftHeroClickRevision)return selected;
    const deadline=Date.now()+45000;
    // Selection already succeeded. A separate rune/equipment action must finish
    // before this latest click applies its own lane default, never drop it.
    for(;;){
     if(revision!==riftHeroClickRevision)return selected;
     if(!current())changed();
     if(clientPreparing||runeApplying||itemSetPending){
      if(Date.now()>=deadline)throw Error('英雄已选好，上一项配置仍未结束，请稍后应用配置');
      await new Promise(resolve=>setTimeout(resolve,40));continue;
     }
     await sync(false,{fresh:true});if(revision!==riftHeroClickRevision)return selected;
     if(!clientPreparing&&!runeApplying&&!itemSetPending)break;
    }
    const own=client.session?.myTeam?.find(player=>player.cellId===writeContext.cellId);
    if(!current()||Number(own?.championId||own?.championPickIntent)!==Number(champ(selection.id)?.key)){
     changed();
    }
    return prepareHeroClick(selection,null,true,selected,{preserveConfiguration});
   }finally{riftHeroPending=Math.max(0,riftHeroPending-1);}
  })();
  riftHeroConfigurationFlight=preparing;
  return preparing;
 }finally{if(!handedOff)riftHeroPending=Math.max(0,riftHeroPending-1);}
}
async function prepareHeroClick(context,expected=null,selectedFirst=false,preselected=null,{preserveConfiguration=false}={}){
 if(!selectedFirst&&context.readOnly!==true&&context.mode==='rift'&&client.connected&&client.phase==='ChampSelect'&&memberHeroAction(context.id,context.role).prepare)return selectRiftHero(context,{preserveConfiguration});
 const busy=clientPreparing||runeApplying||itemSetPending,clientMode=client.mode?.id,selectionMode=context.mode||'rift',fastSwitch=busy&&client.connected&&client.phase==='ChampSelect'&&clientMode===selectionMode&&clientMode==='hex';
 if(busy&&!fastSwitch)throw Error('正在应用配置，请稍候');
 if(context.readOnly!==true&&client.connected&&pregamePhase(client.phase)&&(context.mode||'rift')==='rift'){
  const choice=saved.draft?.catalogChoice;
  // Do not turn the catalog's inferred loadout into a personal override here.
  // Main resolves the reviewed combo after the other members are confirmed.
  const selection={...context,mode:'rift'};
  const member=choice?.members.some(m=>m.champion===selection.id&&m.role===selection.role)&&(!selection.comboId||selection.comboId===choice.id)&&!selection.creativePlan;
  const selectionFields=CONFIGURATION_FIELDS.filter(field=>field!=='coreAuto'&&selection[field]!==undefined);
  await stagePregameIntent({champion:context.id,role:context.role,selection,selectionFields,reviewStamp:selectionReviewStamp(selection),...(member?{catalogChoiceToken:choice.token}:{})});return;
 }
 const action=memberHeroAction(context.id,context.role);
 if(action.blocked&&context.readOnly!==true)throw Error('英雄已锁定，不能再选择其他英雄；仍可换位置、推荐和投票');
 if(action.prepare&&clientMode==='hex'&&selectionMode==='hex'&&context.readOnly!==true)return useHexQuickSelection({selection:context});
 // A reference lane may belong to an ally. It must not block the local pick
 // or silently move that ally; use the clicked build in the player's current lane.
 const target=slots.find(s=>s.role===context.role);
 if(action.prepare&&taskOwnRole()!==context.role&&(!Number.isInteger(target?.clientCellId)||target.clientCellId===client.session?.localPlayerCellId))setCompanionRole(context.role);
 const mode=context.mode||'rift';
 // An explicit configuration row is already materialized as a complete choice.
 // Only fresh avatar clicks start again from the role's ordinary default.
 if(preserveConfiguration)context={...context,mode};
 else{
  const combo=mode==='rift'?currentCombo(slots,context.id,context.role,data.catalogInfo?.status,null,activeCreativePlan,{patch:data.patch,catalogChoice:saved.draft?.catalogChoice}):null;
  context={...creativeComboContext(combo),...context,mode};
  const prior=recallPreparation(preparations,guideSelection,context);
  if(prior&&prior.coreAuto!==true&&context.coreAuto===true&&!context.coreId){delete context.coreAuto;delete context.coreIndex;}
  context=heroClickSelection(data,{...(prior||rememberedPreparation(context)),...context});
 }
 if(!client.connected&&context.mode==='rift'&&context.readOnly!==true){
  const bound=slots.some(slot=>Number.isInteger(slot.clientCellId)&&(slot.role===context.role||slot.champion===context.id));
  if(!bound){slots=selectManualChampion(slots,context.role,context.id);soloRole=context.role;lastTaskSelection=context;persist();}
 }
 const selection={...context,...localConfigurationPreview(context,client,taskOwnRole())};
 let reviewStamp=selectionReviewStamp(selection,saved,{includeSource:false});
 const sourceGuardStamp=selectionReviewStamp(selection,saved,{includeSource:false});
 if(action.readOnly)selection.readOnly=true;
 if(action.prepare){if(saved.draft)delete saved.draft.preselection;selection.readOnly=false;lastTaskSelection=selection;draftComparing=!localPickLocked(client.session);positionClaim=null;}
 if(action.prepare&&!localPickLocked(client.session)){
  clickedHeroPreparation={selection,build:getBuild(champ(selection.id),selection.role,data,selection)};
  if(!preserveConfiguration){companionPreview=null;companionTab='recommend';closeOverlay();}
  render();
  let sourceReloaded=false;
  try{
   return await prepareHeroWithSource({preselected,build:clickedHeroPreparation.build,canRefresh:typeof api.refreshBuild==='function',
    apply:hoverOnly=>{if(reviewStamp!==selectionReviewStamp(selection,saved,{includeSource:false})||pendingReviewChanged(selection))throw Error('组合或资料复核状态已变化，请重新选择配置');clickedHeroPreparation={selection,build:getBuild(champ(selection.id),selection.role,data,selection)};const checked=expected?{...expected,planId:activeCreativePlan?.id||'',...(sourceReloaded?{fingerprint:clientPreparationPlan(data,clickedHeroPreparation)?.fingerprint}:{})}:null;return useClientPreparation({dataset:{preparationView:'clicked'}},true,checked,hoverOnly);},
    refresh:async()=>{clientPreparing=true;render();try{const reference=await refreshConfiguration(selection.id,selection.role,mode,true);if(sourceGuardStamp!==selectionReviewStamp(selection,saved,{includeSource:false})||pendingReviewChanged(selection))throw Error('组合或资料复核状态已变化，请重新选择配置');sourceReloaded=!!reference;if(reference)reviewStamp=selectionReviewStamp(selection,saved,{includeSource:false});return reference;}finally{clientPreparing=false;render();}},
    operationSnapshot:()=>{const context=runeWriteContext(client);return JSON.stringify([preparationGameId(client),context.phase,context.cellId,context.assignedPosition,client.game?.queueId,data.patch,data.buildSource,activeCreativePlan?.id||'',selectionReviewStamp(selection,saved,{includeSource:false}),buildChoiceKey(validatePreparation(preparations.recall(selection)||selection))]);},
    isSelectedHero:()=>{const own=client.session?.myTeam?.find(player=>player.cellId===client.session.localPlayerCellId);return Number(own?.championId||own?.championPickIntent)===Number(champ(selection.id)?.key);},
    snapshot:()=>{const context=runeWriteContext(client);return JSON.stringify([preparationGameId(client),context.phase,context.cellId,context.assignedPosition,client.game?.queueId,data.patch,data.buildSource,activeCreativePlan?.id||'',selectionReviewStamp(selection,saved,{includeSource:false}),buildChoiceKey(preparations.recall(selection)||selection)]);},
    rebuild:()=>getBuild(champ(selection.id),selection.role,data,selection)});
  }finally{clickedHeroPreparation=null;}
 }
 if(preserveConfiguration){render();if(buildView)renderBuild();}
 else if(windowLayout.docked){companionPreview=selection;companionTab='plan';companionScroll.delete('plan');closeOverlay();render();}
 else{showBuild(context.id,context.role,context.mode||'rift',{...selection,quickConfiguration:true});}
 if(action.prepare)return useClientPreparation({dataset:{preparationView:windowLayout.docked?'companion':'build'}},true,expected?{...expected,planId:activeCreativePlan?.id||''}:null);
}
function refreshClickedResult(result,input,current,previousSlots){
 const preferences=value=>recommendationKey({...value,slots:[],clientSession:null,fitSlots:[],fitSession:null,soloChampion:null,publicBans:[],eligibleByRole:{},confirmedPick:null,enemy:[],visibleEnemies:[],publicPicks:[]});
 if(preferences(input)!==preferences(current))return null;
 const members=result.creativePlan?.members||resultCreativePlan(result)?.members||[],targets=new Set([...(result.targets||[]),...members.map(m=>m.role),...result.slots.filter(s=>input.scope==='solo'?s.role===input.soloRole:input.scope==='bot'?['bottom','support'].includes(s.role):s.party).map(s=>s.role)]);
 const publicPick=slot=>Number.isInteger(slot.clientCellId)&&client.session?.myTeam.some(p=>p.cellId===slot.clientCellId&&Number(p.championId)===champ(slot.champion)?.key);
 for(const slot of slots){const before=previousSlots.find(s=>s.role===slot.role);if(!before||slot.party!==before.party)return null;if((slot.champion!==before.champion||slot.locked!==before.locked||slot.manualPosition!==before.manualPosition)&&!publicPick(slot))return null;}
 const next=result.slots.map(slot=>{
  const canonical=slots.find(s=>s.role===slot.role),live=current.slots.find(s=>s.role===slot.role);
  if(!targets.has(slot.role))return {...canonical};
  const assigned=client.session?.myTeam.find(p=>Number(p.championId)>0&&(manualPlayerSlot(slots,p.cellId)?.role||CLIENT_POSITION_ROLES[String(p.assignedPosition||'').toUpperCase()])===slot.role);
  if(assigned&&Number(assigned.championId)!==champ(slot.champion)?.key)return null;
  if(live?.champion&&live.champion!==slot.champion&&(publicPick(canonical)||live.publicIntent))return null;
  if(slot.champion&&(current.publicBans.includes(slot.champion)||current.enemy.includes(slot.champion)||current.publicPicks.includes(slot.champion)||Array.isArray(current.eligibleByRole[slot.role])&&!current.eligibleByRole[slot.role].includes(slot.champion)))return null;
  return publicPick(canonical)?{...canonical}:{...slot};
 });
 if(next.some(s=>!s)||new Set(next.filter(s=>s.champion).map(s=>s.champion)).size!==next.filter(s=>s.champion).length)return null;
 return {...result,slots:next};
}
function assertLoadedChoiceResult(result){
 const choice=saved.draft?.catalogChoice;
 if(!choice||result.targets?.length||!data.patch||!data.catalogInfo?.status?.[choice.id])return;
 const selected=currentCombo(slots,null,null,data.catalogInfo?.status,null,null,{patch:data.patch,catalogChoice:choice});
 const shown=result.creativePlan?.curated?.id||result.trio?.id||result.duo?.id||null;
 if(selected&&catalogChoiceMatches(choice,selected,slots)&&shown!==choice.id)throw Error('当前已载入另一套组合；请先确认组合范围或重新选择，再采用这套方案。');
}
async function adoptResult(index,fromClick=false){
 let result=results[index];const signature=resultsSignature,input=recommendationInput(),previousSlots=structuredClone(slots),clickGame=preparationGameId(client),clickCell=client.session?.localPlayerCellId,clickMode=client.mode?.id,clickRole=taskOwnRole(),inSelection=client.connected&&client.phase==='ChampSelect';if(!result||signature!==recommendationKey(input))throw Error('推荐条件已变化，请重新推荐');
 if(clientPreparing||runeApplying||candidatePreparing&&!fromClick)throw Error('当前配置进行中，请等待完成后换方案');
 if(!fromClick&&client.connected&&client.phase==='ChampSelect'){await sync(false,{fresh:true});if(!client.connected||client.phase!=='ChampSelect'||!client.session)throw Error('无法确认本局选人，请重新连接后采用方案');}
 const current=recommendationInput(),withoutEligibility=value=>recommendationKey({...value,eligibleByRole:{},confirmedPick:null});
 const learnedEligibility=!Object.keys(input.eligibleByRole).length&&Object.keys(current.eligibleByRole).length&&withoutEligibility(input)===withoutEligibility(current)&&result.slots.every(s=>!s.champion||!Array.isArray(current.eligibleByRole[s.role])||current.eligibleByRole[s.role].includes(s.champion));
 if(inSelection&&(clickGame!==preparationGameId(client)||clickCell!==client.session?.localPlayerCellId||clickMode!==client.mode?.id||clickRole!==taskOwnRole()))throw Error('候选或选人已变化，尚未采用；请重新选择');
 if(!learnedEligibility&&(results[index]!==result||resultsSignature!==signature||signature!==recommendationKey(current))){const refreshed=inSelection&&refreshClickedResult(result,input,current,previousSlots);if(!refreshed)throw Error('候选或选人已变化，尚未采用；请重新选择');result=refreshed;}
 assertLoadedChoiceResult(result);
 const targetRoles=new Set(result.targets),adoptedHeroes=new Set(result.slots.filter(s=>targetRoles.has(s.role)).map(s=>s.champion).filter(Boolean));
 if(slots.some(s=>!targetRoles.has(s.role)&&adoptedHeroes.has(s.champion)&&(Number.isInteger(s.clientCellId)||s.manualPosition)))throw Error('英雄已有客户端位置，请重新同步后选择');
 // Scoring may omit unconfirmed allies. Keep those plans unless this explicit
 // adoption moves the same unbound hero to one of the chosen target lanes.
 const nextSlots=slots.map(slot=>{
  if(!targetRoles.has(slot.role)){if(!adoptedHeroes.has(slot.champion))return slot;const {automaticPosition,publicIntent,...rest}=slot;return {...rest,champion:null,locked:false};}
  const s=structuredClone(result.slots.find(next=>next.role===slot.role)),intent=s.publicIntent;delete s.publicIntent;if(intent){delete s.clientCellId;delete s.manualPosition;}
  return {...s,locked:!!s.champion&&!intent,...(s.champion&&!Number.isInteger(s.clientCellId)&&!s.manualPosition?{automaticPosition:true}:{})};
 });
 const nextPlan=resultCreativePlan(result);
 preservePlayerPosition();
 activeCreativePlan=nextPlan;if(saved.draft)delete saved.draft.catalogChoice;lastTaskSelection=null;creativePlanNotice='';cancelRecommendation();if(scope==='solo')soloRole=result.targets[0]||soloRole;
 slots=nextSlots;
 closeOverlay();draftComparing=false;companionPreview=null;companionTab='recommend';
 // A clicked hero is independently checked by the client write service.
 // Save the proposed lineup in parallel so disk/room/status work cannot delay it.
 const saving=persist({throwOnError:!fromClick});if(!fromClick)await saving;results=[result];resultsSignature=recommendationKey(recommendationInput());render();
 return result;
}
async function prepareCandidate(el){
 if(!champ(el.dataset.id))throw Error('英雄资料已变化');
 const action=memberHeroAction(el.dataset.id,el.dataset.role);
 if(action.blocked)throw Error('英雄已锁定，不能选择其他英雄；仍可查看配置');
 // An avatar is a hero choice, not adoption of every member in its old row.
 // The write service verifies live availability even if recommendations moved.
 return prepareHeroClick({id:el.dataset.id,role:el.dataset.role,mode:'rift',...(action.readOnly?{readOnly:true}:{})});
}

function readOnlyPreparation(view,plan){return !!plan&&(configurationReadOnly(plan.selection,client,taskOwnRole())||view==='build'&&buildView?.readOnly||view==='companion'&&companionPreview?.readOnly);}
function clientControls(plan,view){if(readOnlyPreparation(view,plan))return taskOwnRole()?'<p class="callout">队友配置仅供查看。</p>':button('task-members','确认本人位置','','small');return clientPreparationControls({data,plan,client,view,available:!!api.prepareSelection,pending:clientPreparing||runeApplying||!!itemSetPending,statuses:clientPreparationStatuses});}
function renderRoom(){
 return `<section class="room-workspace"><header class="room-workspace-heading actions-only">${button('room-to-draft','返回选阵容','','small')}</header>${roomError?`<p class="callout warning" role="alert">${e(roomError)}</p>`:''}${roomPanelHTML()}</section>`;
}
function selectedClientPreparation(view){if(view==='clicked')return clickedHeroPreparation;if(view==='incoming-room'){const member=room?.members.find(m=>m.nick===clickedRoomPlan?.member),config=member?.share?.configurations?.find(c=>c.champion===clickedRoomPlan.id&&c.role===clickedRoomPlan.role);return config?roomClientPlan(config,data,member.share.strategy,{localStrategy:captureRoomStrategy(slots,data,activeCreativePlan,config.mode,saved.draft?.catalogChoice)}):null;}return view==='task'?ownTaskPreparation():view==='room'?roomOwnPreparation():view==='companion'?companionPreparation():view==='build'&&buildView?{selection:buildSelection(),build:buildView.build}:null;}
function champSelectNoticePayload(heroId,build){
 const c=champ(heroId),primaryTree=data.runes?.find(t=>t.id===build?.runePage?.primaryStyleId),subTree=data.runes?.find(t=>t.id===build?.runePage?.subStyleId),keystoneId=build?.runePage?.selectedPerkIds?.[0],keystone=primaryTree?.slots?.[0]?.runes?.find(r=>r.id===keystoneId);
 return {championId:Number(c?.key),championName:c?.name||heroId,primaryStyleName:primaryTree?.name||'',subStyleName:subTree?.name||'',keystoneName:keystone?.name||build?.selectedRune?.name||'',firstSkill:build?.first?.[0]||'',priority:build?.priority||'',attributePriority:attributeReference(build?.attributePlan,build?.dataPatch),mode:build?.mode||'rift'};
}
function returnToTeamAfterPreparation(selection,force=false){
 if(selection?.mode==='hex')return;
 if(companionTab!=='recommend'&&companionTab!=='plan')return;
 if(client.connected&&client.phase==='ChampSelect'&&!localPickLocked(client.session))return;
 const current=companionPreparation()?.selection;
 if(windowLayout.docked&&(force||['id','role','mode'].every(field=>current?.[field]===selection[field]))){companionPreview=null;companionTab='plan';companionScroll.delete('plan');}
}
async function useClientPreparation(el,directClick=false,expected=null,preselectOnly=false){
 if(pendingBuildSourceEpoch!==null)throw Error('配置来源正在切换，请稍后再应用');
 if(!api.prepareSelection)throw Error('客户端配置请在桌面版使用');
 const hexClick=directClick&&selectedClientPreparation(el.dataset.preparationView)?.selection.mode==='hex';
 if(hexClick)return useHexQuickSelection(selectedClientPreparation(el.dataset.preparationView));
 if(clientPreparing||runeApplying||itemSetPending)throw Error('当前配置正在处理，请等待完成');
 const view=el.dataset.preparationView,plan=selectedClientPreparation(view),prepared=clientPreparationPlan(data,plan);
 if(readOnlyPreparation(view,plan))throw Error(taskOwnRole()?'当前是只读配置，请回到本人的准备操作':'请先确认本人位置，再预选并配置');
 if(expected&&(!plan||['id','role','mode'].some(k=>plan.selection[k]!==expected[k])||expected.planId!==(activeCreativePlan?.id||'')||prepared?.fingerprint!==expected.fingerprint))throw Error('本人位置或点击的方案已变化，尚未操作；请重新选择');
 if(!prepared||!directClick&&(el.dataset.plan!==[plan.selection.id,plan.selection.role,plan.selection.mode].join(':')||el.closest('[data-client-preparation-fingerprint]')?.dataset.clientPreparationFingerprint!==prepared.fingerprint))throw Error('页面方案已变化，请核对后重新点击');
 const clickedContext=runeWriteContext(client),gameId=preparationGameId(client),key=clientPreparationKey(client,prepared),selection=structuredClone(plan.selection),clickedPlanId=activeCreativePlan?.id||'',clickedManualRole=ownManualRole();
 const targetKey=Number(data.champions.find(c=>c.id===selection.id)?.key);
 const sameClickContext=(actual,before)=>{
  if(JSON.stringify(actual)===JSON.stringify(before))return true;
  if(!targetKey||actual.phase!==before.phase||actual.gameId!==before.gameId||actual.cellId!==before.cellId||actual.assignedPosition!==before.assignedPosition)return false;
  const matches=ctx=>ctx.championId===targetKey||ctx.championId===0&&ctx.championPickIntent===targetKey;
  return matches(before)&&matches(actual);
 };
 const reviewStamp=selectionReviewStamp(selection,saved,{includeSource:false});
 const snapshotView=view==='build'&&buildView?.snapshotPreview?buildView:null,snapshotRevision=snapshotView?preparations.revision(selection):0,snapshotBefore=snapshotView?preparations.recall(selection):null;
 const snapshotChanged=()=>!!snapshotView&&(buildView!==snapshotView||!snapshotView.snapshotPreview||snapshotView.savedSnapshotConflict||buildChoiceKey(buildSelection())!==buildChoiceKey(selection)||preparations.revision(selection)!==snapshotRevision);
 const snapshotConflict=()=>{toast('客户端可能已执行部分或全部操作；配置或页面已变化，新准备已保留，请核对客户端并重新应用',true);};
 const positionChanged=()=>{if(ownManualRole()===clickedManualRole)return false;toast('位置已变化，已完成的配置步骤保留，请核对当前分路');return true;};
 let clientResult=null,clientDispatched=false;
 preparationTarget=selection;
  clientPreparing=true;preparationPendingKey=key;clientPreparationStatuses.delete(key);render();if(buildView)renderBuild();
 try{
  // Explicit avatar clicks dispatch the captured plan immediately. The main
  // service re-reads game, own action and eligibility before any client write;
  // a full UI sync (history, room, guide and disk saves) is not that guard.
  if(!directClick){
   await sync(false,{fresh:true});
   const current=clientPreparationPlan(data,selectedClientPreparation(view));
   if(!current||current.fingerprint!==prepared.fingerprint||preparationGameId(client)!==gameId||!sameClickContext(runeWriteContext(client),clickedContext))throw Error('选人或方案已变化，尚未操作；请重新核对');
   await persist({throwOnError:true});
  }
  if(snapshotChanged())throw Error('收藏预览或准备已变化，尚未操作；请重新核对');
  const dispatchPlan=selectedClientPreparation(view),dispatch=clientPreparationPlan(data,dispatchPlan),dispatchContext=runeWriteContext(client);
  if(!dispatch||dispatch.fingerprint!==prepared.fingerprint||readOnlyPreparation(view,dispatchPlan)||preparationGameId(client)!==gameId||!sameClickContext(dispatchContext,clickedContext)||reviewStamp!==selectionReviewStamp(selection,saved,{includeSource:false})||pendingReviewChanged(selection)||expected&&expected.planId!==(activeCreativePlan?.id||''))throw Error('本人位置、选人或方案已变化，尚未操作；请重新核对');
  if(directClick&&!memberHeroAction(selection.id,selection.role).prepare)throw Error('当前英雄或位置已由队友选择，请查看队友配置或选择另一位');
  const choiceRevision=preparations.revision(selection),notice=saved.preferences.chatNotice===true?champSelectNoticePayload(selection.id,dispatchPlan.build):null;clientDispatched=true;const result=clientResult=await api.prepareSelection({...prepared.value,selection,reviewStamp,buildSource:data.buildSource,sourceEpoch:++buildSourceEpoch,sessionGameId:gameId,context:dispatchContext,notice,...(directClick?{waitForLock:true}:{}),...(snapshotView?{expectedPreparation:snapshotBefore}:{}),...(preselectOnly?{preselectOnly:true}:{})});
  await guideSyncChain;
  await sync(false,{fresh:true});
  if(!client.connected||client.phase!=='ChampSelect'||preparationGameId(client)!==gameId||client.session?.localPlayerCellId!==clickedContext.cellId){
   toast('选人已结束或进入新局，请按当前英雄重新选择配置');return result;
  }
  if(!result.preparationRevision||result.preparationRevision>=preparationRevision)clientPreparationStatuses.set(key,result);
  if(result.steps?.runes?.status==='done')runeAppliedKeys.clear();
  if(positionChanged())return result;
  if(snapshotChanged()){snapshotConflict();return result;}
  if(snapshotView&&!result.complete){toast('客户端操作未全部完成；收藏快照未写入本机准备，请核对操作结果',true);return result;}
  if(result.steps?.hover?.status==='done'&&preparationGameId(client)===gameId&&selection.mode==='rift'){
   const own=client.session?.myTeam?.find(p=>p.cellId===client.session.localPlayerCellId),id=champ(selection.id)?.key,target=slots.find(s=>s.role===selection.role);
   if(target&&(!Number.isInteger(target.clientCellId)||target.clientCellId===own?.cellId)&&(own?.championId||own?.championPickIntent)===id){
    if(target.champion!==selection.id)slots=slots.map(s=>{
     if(s===target)return {role:s.role,party:s.party,...(s.partyManual?{partyManual:true}:{}),champion:selection.id,locked:true,automaticPosition:true};
     if(s.champion!==selection.id||Number.isInteger(s.clientCellId)&&s.clientCellId!==own?.cellId)return s;
     return {role:s.role,party:s.party,...(s.partyManual?{partyManual:true}:{}),champion:null,locked:false};
    });
    reconcileCreativePlan();if(!snapshotView)lastTaskSelection=selection;
   }
  }
  // Show what this click actually applied. Only an edit made after dispatch
  // may supersede it; an older saved choice must not undo a fresh default.
  const latestSelection=snapshotView||preparations.revision(selection)===choiceRevision?selection:preparations.recall(selection)||selection;
  if(snapshotView)preparations.remember(latestSelection);else rememberPreparation(latestSelection);const acceptedRevision=snapshotView?preparations.revision(selection):0;
  const changedAfterAccept=()=>!!snapshotView&&(buildView!==snapshotView||!snapshotView.snapshotPreview||snapshotView.savedSnapshotConflict||buildChoiceKey(buildSelection())!==buildChoiceKey(selection)||preparations.revision(selection)!==acceptedRevision);
  await persist({throwOnError:true,...(snapshotView?{preparationGuard:{selection,expected:snapshotBefore}}:{})});if(positionChanged())return result;if(changedAfterAccept()){snapshotConflict();return result;}syncPreparedGuide(latestSelection,snapshotView?()=>!changedAfterAccept():null);await guideSyncChain;if(changedAfterAccept()){snapshotConflict();return result;}await sync(false,{fresh:true});if(positionChanged())return result;if(changedAfterAccept()){snapshotConflict();return result;}scheduleRoomPublish();
  // The fresh read above observes 0 -> hover and may reset the old intent.
  // Carry the clicked configuration only after that transition was observed.
  const intent=currentPickIntent();
  if(preparationGameId(client)===gameId&&clickedPlanId===(activeCreativePlan?.id||'')&&intent&&['id','role','mode'].every(field=>intent.selection[field]===selection[field]))rememberIntentPreparation(preparations.recall(selection)||latestSelection);
  const own=client.session?.myTeam?.find(p=>p.cellId===client.session.localPlayerCellId),target=data.champions.find(c=>c.id===selection.id)?.key;
  if(result.steps?.runes?.status==='done'&&client.connected&&client.phase==='ChampSelect'&&client.mode?.id==='rift'&&preparationGameId(client)===gameId&&(own?.championId||own?.championPickIntent)===target)runeAppliedKeys.confirm(runeAppliedKeys.begin(runeApplicationKey(selection.id,selection.role,prepared.value.page)));
  if(result.steps?.hover?.status==='done'&&preparationGameId(client)===gameId&&(own?.championId||own?.championPickIntent)===target){lastTaskSelection=selection;returnToTeamAfterPreparation(selection,true);}
  const appliedLocked=result.steps?.hover?.locked===true||localPickLocked(client.session)&&own?.championId===target;
  toast(selection.mode==='hex'?'已切换英雄':preselectOnly?'只换了英雄，符文/召唤师技能/装备稍后需手动补应用':result.complete?(appliedLocked?'配置已应用':'预选与配置已完成，锁定请在客户端确认'):'部分步骤未完成，请查看操作结果',!result.complete);return result;
 }catch(error){let message=String(error.message||'操作未完成').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,'');if(snapshotView&&clientDispatched&&(clientResult||!/尚未操作/.test(message)))message='客户端可能已执行部分或全部操作，请核对客户端；'+message;const completed=clientPreparationStatuses.get(key);clientPreparationStatuses.set(key,completed?{...completed,followUpError:message}:{message});throw Error(message);}
 finally{clientPreparing=false;preparationTarget=null;preparationPendingKey='';while(clientPreparationStatuses.size>30)clientPreparationStatuses.delete(clientPreparationStatuses.keys().next().value);render();if(buildView)renderBuild();}
}
async function useHexQuickSelection(plan){
 if(!api.prepareSelection)throw Error('客户端配置请在桌面版使用');
 const prepared=clientPreparationPlan(data,plan);
 if(!prepared?.hexHover||!memberHeroAction(plan.selection.id,plan.selection.role).prepare)throw Error('这个英雄当前不能切换');
 const context=runeWriteContext(client),gameId=preparationGameId(client),revision=++hexQuickSelectionRevision;
 let result;
 try{result=await api.prepareSelection({...prepared.value,sessionGameId:gameId,context});}
 catch(error){if(revision!==hexQuickSelectionRevision)return {complete:false,superseded:true};throw error;}
 if(revision!==hexQuickSelectionRevision||result.superseded)return result;
 await sync(false,{fresh:true});
 if(revision!==hexQuickSelectionRevision||preparationGameId(client)!==gameId||client.session?.localPlayerCellId!==context.cellId||client.mode?.id!=='hex'||client.phase!=='ChampSelect')return result;
 const own=client.session?.myTeam?.find(p=>p.cellId===context.cellId),target=champ(plan.selection.id)?.key;
 const complete=result.complete===true&&own?.championId===target;
 toast(complete?'已切换英雄':result.steps?.hover?.message||'客户端未确认切换，请重试',!complete);render();
 return result;
}
async function claimPosition(role){
 if(pendingBuildSourceEpoch!==null)throw Error('配置来源正在切换，请稍后再选择位置');
 if(!role)return;
 if(!api.prepareSelection)throw Error('预选英雄请在桌面版使用');
 if(clientPreparing||runeApplying||itemSetPending)throw Error('当前配置正在处理，请完成后再选择位置');
 const clickedGame=preparationGameId(client),clickedCell=client.session?.localPlayerCellId;
 const previousTarget=preparationTarget;preparationTarget=null;clientPreparing=true;render();
 try{await sync(false,{fresh:true});
 if(client.connected&&pregamePhase(client.phase)){await stagePregameIntent({role});return;}
 if(clickedGame&&clickedGame!==preparationGameId(client)||Number.isInteger(clickedCell)&&clickedCell!==client.session?.localPlayerCellId)throw Error('选人会话已变化，请重新选择位置');
 const choice=roleClaimChoice(client,role,data.champions,data),id=choice.champion;if(!id)throw Error(choice.reason);
 if(taskOwnRole()!==role)throw Error('位置已变化，请重新选择');
 const context=runeWriteContext(client),gameId=preparationGameId(client),cellId=client.session?.localPlayerCellId;
 const selection={id,role,mode:'rift'},prepared=clientPreparationPlan(data,{selection,build:getBuild(champ(id),role,data,selection)});
 if(!prepared)throw Error('占位英雄资料暂不可用，请直接选择英雄');
 if(slots.some(s=>s.role!==role&&s.champion===id&&(Number.isInteger(s.clientCellId)||s.manualPosition)))throw Error('占位英雄已有手动位置，请直接选择其他英雄');
 preparationTarget=selection;
 positionClaim={gameId,cellId,championId:champ(id).key,role,pending:true};draftComparing=true;companionTab='recommend';companionPreview=null;lastTaskSelection=null;
 const result=await api.prepareSelection({...prepared.value,selection,buildSource:data.buildSource,sourceEpoch:++buildSourceEpoch,sessionGameId:gameId,context,claimPosition:true});
 if(result.steps?.hover?.status!=='done')throw Error(result.steps?.hover?.message||'预选未完成');
 positionClaim={gameId,cellId,championId:champ(id).key,role,pending:false};
 if(saved.draft?.preselection)saved.draft.preselection={...saved.draft.preselection,role,champion:id};
 await sync(false,{fresh:true});
 const own=client.session?.myTeam?.find(p=>p.cellId===cellId);
 if(!client.connected||client.phase!=='ChampSelect'||preparationGameId(client)!==gameId||client.session?.localPlayerCellId!==cellId||taskOwnRole()!==role)throw Error('选人或位置已变化，请查看当前配置');
 if((own?.championId||own?.championPickIntent)===champ(id).key){
  slots=slots.map(s=>{
   if(s.role===role)return {...s,champion:id,locked:!!own.championId,automaticPosition:true};
   if(s.champion!==id||Number.isInteger(s.clientCellId)||s.manualPosition)return s;
   const {automaticPosition,publicIntent,...rest}=s;return {...rest,champion:null,locked:false};
  });
  reconcileCreativePlan();await persist({derived:true,throwOnError:true});scheduleRoomPublish();
 }
 companionTab=localPickLocked(client.session)?'plan':'recommend';draftComparing=!localPickLocked(client.session);companionPreview=null;creativePlanNotice='';toast('已预选'+champ(id).name+'占位，继续选择阵容');
 }finally{if(positionClaim?.pending)positionClaim=null;clientPreparing=false;preparationTarget=previousTarget;render();queueCompanionRecommendation();}
}
function displayedPreselection(){
 if(client.connected)return saved.draft?.preselection;
 const slot=slots.find(value=>value.role===taskOwnRole()&&value.champion&&!Number.isInteger(value.clientCellId));
 return slot?{role:slot.role,champion:slot.champion,kind:'hero'}:null;
}
async function cancelPregameHero(){
 pregameIntentRevision++;
 if(!client.connected){
  const role=taskOwnRole(),slot=slots.find(slot=>slot.role===role);
  if(slot?.champion){guardClientSlot(slot);slots=slots.map(value=>value===slot?{...value,champion:null,locked:false}:value);lastTaskSelection=null;companionPreview=null;closeOverlay();invalidate();}
  return;
 }
 const champion=saved.draft?.preselection?.champion;if(!champion){closeOverlay();return;}
 if(!api.cancelPreselection)throw Error('大厅预选请在桌面版使用');
 await saveChain;
 // Keep the clicked hero bound to this request while the save queue drains.
 const response=await api.cancelPreselection({champion});
 if(response?.state)acceptSavedState(response.state,response.revision||stateRevision);
 closeOverlay();companionPreview=null;render();queueCompanionRecommendation();
}
let pregameIntentRevision=0,pregameIntentFlight=null;
async function stagePregameIntent(change={}){
 if(pendingBuildSourceEpoch!==null)throw Error('配置来源正在切换，请稍后再设置预选');
 if(rankedDraftPolicy(client).ranked)throw Error("排位请直接在客户端选人");
 if(!api.stageSelection)throw Error('大厅预选请在桌面版使用');
 const revision=++pregameIntentRevision,previous=pregameIntentFlight,layer=overlay.firstElementChild,page=route,docked=windowLayout.docked,tab=companionTab,lobby=pregameLobbyContext(client);
 const ownsView=()=>overlay.firstElementChild===layer&&route===page&&windowLayout.docked===docked&&(!docked||companionTab===tab);
 let older=null;
 const retained=pregameHeroRoleChange(change,saved.draft?.preselection,client),retainedEpoch=buildSourceEpoch;
 const assertRetained=()=>{const intent=saved.draft?.preselection,known=older?.revision===stateRevision&&canonicalJSON(older.state?.draft?.preselection)===canonicalJSON(intent)&&intent?.kind==='hero'&&!intent.attemptedGameId&&intent.champion===retained?.champion&&pregameLobbyContext(client)===retained?.context;if(retained&&(buildSourceEpoch!==retainedEpoch||pregameHeroRoleChange(change,intent,client)?.stamp!==retained.stamp&&!known))throw Error('预选英雄或组队已变化，请按当前界面重新选择分路');};
 const role=change.role??(saved.draft?.preselection?.role||''),champion=retained?.champion??(Object.hasOwn(change,'champion')?change.champion:null),kind=champion?'hero':'position';
 await sync(false,{fresh:true});
 if(revision!==pregameIntentRevision)return;
 older=previous?await previous.catch(()=>null):null;
 if(revision!==pregameIntentRevision)return;
 assertRetained();
 if(change.reviewStamp&&(change.reviewStamp!==selectionReviewStamp(change.selection)||pendingReviewChanged(change.selection)))throw Error('组合或资料复核状态已变化，请重新选择配置');
 // The phase may advance while a visible lobby control is being clicked.
 // Honor that explicit action using the current session, not the old screen.
 if(client.connected&&client.phase==='ChampSelect'){
  if(Object.hasOwn(change,'champion')&&champion){await prepareHeroClick({id:champion,role:role||taskOwnRole()||profile(champ(champion)).roles[0],mode:'rift'});return;}
  setCompanionRole(role);if(role&&!localPickLocked(client.session))await claimPosition(role);return;
 }
 await saveChain;if(revision!==pregameIntentRevision)return;assertRetained();
 const selection=retained?heroClickSelection(data,{id:champion,role,mode:'rift'}):null;
 const request=selection?{selection,selectionFields:[...CONFIGURATION_FIELDS],reviewStamp:selectionReviewStamp(selection)}:change;
 if(request.reviewStamp&&(request.reviewStamp!==selectionReviewStamp(request.selection)||pendingReviewChanged(request.selection)))throw Error('组合或资料复核状态已变化，请重新选择配置');const sourceEpoch=++buildSourceEpoch,ownsReply=()=>revision===pregameIntentRevision&&buildSourceEpoch===sourceEpoch&&pregameLobbyContext(client)===lobby&&ownsView();
 const pending=api.stageSelection({role,champion,kind,buildSource:data.buildSource,sourceEpoch,...(request.selection?{selection:request.selection}:{}),...(request.selectionFields?{selectionFields:request.selectionFields}:{}),...(request.reviewStamp?{reviewStamp:request.reviewStamp}:{}),...(request.catalogChoiceToken?{catalogChoiceToken:request.catalogChoiceToken}:{})});pregameIntentFlight=pending;
 let response;try{response=await pending;}catch(error){if(!ownsReply())return;throw error;}
 if(!ownsReply()||response?.revision&&response.revision<stateRevision)return;
 if(response?.state)acceptSavedState(response.state,response.revision||stateRevision);
 if(kind==='hero'){companionPreview=null;companionTab='recommend';closeOverlay();render();}
 queueCompanionRecommendation();
}
function setCompanionRole(role){
 if(clientPreparing||runeApplying||itemSetPending)throw Error('配置应用中，完成后可换位');
 if(role&&!ROLES.some(r=>r.id===role))throw Error('请确认方案位置');
 const previousRole=taskOwnRole();
 const cellId=client.session?.localPlayerCellId;
 const own=currentPlayerSelection(client.session,data.champions,slots),slot=own&&slots.find(s=>s.champion===own.id);
 let followsPlayer=Number.isInteger(cellId)&&slot?.clientCellId===cellId;
 if(role&&own){
  if(slot&&slot.role!==role){
   const next=moveChampion(slots,slot.role,role);
   if(globalThis.localStorage)migrateBpPrivateSlots(slots,next);
   slots=next;
  }
  else if(slot&&Number.isInteger(cellId))slots=slots.map(s=>s===slot?{...s,clientCellId:cellId,manualPosition:true}:s);
  else if(!slot){const pick=unassigned.find(p=>p.champion===own.id);slots=assignClientChampion(slots,pick,role);}
 }else if(role&&Number.isInteger(cellId)){
  const target=slots.find(s=>s.role===role);if(Number.isInteger(target.clientCellId)&&target.clientCellId!==cellId)throw Error('这个位置已有其他玩家，请在阵容板交换位置');
  // Choosing who will play a proposed hero does not turn that proposal into
  // a public client pick. Keep the adopted lineup until the player chooses.
  const savedPosition=saved.draft?.playerPosition;
  const reservation=slots.find(s=>s.clientCellId===cellId)||(savedPosition?.cellId===cellId?slots.find(s=>s.role===savedPosition.role&&!Number.isInteger(s.clientCellId)):null);
  slots=slots.map(s=>{
   const owner=reservation?(s.role===role?reservation:s===reservation?target:null):null;
   const {partyManual,clientCellId,manualPosition,automaticPosition,publicIntent,...rest}=s;
   const next=owner?{...(s===reservation?rest:s),party:owner.party,...(owner.partyManual?{partyManual:true}:{})}:s;
   if(owner&&!owner.partyManual)delete next.partyManual;
   return s.role===role&&!s.champion?{...next,clientCellId:cellId,manualPosition:true}:next;
  });
  followsPlayer=!!reservation;
 }else if(!role&&Number.isInteger(cellId)){
  const merged=mergeClientSession(clearManualPlayerPosition(slots,cellId),client.session,data.champions,clientSyncOptions());slots=merged.slots;unassigned=merged.unassigned;
 }
 // Bound players carry their range ownership through moveChampion. Moving
 // the mark again would undo an explicit exclusion or steal a teammate's mark.
 if(role&&!followsPlayer)slots=movePartyMark(slots,role,previousRole);
 if(role&&Number.isInteger(cellId))saved.draft={...saved.draft,playerPosition:{role,cellId}};else if(saved.draft)delete saved.draft.playerPosition;
 soloRole=role||assignedPlayerRole()||'';companionPreview=null;pendingIntentPreparation=null;unassigned=unassignedPublicPicks(slots,client.session,data.champions);invalidate();
}
function changeConfigurationRole(el){
 const inBuild=overlay.contains(el)&&!!buildView,plan=inBuild?{selection:buildSelection(),build:buildView.build}:companionPreparation();
 if(!plan||el.dataset.plan!==[plan.selection.id,plan.selection.role,plan.selection.mode].join(':'))throw Error('英雄已变化，请重新选择分路');
 assertConfigurationEditable(plan.selection);
 if(clientPreparing||runeApplying||itemSetPending)throw Error('正在应用配置，请稍候');
 if(!ROLES.some(role=>role.id===el.value))throw Error('请确认配置分路');
 if(el.value===plan.selection.role)return;
 // Browse the new lane as a complete setup. The dropdown must not move
 // roster members, resize our group or apply any client configuration.
 const {id,mode}=plan.selection,role=el.value,combo=mode==='rift'?currentCombo(slots,id,role,data.catalogInfo?.status,null,activeCreativePlan,{patch:data.patch,catalogChoice:saved.draft?.catalogChoice}):null;
 const context={id,role,mode,...creativeComboContext(combo)};
 const selection=heroClickSelection(data,{...rememberedPreparation(context),...context});
 if(inBuild)showBuild(id,role,mode,{...selection,quickConfiguration:true});
 else{companionPreview=selection;companionTab='plan';render();}
}
function preservePlayerPosition(){const manual=manualPlayerSlot(slots,client.session?.localPlayerCellId);if(manual)saved.draft={...saved.draft,playerPosition:{role:manual.role,cellId:manual.clientCellId}};}
async function loadCatalogCombo(combo,nextScope){
 if(client.connected&&client.phase==='ChampSelect'){await sync(false,{fresh:true});if(!client.connected||client.phase!=='ChampSelect'||!client.session)throw Error('无法确认本局选人，已保留阵容，请重新连接后载入组合');}
 const input=recommendationInput(),availability=localPickEligibility(client,slots,data.champions,{scope:nextScope,soloRole,playerPosition:saved.draft?.playerPosition}),publicCells=(client.connected&&client.phase==='ChampSelect'?client.session?.myTeam||[]:[]).map(p=>p.cellId).filter(Number.isInteger);
 const next=loadPersonalCombo(slots,combo,{publicBans:input.publicBans,enemy:input.enemy,eligibleByRole:availability.eligibleByRole,confirmedPick:availability.confirmedPick,publicPicks:input.publicPicks,publicCells});
 validateSlots(next,data.champions);const choice=catalogChoiceFor(combo,crypto.randomUUID());preservePlayerPosition();slots=next;activeCreativePlan=null;lastTaskSelection=null;pendingIntentPreparation=null;pendingIntentPlanId='';draftComparing=false;companionPreview=null;saved.draft={...saved.draft,catalogChoice:choice};closeOverlay();scope=nextScope;invalidate();toast('已载入我们的部分，队友位置保持原样');
}
function editCompanionPlan(el,field,value){
 const plan=companionPreparation();
 if(!plan||el.dataset.plan!==[plan.selection.id,plan.selection.role,plan.selection.mode].join(':'))throw Error('选人已变化，请核对当前方案');
 const selection=changeCompanionPlan(data,plan.selection,field,value);
 rememberFlashPreference(selection,field);
 rememberPreparation(selection);if(plan.intent)rememberIntentPreparation(selection);if(!plan.preview)syncPreparedGuide(selection);render();
}
function adoptDraftConfigurationAdvice(el){
 const drawer=overlay.contains(el),plan=drawer?{selection:buildSelection()}:companionPreparation();
 if(!plan||el.dataset.plan!==[plan.selection.id,plan.selection.role,plan.selection.mode].join(':'))throw Error('英雄或位置已变化，请查看最新建议');
 assertConfigurationEditable(plan.selection);
 const selection=adoptRankedConfigurationAdvice({client,data,enemyRoles:saved.draft?.enemyRoles,selection:plan.selection,token:el.dataset.token,kind:el.dataset.kind,id:el.dataset.id});
 if(drawer){for(const field of CONFIGURATION_FIELDS)delete buildView[field];Object.assign(buildView,selection);renderBuild();}
 else{rememberPreparation(selection);if(plan.intent)rememberIntentPreparation(selection);if(!plan.preview)syncPreparedGuide(selection);render();}
 toast('建议已采用，点击应用后写入客户端');
}
function chooseMatchupConfiguration(el,kind){
 const drawer=overlay.contains(el),plan=drawer?{selection:buildSelection()}:companionPreparation();
 if(!plan||el.dataset.plan!==[plan.selection.id,plan.selection.role,plan.selection.mode].join(':'))throw Error('英雄或位置已变化，请重新比较配置');
 assertConfigurationEditable(plan.selection);
 const selection=selectMatchupPreparation({data,selection:plan.selection,enemyIds:publicMatchupIds(),targetId:chosenMatchupOpponent(plan.selection)?.id,publicContext:matchupPreparationContext(),context:el.dataset.context,kind,id:el.dataset.id});
 if(drawer){for(const field of CONFIGURATION_FIELDS)delete buildView[field];Object.assign(buildView,selection);renderBuild();}
 else{rememberPreparation(selection);if(plan.intent)rememberIntentPreparation(selection);if(!plan.preview)syncPreparedGuide(selection);render();}
 toast(kind==='rune'?'已选择完整符文，点击替换后写入客户端':kind==='skill'?'已选择加点参考，请在游戏内手动升级':'已选择核心路线，原后期计划已清除');
}
function currentPreparationHTML(){
 const p=myPreparation();if(!p)return '';
 const {own,build}=p,applied=runeAppliedKeys.has(runeApplicationKey(own.id,build.role,build.runePage));
 return `<section class="current-pick current-preparation" aria-label="我的自动准备"><div>${portrait(champ(own.id),'sm')}<span>你已选择 <b>${e(champ(own.id).name)}</b> · ${roleName(build.role)}${own.positionKnown?'':'（参考位置，可调整）'}</span></div><p><b>推荐出装</b> ${e(build.items.slice(0,3).map(i=>i.name).join(' → '))}</p><p><b>推荐符文</b> ${e(build.selectedRune?.name||'此模式不使用峡谷符文')} · ${applied?'本次已应用':'方案已选好'}</p><div class="current-preparation-actions">${button('my-build','查看 / 调整方案','arrow','small')}${build.runePage?button('my-runes',applied?'重新应用推荐符文':'替换为推荐符文','check','primary small',`data-id="${own.id}"`):''}</div><small>${saved.preferences.guideAutoShow!==false?'进入游戏后自动打开本局指引':'自动呼出已关闭，可手动打开指引'}${own.positionKnown?'':'；匹配未提供分路，请确认本局位置'}</small></section>`;
}
function draftTargetLabel(){const targets=draftTargets(slots,scope,soloRole);return targets.length?(scope==='solo'?'推荐我的英雄':'推荐'+targets.map(roleName).join(' / ')):'分析这套阵容';}
function restrictionSummary(){const p=saved.preferences,labels=[];if(p.poolMode!=='off')labels.push((p.poolMode==='only'?'仅用':'优先')+'全局英雄池 '+p.pool.length+' 位');for(const r of ROLES){const pool=p.rolePools[r.id];if(pool.mode!=='off')labels.push(r.name+(pool.mode==='only'?'仅用':'优先')+' '+pool.heroes.length+' 位');}if(p.play.difficulty==='easy')labels.push('操作轻松');if(p.play.unusual===false)labels.push('仅常规位置');if(p.play.meleeBottom===false)labels.push('下路不推荐近战');if(clientBans.length)labels.push('公开禁选 '+clientBans.length+' 位');if(unassigned.length)labels.push('待安排已选 '+unassigned.length+' 位');if(client.session?.allowDuplicatePicks===false&&enemy.length)labels.push('不可镜像 '+enemy.length+' 位');if(saved.excluded.length)labels.push('排除 '+saved.excluded.length+' 位');return labels.join(' · ')||'全部英雄 · 允许娱乐搭配';}
let bpSubstituteRequest=null;
const bpBoundAlternatives=new Map();
const bpPrivateSlotKey=(role,champion)=>'rift-buddy-bp-private-'+role+'-'+champion;
function migrateBpPrivateSlots(previous,next,removeMissing=false){
 const storage=globalThis.localStorage;
 for(const {role,champion} of previous||[]){
  if(!champion||next?.some(s=>s.role===role&&s.champion===champion))continue;
  const key=bpPrivateSlotKey(role,champion),flag=storage.getItem(key);
  if(!flag)continue;
  const moved=next?.find(s=>s.champion===champion);
  if(moved)storage.setItem(bpPrivateSlotKey(moved.role,champion),flag);
  if(moved||removeMissing)storage.removeItem(key);
 }
}

function bpSubstituteContext(){
 const session=client.connected&&client.phase==='ChampSelect'?client.session:null;
 const ownRole=taskOwnRole(),key=selectionRequestContext();
 const visible=clientRecommendationDraft(slots,session,data.champions,{includePreselected:true,ownRole}).slots;
 const preferred=new Map(),alternatives=new Map(),partyMembers=[];
 const publicPicks=new Set(publicDraftPicks(session,data.champions).map(p=>p.champion));
 for(const slot of slots){
  const shown=visible.find(s=>s.role===slot.role);
  const member=slot.champion&&slot.champion!==shown?.champion?slot:shown;
  const mine=slot.party||scope==='solo'&&slot.role===ownRole;
  if(mine&&member?.champion)partyMembers.push(member);
  if(slot.champion)publicPicks.add(slot.champion);
  if(shown?.champion)publicPicks.add(shown.champion);
  const staged=saved.draft?.preselection;
  const pool=saved.preferences.rolePools?.[slot.role];
  const id=member?.champion||(slot.role===(ownRole||staged?.role)?staged?.champion:null)||
   (pool?.mode!=='off'?pool?.heroes?.[0]:null);
  const alternate=bpBoundAlternatives.get(slot.role);
  if(alternate&&alternate.context===key&&alternate.cellId===slot.clientCellId&&alternate.original===id){
   alternatives.set(slot.role,alternate.champion);
   publicPicks.add(alternate.champion);
  }
  preferred.set(slot.role,alternatives.get(slot.role)||id);
 }
 return {key,ownRole,preferred,alternatives,partyMembers,publicPicks:[...publicPicks],
  publicBans:session?clientBans:[],enemies:publicMatchupIds()};
}

function bpSubstituteOffer(slot,context){
 if(!slot||client.mode?.id==='hex')return null;
 const preferred=context.preferred.get(slot.role);
 const request=bpRequestFor(slot.role,context);
 if(!request&&!bpSlotBlocked(slot,context))return null;
 const unavailableChampion=preferred||request?.champion;
 const comfortPool=[...(saved.preferences.rolePools?.[slot.role]?.heroes||[]),...(saved.preferences.pool||[])];
 const rows=unavailableChampion?findRoleSubstitutes({data,role:slot.role,unavailableChampion,
  partyMembers:context.partyMembers,enemies:context.enemies,comfortPool,publicBans:context.publicBans,publicPicks:context.publicPicks,limit:3}):[];
 return {unavailableChampion,rows,requested:!!request};
}

function bpSubstitutePanels(context){
 return slots.map(slot=>{
  const offer=bpSubstituteOffer(slot,context);
  if(!offer)return '';
  const name=roleName(slot.role);
  const reference=context.preferred.get(slot.role)?'':`<label class="callout role-substitutes">${e(name)} · 选择参考英雄
   <select class="select" data-bp-reference="${e(slot.role)}"><option value="" disabled ${offer.unavailableChampion?'':'selected'}>请选择英雄</option>${data.champions.map(c=>`<option value="${e(c.id)}" ${offer.unavailableChampion===c.id?'selected':''}>${e(c.name)}</option>`).join('')}</select></label>`;
  const cards=offer.unavailableChampion?(renderRoleSubstitutesView(offer.rows,{role:slot.role,unavailableName:champ(offer.unavailableChampion)?.name,interactive:true})||
   `<p class="callout role-substitutes" role="status">${e(name)} · 当前没有可用的同位置替补。</p>`):'';
  return `<div data-bp-offer="${e(slot.role)}">${reference}${cards}</div>`;
 }).join('');
}

function bpSlotBlocked(slot,context){
 const id=context.preferred.get(slot.role);
 return (slot.party||scope==='solo'&&slot.role===context.ownRole)&&(context.publicBans.includes(id)||context.enemies.includes(id));
}

function bpRequestFor(role,context){
 const request=bpSubstituteRequest;
 return request?.context===context.key&&request.role===role&&request.preferred===context.preferred.get(role)?request:null;
}

function bpSlotControls(slot,context){
 const alternative=context.alternatives.get(slot.role);
 const label=alternative?`<small class="bp-slot-alternative">${!slot.champion?`<span class="bp-local-portrait">${rosterPortrait(champ(alternative))}${roleIcon(slot.role,'roster-role-mark')}</span>`:''}本地替补 · ${e(champ(alternative)?.name)}</small>`:'';
 if(bpSlotBlocked(slot,context))return label;
 const open=!!bpRequestFor(slot.role,context);
 return label+button('find-bp-substitutes',open?'收起替补':'找替补','','quiet small',`data-role="${e(slot.role)}" aria-expanded="${open}" aria-label="${e(roleName(slot.role))}${open?'收起替补':'找替补'}"`);
}

function requestBpSubstitutes(role,champion=null){
 if(client.mode?.id==='hex'||!slots.some(s=>s.role===role)||champion&&!champ(champion))return;
 const context=bpSubstituteContext(),preferred=context.preferred.get(role);
 if(!champion&&bpRequestFor(role,context))bpSubstituteRequest=null;
 else{
  if(!preferred&&!champion)champion=roleRepresentatives(role,data.champions,data).find(id=>data.champions.some(c=>c.id===id));
  bpSubstituteRequest={role,champion,preferred,context:context.key};
 }
 render();
 if(bpSubstituteRequest)app.querySelector(`[data-bp-offer="${role}"]`)?.scrollIntoView({block:'nearest'});
}

function applyBpSubstitute(role,champion){
 const slot=slots.find(s=>s.role===role),context=bpSubstituteContext();
 if(!bpSubstituteOffer(slot,context)?.rows.some(row=>row.champion===champion))throw Error('选人已变化，请重新查看替补。');
 bpSubstituteRequest=null;
 if(Number.isInteger(slot.clientCellId)){
  // A public pick or a manually reserved player cell must survive every client poll.
  const previous=bpBoundAlternatives.get(role);
  const original=context.alternatives.has(role)?previous.original:context.preferred.get(role);
  bpBoundAlternatives.set(role,{context:context.key,cellId:slot.clientCellId,original,champion});
  render();
 }else{
  const next=selectManualChampion(slots,role,champion);
  localStorage.setItem(bpPrivateSlotKey(role,champion),'1');
  slots=next;
  invalidate({publishRoom:false});
 }
 toast(roleName(role)+'本地替补已选用'+champ(champion).name);
}

document.addEventListener('change',event=>{
 const role=event.target.dataset.bpReference;
 if(role&&event.target.value)requestBpSubstitutes(role,event.target.value);
});

function renderDraft(){
 if(client.mode?.id==='hex')return `<section class="hex-main-workspace recommendation-ui"><div class="draft-result-actions">${ownTaskPreparation()?.selection.mode==='hex'?button('task-configuration','我的配置','','small'):''}</div>${hexDraftView({data,client,slots,clickPrepare:saved.preferences.clickPrepare!==false})}</section>`;
 const bp=bpSubstituteContext(),substitutes=bpSubstitutePanels(bp);
 const roster=`<div class="task-roster slots" data-ranked="${rankedDraftPolicy(client).ranked}">${slots.map(s=>slotHTML(s,bp)).join('')}</div>`;
 const eligibility=localPickEligibility(client,slots,data.champions,{scope,soloRole,playerPosition:saved.draft?.playerPosition});
 const incoming=rankedCurveView(client,data,{slots,enemyRoles:saved.draft?.enemyRoles})+(rankedCurveReplacesProposals(client,data,{slots})?'':roomBallotView(room,publicDraftContext(),data.champions,{scope,soloRole:taskOwnRole(),clientSession:client.connected?client.session:null,party:currentParty(),includePreselected:includePublicPreselection(),patch:data.patch,catalogStatus:data.catalogInfo?.status,streamer:!!history.state.streamer}));
 const notice=creativePlanNotice?`<p class="callout warning" data-creative-plan-notice role="status">${e(creativePlanNotice)}</p>`:'';
 if(rankedCurveReady(client,data,{slots}))return `<section class="draft-compare-workspace draft-curves-workspace"><header class="draft-compare-header"><h1>阵容走势</h1>${button('task-configuration','我的配置','','small')}</header>${notice}${incoming}<details class="curve-roster-details"><summary>阵容信息</summary>${roster}${rankedEnemyRoster(client,data,saved.draft?.enemyRoles)}</details>${substitutes}</section>`;
 const plan=ownTaskPreparation(),ready=!!activeCreativePlan||!activeRoleClaim(positionClaim,client)&&(!!myPreparation()||!!currentPickIntent()||!!lastTaskSelection&&!!plan||!client.connected&&!!plan&&displayedPreselection()?.champion===plan.selection.id);
 if(ready&&!draftComparing&&!rankedCurveReady(client,data,{slots})){
  const selected=(client.session?.actions||[]).flat().some(a=>a.type==='pick'&&a.actorCellId===client.session?.localPlayerCellId&&a.completed===true),ownRole=taskOwnRole();
  const claim=ownRole?'':`<section class="claim-own-role"><b>你玩哪位？</b>${(activeCreativePlan?.members||slots.filter(s=>s.champion).map(s=>({role:s.role,champion:s.champion}))).map(m=>button('solo-role',e(champ(m.champion)?.name)+' · '+roleName(m.role),'','small',`data-role="${m.role}"`)).join('')}</section>`;
  return '<div class="draft-task-workspace" data-eligibility="'+e(eligibility.status)+'">'+notice+incoming+pregameControls({scope,style,partyRangeMode:partyRangeMode(saved.draft?.partyRangeMode),ranked:rankedDraftPolicy(client).ranked,busy:clientPreparing||runeApplying||!!itemSetPending,includePreselected:includePublicPreselection(),ownRole,slots,room,party:currentParty(),preselection:displayedPreselection(),preselectionHero:displayedPreselection()?.champion?portrait(champ(displayedPreselection().champion),'sm'):''})+adoptedTaskView({data,plan,activePlan:activeCreativePlan,controls:claim,ownRole,selected,roster:roster+substitutes+rankedEnemyRoster(client,data,saved.draft?.enemyRoles),details:results.length?button('result-detail','完整玩法','','quiet small','data-index="0"'):''})+'</div>';
 }
 const availableResults=results.map((result,index)=>({result,index})),noRange=['party','context'].includes(scope)&&!slots.some(slot=>slot.party);
 const live=clientDraftStatus(client,slots,data.champions);
 const actions=(activeCreativePlan&&!(client.connected&&client.phase==='ChampSelect')?button('task-return','返回方案','','quiet small'):'')+(ready?button('task-configuration','我的配置','','small'):'');
 return `<section class="draft-compare-workspace" data-eligibility="${e(eligibility.status)}">${actions?`<header class="draft-compare-header actions-only">${actions}</header>`:''}
 ${roster}${rankedEnemyRoster(client,data,saved.draft?.enemyRoles)}
 ${pregameControls({scope,style,partyRangeMode:partyRangeMode(saved.draft?.partyRangeMode),ranked:rankedDraftPolicy(client).ranked,busy:clientPreparing||runeApplying||!!itemSetPending,includePreselected:includePublicPreselection(),ownRole:taskOwnRole(),slots,room,party:currentParty(),preselection:displayedPreselection(),preselectionHero:displayedPreselection()?.champion?portrait(champ(displayedPreselection().champion),'sm'):''})}
 ${eligibility.status==='checked'||eligibility.status==='manual'?'':pickEligibilityView(eligibility)}${recommendationError?`<section class="callout warning recommendation-error"><p>${e(recommendationError)}</p>${button('role-pools','调整位置英雄池','','small')}${button('exclusions','调整排除英雄','','small')}</section>`:''}

 <div class="task-candidate-list" aria-busy="${!!generating}">${substitutes}${incoming}${heroSelectionHint(client,saved.preferences,results.some(result=>result.slots.some(slot=>slot.champion&&memberHeroAction(slot.champion,slot.role).prepare)))}${rankedCurveReady(client,data,{slots})?'':`<div class="draft-list-heading recommend-heading"><div class="draft-result-actions"><h2>${scope==='solo'?'推荐英雄':'推荐阵容'}</h2>${button(results.length?'reroll':'recommend',generating?'正在搭配…':results.length?'换一批':scope==='solo'?'推荐英雄':'推荐阵容','refresh',results.length?'small recommendation-refresh':'primary small',generating||noRange?'disabled':'')}${button('task-rankings','本路排行','','quiet small')}</div></div>${availableResults.length?availableResults.map(({result,index})=>resultCard(result,index)).join(''):results.length?'':generating?recommendationLoading(scope==='solo'?1:slots.filter(s=>s.party).length):'<div class="empty-state draft-empty">'+(noRange?'勾选要参与推荐的位置':scope==='solo'&&!taskOwnRole()?'选择本人位置，自动推荐英雄。':'按当前队伍推荐，可调整上方位置与风格。')+'</div>'}`}</div><footer class="draft-compare-status">${e(client.connected?phaseLabel(client.phase)+' · '+(client.mode?.label||'模式待确认'):'手动搭配 · 连接客户端后可预选配置')}<span data-client-countdown>${live.remaining!==null?' · 约剩 '+live.remaining+' 秒':''}</span>${creativePlanNotice?`<span data-creative-plan-notice role="status"> · ${e(creativePlanNotice)}</span>`:''}</footer></section>`;
}
function slotHTML(s,context){
 const c=champ(s.champion),mine=scope==='solo'?s.role===soloRole:s.party,pick=client.session?.myTeam?.find(p=>p.cellId===s.clientCellId);
 const selected=!!c&&selectedInClient(s),local=Number.isInteger(s.clientCellId)&&s.clientCellId===client.session?.localPlayerCellId;
 const publicPlayer=c&&(client.session?.myTeam||[]).find(player=>Number(player.championId)===Number(c.key)),confirmedLock=publicPlayer&&(publicPlayer.pickState==='locked'||(client.session.actions||[]).flat().some(action=>action.type==='pick'&&action.actorCellId===publicPlayer.cellId&&action.completed===true));
 return `<article data-drop-role="${s.role}" data-local="${local}" class="slot ${mine?'party':''}">
 <div class="slot-heading"><div class="slot-role">${local?'<em class="slot-self">你</em>':''}</div><button class="slot-toggle ${mine?'on':''}" data-action="${scope==='solo'?'solo-role':'toggle-party'}" data-role="${s.role}" aria-pressed="${!!mine}" title="${scope==='solo'?'选择我的位置':'切换是否参与我们的推荐'}"><span class="scope-check" aria-hidden="true"></span></button></div>
 <div class="champ-pick roster-display" draggable="${!!c}" data-drag-role="${s.role}" data-drag-owner="${Number.isInteger(s.clientCellId)?s.clientCellId:''}" ${c?`data-id="${c.id}"`:""} data-role="${s.role}" role="img" aria-label="${roleName(s.role)} · ${c?e(c.name):"尚未选定英雄"}${confirmedLock?" · 已锁定":""}"><span class="roster-portrait">${rosterPortrait(c)}${roleIcon(s.role,"roster-role-mark")}${confirmedLock?`<span class="roster-lock" title="英雄已锁定，可换位" aria-label="英雄已锁定">${icon("lock")}</span>`:""}</span><span class="champ-name">${c?e(c.name):"尚未选定"}</span></div>
 ${c?`<div class="slot-bottom"><span class="slot-meta">${selected?pick?.pickState==='locked'?'已锁定':'已预选':''}</span><button class="slot-move" data-action="move-slot" data-role="${s.role}" aria-label="移动${e(c.name)}的位置" title="也可拖动头像交换位置">换位</button>${!selected?`<button class="slot-clear" data-action="clear-slot" data-role="${s.role}" aria-label="清空${roleName(s.role)}">×</button>`:''}<button class="slot-lock ${s.locked?'on':''}" data-action="toggle-lock" data-role="${s.role}" aria-pressed="${!!s.locked}" ${selected?'disabled title="客户端已选英雄保留，可调整位置"':''} aria-label="${s.locked?'允许推荐替换':'推荐时保留'}${roleName(s.role)}">${icon(s.locked?'pin':'refresh')}</button></div>`:''}${bpSlotControls(s,context)}</article>`;
}
function resultCard(r,i=0){return renderResultCard(r,i,data,saved,style,room,publicDraftContext(),client.connected?client.session:null,room?.ballots?proposalKey(roomResultProposal(r)):'',taskOwnRole(),currentParty(),memberHeroAction,{displayScope:scope,visibleRoster:recommendationDraft(slots,client.connected?client.session:null,data.champions,{ownRole:taskOwnRole(),party:currentParty()}),includePreselected:includePublicPreselection()});}
function renderLibrary(){return `<div class="library-toolbar"><div class="search-wrap">${icon('search')}<input id="library-search" placeholder="搜英雄、称号、昵称或拼音，例如：女枪 / mf" value="${e(libraryQuery)}" aria-label="搜索英雄配置" /></div><span class="badge">${data.champions.length} 位英雄</span></div><div class="chips library-rolebar">${[['all','全部位置'],...ROLES.map(r=>[r.id,r.name])].map(([id,n])=>`<button class="chip ${libraryRole===id?'active':''}" data-action="library-role" data-role="${id}">${n}</button>`).join('')}</div><div class="library-grid" id="library-grid">${libraryTiles()}</div><details class="ui-help"><summary>配置来源</summary><p>优先展示所选来源的当前版本配置；没有位置样本时使用机制基础方案。</p></details>`;}
function libraryTiles(){const evidence=buildRoleEvidence(data),supported=new Set(evidence.filter(r=>r.role===libraryRole).map(r=>r.champion));return data.champions.filter(c=>matchesSearch(c,libraryQuery)&&(libraryRole==='all'||profile(c,libraryRole).roles.includes(libraryRole)||supported.has(c.id))).map(c=>`<button class="hero-tile" data-action="build" title="${e(c.name)} · ${e(c.title)}" data-id="${c.id}" data-role="${libraryRole==='all'?profile(c).roles[0]:libraryRole}">${portrait(c)}<b>${e(c.name)}</b><small>${e(c.title)}${libraryRole!=='all'&&!profile(c,libraryRole).roles.includes(libraryRole)?' · 来源有此位置参考':''}</small></button>`).join('')||'<div class="empty-state">没有找到英雄，试试其他称呼。</div>';}
function renderHex(){hexSelected=hexCurrentAugmentIds(data,hexSelected);if(!isCurrentHexData(data)&&!isReadableHexData(data))return `<section class="panel"><div class="panel-body"><p>${e(HEX_DATA_PENDING)}</p>${button('update','更新资料','refresh','small')}</div></section>`;const tabs=typeof renderHexRankingsTabs==='function'?renderHexRankingsTabs(hexTab,data.hexRankings):'';if(typeof hexTab!=='undefined'&&hexTab==='radar')return `<section class="hex-handbook">${tabs}${renderHexRadar({data,query:hexRadarQuery,source:hexRadarSource,statOnly:hexRadarStatOnly})}</section>`;if(typeof hexTab!=='undefined'&&hexTab==='champions')return `<section class="hex-handbook">${tabs}${renderHexChampionsRanking({data,query:hexRankQuery,sort:hexRankSort})}</section>`;if(typeof hexTab!=='undefined'&&hexTab==='augments')return `<section class="hex-handbook">${tabs}${renderHexAugmentsRanking({data,rarity:hexAugRarity,sort:hexAugSort,query:hexAugQuery,showCombos:hexShowCombos})}</section>`;const pool=hexHeroPool({data,hero:hexHero,round:hexPoolRound,mechanism:hexMechanism});return `<section class="hex-handbook">${tabs}<div class="hex-handbook-toolbar"><button class="btn hex-handbook-hero" data-action="pick-hex">${hexHero?portrait(champ(hexHero),'sm'):icon('team')}<b>${hexHero?e(champ(hexHero)?.name):'选择英雄'}</b>${icon('chevron')}</button>${hexHero?button('build','出装','sword','quiet small',`data-id="${hexHero}" data-role="${hexPreparedPlan(hexHero)?.selection.role||profile(champ(hexHero)).roles[0]}" data-mode="hex"`):''}${pool.round?'':`<div class="search-wrap">${icon('search')}<input id="hex-search" value="${e(hexQuery)}" placeholder="搜索强化名称或效果" aria-label="搜索海克斯强化" /></div><select class="select" id="hex-category" aria-label="强化效果分类"><option value="all">全部效果</option>${AUGMENT_CATEGORIES.map(([id,name])=>`<option value="${id}" ${hexCategory===id?'selected':''}>${name}</option>`).join('')}</select><select class="select" id="hex-rarity" aria-label="强化稀有度"><option value="all">全部稀有度</option>${Object.entries(rarityName).map(([id,n])=>`<option value="${id}" ${hexRarity===id?'selected':''}>${n}</option>`).join('')}</select>`}</div>${hexSelected.length?`<details class="hex-handbook-favorites" data-disclosure-key="hex-handbook-favorites" ${hexSelectedOnly?'open':''}><summary>我的备选 · ${hexSelected.length}</summary><div class="chips">${hexSelected.map(id=>`<button class="chip active" data-action="toggle-augment" data-id="${id}">${e(data.augments.find(a=>a.id===id)?.name||'')} ×</button>`).join('')}</div>${button('save-hex',saved.favorites.some(f=>f.id===hexFavoriteId())?'已收藏 · 点击取消':'收藏这套灵感','star','quiet small')}</details>`:''}${hexPoolView(pool,{filter:hexPoolFilter})}${pool.round?'':`${renderHexTools()}<div class="toolbar hex-handbook-count"><span class="muted">${hexHandbookAugments(data).length} 项资料 · 资料 ${e(data.augmentVersion||data.version)}</span><button class="chip ${hexSelectedOnly?'active':''}" data-action="hex-selected">只看备选${hexSelected.length?' · '+hexSelected.length:''}</button></div><div class="augment-grid" id="augment-grid">${augmentTiles(pool)}</div>`}</section>`;}

function renderHexReference(){return renderHexAdvice({data,hero:hexHero,owned:hexOwned,round:currentHexRound()})+`<details class="hex-source-details"><summary>来源清单与版本</summary>${renderHexSourceReference({data,hero:hexHero,filtered:hexForHero})}</details>`;}
function hexPreparedPlan(id){
 const hero=champ(id);if(!hero)return null;
 const current=[buildView&&buildSelection(),companionPreparation({currentOnly:true})?.selection,guideSelection].find(s=>s?.id===id&&s.mode==='hex'&&!s.readOnly);
 const role=current?.role||profile(hero).roles[0],selection=current||{...rememberedPreparation({id,role,mode:'hex'}),id,role,mode:'hex'};
 return {selection,build:getBuild(hero,role,data,selection)};
}
function renderHexTools(){const notes=!!(hexOptions.length||hexOwned.length);return `<details class="hex-handbook-tools" data-disclosure-key="hex-tools-${e(currentHexRound()?.context||hexHero||'none')}-${notes?'notes':'empty'}" ${notes?'open':''}><summary>强化比较与出装${hexOptions.length?' · '+hexOptions.length+'/3':''}</summary>${renderHexComparison({data,hero:hexHero,options:hexOptions,owned:hexOwned,round:currentHexRound(),plan:hexPreparedPlan(hexHero)})}${hexHero?renderHexReference():''}</details>`;}

function augmentTiles(model=hexHeroPool({data,hero:hexHero,round:hexPoolRound,mechanism:hexMechanism})){const pool=new Map(model.rows.map(r=>[r.id,r]));const heroIds=data.hexBuilds?.[hexHero]?.augmentIds||[];return hexHandbookAugments(data).map(a=>hexAugmentReference(a,{patch:data.patch})).filter(a=>(hexPoolFilter==='all'||pool.get(a.id)?.status===hexPoolFilter)&&(hexCategory==='all'||augmentCategories(a).includes(hexCategory))&&(!hexForHero||heroIds.includes(a.id))&&(!hexSelectedOnly||hexSelected.includes(a.id))&&(hexRarity==='all'||a.rarity===hexRarity)&&`${a.name} ${a.description}`.toLowerCase().includes(hexQuery.toLowerCase())).map(a=>`<button class="augment-card ${hexSelected.includes(a.id)?'selected':''}" data-action="augment-detail" data-id="${a.id}"><div class="augment-title">${asset('augment',a.id,a.name)}<div><b>${e(a.name)}</b><div class="rarity-${a.rarity}" style="font-size:10px">${rarityName[a.rarity]||'特殊'}</div></div></div><p>${e(a.description?a.description.slice(0,96)+(a.description.length>96?'…':''):'已收录当前模式清单，具体效果待补充。以客户端说明为准。')}</p><div class="augment-footer">${a.descriptionStatus==='partial'?'<span>部分待解析</span>':''}${pool.get(a.id)?.status!=='unknown'||pool.get(a.id)?.acquisition?.unlock?hexPoolBadge(pool.get(a.id)):''}<span>${hexSelected.includes(a.id)?'✓ 备选':''}</span>${icon('chevron')}</div></button>`).join('')||'<div class="empty-state">没有匹配的强化，试试其他筛选条件。</div>';}
const obsoleteHexFavorites=()=>isCurrentHexData(data)?saved.favorites.filter(f=>!hexFavoriteIsCurrent(data,f)):[];
let obsoleteHexFavoriteReview=null;
function captureObsoleteHexFavorites(){return {version:data.version,targets:obsoleteHexFavorites().map(f=>({id:f.id,content:JSON.stringify(f)}))};}
function obsoleteHexFavoriteControl(){const count=obsoleteHexFavorites().length;return count?`<details class="ui-help"><summary>旧版收藏管理 · ${count}</summary>${button('review-obsolete-hex','移除旧版海克斯收藏','','quiet small')}</details>`:'';}
async function clearObsoleteHexFavorites(review){if(!isCurrentHexData(data)||!review||review.version!==data.version)throw Error('资料版本已变化，请重新核对');const targets=new Set();for(const target of review.targets){const matches=saved.favorites.filter(f=>f.id===target.id);if(matches.length!==1||JSON.stringify(matches[0])!==target.content||hexFavoriteIsCurrent(data,matches[0]))throw Error('待移除收藏已变化，请重新核对');targets.add(matches[0]);}await changeFavorites(saved.favorites.filter(f=>!targets.has(f)),'已移除旧版海克斯收藏');}
function renderFavorites(){return `<div data-vue-route="favorites"></div>${obsoleteHexFavoriteControl()}`;}
function renderSettings(){
 const toggle=(action,label,on)=>`<div class="setting-row"><b>${label}</b><button class="switch ${on?'on':''}" data-action="${action}" role="switch" aria-checked="${on}" aria-label="${label}"><i></i></button></div>`;
 return `<div class="settings-grid">
 <section class="panel"><div class="panel-head"><h3>窗口与显示</h3></div><div class="panel-body"><div class="settings-actions">${button('player-flow-settings','选人与侧栏','settings','small')}${button('theme-open','配色','','small')}${button('presentation-open','字号与局内指引','settings','small')}${button('recover-guide','找回指引','book','quiet small')}</div>${toggle('client-companion','选人时显示侧栏',saved.preferences.clientCompanion!==false)}${toggle('chat-notice','配置完成后向队伍播报',saved.preferences.chatNotice===true)}<details class="ui-help" open><summary>自动显示与局内窗口</summary>${toggle('guide-auto-show','开局自动显示小窗',saved.preferences.guideAutoShow!==false)}${[['guideEconomy','双方装备价值'],['guideEquipment','装备 / 海克斯配置'],['guideSkills','单行加点'],['guideJungle','打野规划']].map(([field,label])=>`<div class="setting-row"><b>${label}</b><button class="switch ${saved.preferences[field]!==false?'on':''}" data-action="guide-feature" data-field="${field}" role="switch" aria-label="${label}" aria-checked="${saved.preferences[field]!==false}"><i></i></button></div>`).join('')}${toggle('post-game-popup','赛后评分窗口',saved.preferences.postGamePopup!==false)}</details><div class="setting-row"><b>对局结束后</b><select class="select" id="guide-after-game" aria-label="游戏结束后的指引">${[['hide','隐藏指引'],['collapse','收起小窗'],['keep','保持显示']].map(([id,n])=>`<option value="${id}" ${(saved.preferences.guideAfterGame||'hide')===id?'selected':''}>${n}</option>`).join('')}</select></div><details class="ui-help"><summary>窗口与快捷键说明</summary><p>助手 Ctrl + Shift + Space；指引 Ctrl + Shift + G；海克斯三选一识卡 Alt + Q。窗口可移动、缩放，并在窗口设置恢复默认。</p><p>游戏建议使用无边框或窗口模式。独占全屏可能遮住指引并影响截屏识卡。</p>${button('window-info','窗口检查','','small')}</details></div></section>
 <section class="panel settings-connection"><div class="panel-head"><h3>游戏启动与连接</h3><span class="badge ${client.connected?'green':''}">${client.connected?'已连接':'未连接'}</span></div><div class="panel-body">${!client.connected?`<p class="callout warning">${e(client.message)}</p>`:''}<div class="settings-actions">${button('launch-game','打开英雄联盟','arrow','primary')}${button('sync',manualSyncing?'连接中…':'重新连接','refresh','small',manualSyncing?'disabled':'')}</div>${toggle('auto-sync','自动同步选人',saved.preferences.autoSync!==false)}${toggle('auto-live','读取局内装备',saved.preferences.autoLive!==false)}<details class="ui-help settings-launch-paths" data-disclosure-key="settings-launch-paths"><summary>启动与目录</summary><div class="setting-row"><div class="settings-path"><b>启动程序</b><p>${e(saved.preferences.launchPath||'自动：优先 WeGame 英雄联盟')}</p></div><div class="settings-actions">${button('choose-launch-path','选择程序','','small')}${button('reset-launch-path','恢复默认','','small')}</div></div><div class="setting-row"><div class="settings-path"><b>游戏目录</b><p>${e(saved.preferences.installPath||'自动检测')}</p></div>${button('choose-dir','更改','','small')}</div></details><details class="ui-help"><summary>连接与权限说明</summary><p>读取公开选人和本机局内数据是自动的，不需要先授权。</p><p>仅当英雄联盟客户端以管理员身份运行时，Windows 可能要求一次权限确认；确认后助手会自动继续读取。连接失败时仍可手动搭配和查资料。</p></details></div></section>
 ${appUpdatePanel({version:boot?.version,preferences:saved.preferences,update:appUpdate,downloadDirectory:boot?.appUpdateDownloadDirectory})}
 <section class="panel"><div class="panel-head"><h3>游戏资料</h3><span class="badge">${e(data.version)}</span></div><div class="panel-body">${toggle('auto-check','自动更新游戏资料',!!saved.preferences.autoCheck)}<div class="setting-row"><span role="status">${e(data.dataFeed?.message||'使用本地资料')}</span>${data.dataFeed?.reason==='manual-base'&&data.dataFeed.release?button('adopt-server-data','采用服务器资料','','small',`data-release="${e(data.dataFeed.release)}"`):button('refresh-statistics',data.dataFeed?.phase==='checking'?'检查中…':'检查更新','refresh','small',data.dataFeed?.phase==='checking'?'disabled':'')}</div><div class="setting-row"><span role="status">社区快照 · ${e(data.communityFeed?.message||'使用内置资料')}${data.communityFeed?.version?' · '+e(data.communityFeed.version):''}</span></div><div class="setting-row"><span>峡谷组合库 · ${e(({installed:'手动应用',community:'社区',bundled:'软件内置'})[data.catalogInfo?.baseKind]||'来源待确认')}${data.catalogInfo?.version?' · '+e(data.catalogInfo.version):''}${data.catalogInfo?.personalCount?' · 含个人组合':''}</span></div><div class="setting-row"><span>基础资料 · 内容更新 ${dateLabel(data.fetchedAt)}${data.dataFeed?.mode==='generation'&&data.dataFeed?.serverCheckedAt?' · 核对 '+dateLabel(data.dataFeed.serverCheckedAt):''}</span>${button('update',updating?'更新中…':'单独检查','refresh','small',updating?'disabled':'')}</div>${typeof buildDataChannelsSummary==='function'?`<details class="ui-help data-channels-details" data-disclosure-key="settings-data-channels"><summary>自动资料频道详情</summary><ul class="data-channels-list">${buildDataChannelsSummary(data).map(row=>`<li class="data-channel-row is-${e(row.state)}"><b>${e(row.label)}</b><span>${e(row.detail)}</span></li>`).join('')}</ul></details>`:''}${updateMessage?`<p id="update-message" role="status">${e(updateMessage)}</p>`:'<span id="update-message" role="status"></span>'}<details class="ui-help"><summary>版本与离线说明</summary><p>后台检查英雄资料、排行榜、配置和已复核社区玩法，选人和对局期间暂存，回到大厅后整体启用；失败继续使用本地资料。地域、段位和统计时间保留。</p><p>同补丁下与服务器不同的手动资料会保留，需你选择采用。国服版本以客户端为准；峡谷组合库中的社区玩法由人工复核后更新，自定义组合保留。</p></details></div></section>
 <details class="settings-details"><summary>组合库管理</summary>${catalogPanel(data)}</details>
 <details class="settings-details"><summary>数据来源与版本</summary><div class="panel-body">${[['Riot Data Dragon','英雄、装备、符文、召唤师技能','https://developer.riotgames.com/docs/lol'],['腾讯英雄联盟','国服名称与搜索别名','https://lol.qq.com/data/info-heros.shtml'],['CommunityDragon','英雄数值与游戏资源','https://www.communitydragon.org'],['OP.GG',buildSourceLabel(data.buildSource),'https://op.gg/lol/champions']].map(([n,desc,url])=>`<div class="source-row"><span><b>${n}</b> · ${e(desc)}</span>${button('link','查看','','quiet small',`data-url="${url}"`)}</div>`).join('')}<p class="bottom-note">机制规则 ${RULES_PATCH}，不预测胜率。${data.patch!==RULES_PATCH?'基础资料已更新，规则仍需复核。':''}${data.augmentError?e(data.augmentError):''}</p></div></details>
 <details class="settings-details"><summary>备份与关于</summary><div class="panel-body"><div class="settings-actions">${button('import','导入备份','upload','small')}${button('export','导出备份','download','small')}</div><p class="bottom-note">备份收藏、英雄池和偏好；导入时合并收藏与排除列表。</p><p class="bottom-note">${e(boot.dataPath||'当前浏览器')}<br>游戏资源归 Riot Games 所有。开黑搭子是独立工具，未获 Riot Games 或腾讯认可或赞助。</p></div></details></div>`;
}
function openPicker(kind,role=null){picker={kind,role,query:'',filter:kind==='preselection'&&role?role:'all'};buildView=null;detailResult=null;renderPicker();requestAnimationFrame(()=>document.getElementById('picker-search')?.focus());}
function renderPicker(){
 if(picker.kind==='preselection'){overlay.innerHTML=preselectionPicker({query:picker.query,filter:picker.filter,current:champ(saved.draft?.preselection?.champion),canCancel:pregamePhase(client.phase)&&!!saved.draft?.preselection?.champion,tiles:pickerTiles(),hint:pregamePhase(client.phase)?'进入选人后自动配好':'点击英雄，预选并配好'});return;}
 const context=JSON.stringify([picker.kind,picker.role,picker.filter]),previous=overlay.querySelector('#picker-grid'),same=previous?.dataset.pickerContext===context,scroll=same?previous.scrollTop:0,focused=same&&previous.contains(document.activeElement)&&document.activeElement.dataset.action==='pick-champion'?document.activeElement.dataset.id:null;
 const help=picker.kind==='pool'?'点击头像切换选择；在推荐偏好中设为优先或仅使用。这里只影响推荐，不会选择客户端英雄。':picker.kind==='excluded'?'仅影响推荐；点击已选头像可移出排除列表。':picker.kind==='rolepool'?'只影响这个位置的推荐范围。':'';
 const caption=picker.kind==='rolepool'?`已选 ${saved.preferences.rolePools[picker.role].heroes.length}`:picker.kind==='pool'?`已选 ${saved.preferences.pool.length}`:picker.kind==='excluded'?`已排除 ${saved.excluded.length}`:'选择英雄查看海克斯参考';
 overlay.innerHTML=`<div class="modal-backdrop" data-backdrop="true"><section class="modal preselection-picker hero-picker" role="dialog" aria-modal="true" aria-label="选择英雄"><header class="modal-header"><h2>${picker.kind==='rolepool'?roleName(picker.role)+'英雄池':picker.kind==='pool'?'我们的英雄池':picker.kind==='excluded'?'不想玩的英雄':picker.kind==='hex'?'选择海克斯英雄':`选择${roleName(picker.role)}英雄`}</h2>${button('close','','close','quiet icon-only','aria-label="关闭"')}</header><div class="modal-controls"><div class="search-wrap">${icon('search')}<input id="picker-search" aria-label="搜索英雄" value="${e(picker.query)}" placeholder="名称、简称或拼音" autocomplete="off" /></div><div class="preselection-roles" role="group" aria-label="筛选英雄分路">${[['all','全部'],...ROLES.map(r=>[r.id,r.name])].map(([id,n])=>`<button type="button" class="chip ${picker.filter===id?'active':''}" data-action="picker-role" data-role="${id}" aria-pressed="${picker.filter===id}">${n}</button>`).join('')}</div></div><div class="champ-grid" id="picker-grid" data-picker-context="${e(context)}">${pickerTiles()}</div><footer class="modal-footer preselection-footer"><span>${caption}</span>${help?`<details class="picker-help"><summary>说明</summary><p>${e(help)}</p></details>`:''}</footer></section></div>`;
 const grid=overlay.querySelector('#picker-grid');grid.scrollTop=scroll;if(focused)grid.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
}
function pickerTiles(){
 const match=pickerMatches(data.champions,picker.query,picker.filter,matchesSearch,profile);
 if(picker.kind==='preselection'&&picker.filter!=='all'&&!picker.query.trim()){const common=roleRepresentatives(picker.filter,data.champions,data);const rank=id=>{const index=common.indexOf(id);return index<0?common.length:index;};match.champions=[...match.champions].sort((a,b)=>rank(a.id)-rank(b.id));}
 return (match.fallback?'<p class="picker-fallback">当前分路没有匹配，显示全部搜索结果</p>':'')+match.champions.map(c=>{
  const selected=picker.kind==='preselection'?saved.draft?.preselection?.champion===c.id:picker.kind==='excluded'?saved.excluded.includes(c.id):picker.kind==='pool'?saved.preferences.pool.includes(c.id):picker.kind==='rolepool'?saved.preferences.rolePools[picker.role].heroes.includes(c.id):false;
  return `<button type="button" class="champ-option ${selected?'selected':''}" data-action="pick-champion" data-id="${c.id}" aria-label="${e(c.name)}" aria-pressed="${selected}" title="${e(c.name)} · ${e(c.title)}">${portrait(c)}<span>${e(c.name)}</span></button>`;
 }).join('')||'<p class="muted">没有找到匹配英雄。</p>';
}
let overlayReturnFocus=null,overlayFocusRevision=0;
function overlayOpenerContext(){
 const own=currentPlayerSelection(client.session,data.champions,slots),staged=saved.draft?.preselection;
 return JSON.stringify([preparationGameId(client),taskOwnRole(),own?.id,own?.role,staged?.champion,staged?.role,lastTaskSelection?.id,lastTaskSelection?.role]);
}
document.addEventListener('click',event=>{
 const element=event.target.closest?.('button[data-action]');if(!element||!app.contains(element))return;
 overlayReturnFocus={element,key:disclosureState.captureButtonFocus(app,element),context:overlayOpenerContext(),route,docked:windowLayout.docked};overlayFocusRevision++;
},true);
function restoreOverlayOpener(){
 const focus=overlayReturnFocus,revision=++overlayFocusRevision;if(!focus)return;
 // Closing and replacing a dialog can happen in one action. Wait for that
 // action's render before checking that the original opener is still usable.
 queueMicrotask(()=>{
  if(revision!==overlayFocusRevision||overlay.firstElementChild)return;
  overlayReturnFocus=null;
  if(route!==focus.route||windowLayout.docked!==focus.docked||overlayOpenerContext()!==focus.context||document.activeElement!==document.body)return;
  const element=focus.element;
  if(element.isConnected&&app.contains(element)&&!element.disabled&&element.checkVisibility?.()!==false&&(!focus.key||disclosureState.captureButtonFocus(app,element)===focus.key))element.focus({preventScroll:true});
  else if(!element.isConnected)disclosureState.restoreFocus(focus.key,app);
 });
}
function closeOverlay(){const wasOpen=!!overlay.firstElementChild;if(overlay.querySelector('[aria-label="玩家搜索结果"]'))history.cancelSearch();obsoleteHexFavoriteReview=null;roomConfigurationView=null;activeOverlaySelect=null;pendingBuildRender=false;renderedBuildContext=null;currentWindowInfo=null;catalogRequest++;comboView=null;picker=null;buildView=null;detailResult=null;buildReturn=null;overlay.innerHTML='';if(wasOpen)restoreOverlayOpener();}
async function showWindowInfo(refresh=false){
 if(!refresh){closeOverlay();overlay.innerHTML=windowInfoDialog(null);}
 const restore=preserveOverlay(overlay),request=++catalogRequest;
 try{const info=await api.windowInfo();if(request!==catalogRequest||!overlay.querySelector('[data-window-info]'))return;currentWindowInfo=info;overlay.innerHTML=windowInfoDialog(info);restore();}
 catch(error){if(request!==catalogRequest||!overlay.querySelector('[data-window-info]'))return;overlay.innerHTML=windowInfoDialog(currentWindowInfo,String(error.message||'窗口资料暂不可用').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,''));restore();}
}
function bindPlayerBuildPreferences(){
 Object.defineProperty(data,'flashSlot',{configurable:true,get:()=>saved.preferences.flashSlot});
 Object.defineProperty(data,'clientFlashSlot',{configurable:true,get:()=>{
  const own=client.session?.myTeam?.find(p=>p.cellId===client.session.localPlayerCellId),flash=Number(data.spells.SummonerFlash.key);
  return own?.spell1Id===flash?'d':own?.spell2Id===flash?'f':undefined;
 }});
}
function rememberFlashPreference(selection,field){
 if(selection.readOnly||!['summoner-d','summoner-f','summoner-swap'].includes(field))return;
 const index=selection.summonerIds?.indexOf('SummonerFlash');
 if(index===0||index===1){saved.preferences.flashSlot=index===0?'d':'f';persist();}
}
function rememberedPreparation(context,options){const prior=recallPreparation(preparations,guideSelection,context,options);const empty=CONFIGURATION_FIELDS.filter(field=>!['comboId','creativePlan'].includes(field)).every(field=>context[field]===undefined);return prior||((context.mode==='rift'&&empty)?{coreAuto:true}:null);}
function favoriteSnapshotConflict(snapshot){const selection=snapshot.selection,plan=snapshot.creativePlan&&automaticCreativePlan(snapshot.creativePlan,data.catalogInfo?.status,data.patch),current=selection.mode==='rift'?currentCombo(scopeSlots(snapshot.slots,snapshot.scope),selection.id,selection.role,data.catalogInfo?.status,null,plan,{patch:data.patch}):null;return !!snapshot.creativePlan&&!plan||(current?.id||'')!==(selection.comboId||'')||!!selection.creativePlan&&selection.creativePlan.id!==plan?.id;}
function showSnapshotPartner(id,role,reference={}){
 const source=buildView?.snapshotPreview&&buildView.snapshotSource;if(!source)return false;
 if(buildView.id===id&&buildView.role===role&&buildView.mode==='rift')return true;
 const savedSelection=source.configurations?.find(value=>value.id===id&&value.role===role&&value.mode==='rift');
 const selection=savedSelection||{id,role,mode:'rift',...reference},snapshotSource={...source,selection,missing:!savedSelection};
 const conflict=favoriteSnapshotConflict(snapshotSource);
 showBuild(id,role,'rift',{...selection,...(!savedSelection||conflict?{readOnly:true}:{})},{exactSelection:true,snapshotSource});return true;
}
function showBuild(id,role,mode='rift',selection={},{exactSelection=false,snapshotSource=null,followOwn=false}={}){if(!champ(id))throw Error('当前资料没有这位英雄');const context={id,role,mode,...selection};if(!exactSelection&&selection.readOnly===undefined&&buildView?.readOnly)context.readOnly=true;if(detailResult)buildReturn={index:results.indexOf(detailResult),id:detailResult.id,signature:resultDraftSignature,scroll:overlay.querySelector('.drawer-content')?.scrollTop||0};picker=null;comboView=null;detailResult=null;buildView={variant:'default',conditions:[],coreIndex:0,...(exactSelection?{}:rememberedPreparation(context,{allowSavedCombo:slots.every(s=>!s.champion)&&!client.session?.myTeam?.some(p=>p.championId)})),...context};if(selection.coreId||selection.coreIndex!==undefined&&selection.coreAuto!==true)delete buildView.coreAuto;if(exactSelection){buildView.snapshotPreview=true;buildView.snapshotKey=buildChoiceKey(buildView);buildView.snapshotSource=structuredClone(snapshotSource);}if(followOwn&&!exactSelection&&selection.quickConfiguration&&selection.readOnly!==true){const own=ownQuickBuildIdentity();if(own&&own.id===id&&own.role===role&&own.mode===mode)Object.defineProperty(buildView,'ownQuickBinding',{value:{gameId:own.gameId,cellId:own.cellId,mode:own.mode},configurable:true});}renderBuild();maybeRefreshBuild(id,role,mode);}
// Only explicit own-task drawers follow accepted public state in this same draft.
// The non-enumerable binding never becomes a preparation, export or IPC field.
function ownQuickBuildIdentity(){
 const session=client.session,cellId=session?.localPlayerCellId,gameId=preparationGameId(client),mode=client.mode?.id;
 if(!client.connected||client.phase!=='ChampSelect'||mode!=='rift'||!Number.isInteger(cellId)||!gameId)return null;
 const player=session.myTeam?.find(value=>value.cellId===cellId),hero=data.champions.find(value=>value.key===Number(player?.championId||player?.championPickIntent));
 const role=ownManualRole()||CLIENT_POSITION_ROLES[String(player?.assignedPosition||'').toUpperCase()];
 return hero&&role?{gameId,cellId,mode,id:hero.id,role}:null;
}
function followOwnQuickBuild(){
 const binding=buildView?.ownQuickBinding;if(!binding||!buildView.quickConfiguration||buildView.snapshotPreview||buildView.readOnly)return false;
 const gameId=preparationGameId(client),cellId=client.session?.localPlayerCellId;
 if(client.connected&&(client.phase!=='ChampSelect'||client.mode?.id!==binding.mode||gameId&&gameId!==binding.gameId||Number.isInteger(cellId)&&cellId!==binding.cellId)){delete buildView.ownQuickBinding;buildView.readOnly=true;return false;}
 const own=ownQuickBuildIdentity();if(!own||own.gameId!==binding.gameId||own.cellId!==binding.cellId||own.mode!==binding.mode)return false;
 if(buildView.id===own.id&&buildView.role===own.role&&buildView.mode===own.mode)return false;
 const selection=ownTaskPreparation()?.selection;if(!selection||selection.readOnly||!['id','role','mode'].every(field=>selection[field]===own[field]))return false;
 buildView={variant:'default',conditions:[],coreIndex:0,...structuredClone(selection),quickConfiguration:true,readOnly:false};
 Object.defineProperty(buildView,'ownQuickBinding',{value:binding,configurable:true});buildReturn=null;activeOverlaySelect=null;pendingBuildRender=false;renderedBuildContext=null;return true;
}
function editBuildSummoners(el,field,value){
 if(!buildView||el.dataset.plan!==[buildView.id,buildView.role,buildView.mode].join(':'))throw Error('英雄或位置已变化，请重新确认召唤师技能');
 const next=changeCompanionPlan(data,buildSelection(),field,value);delete buildView.summonerIds;
 rememberFlashPreference({...next,readOnly:buildView.readOnly},field);
 if(next.summonerIds)buildView.summonerIds=[...next.summonerIds];renderBuild();
}
function buildSelection(){return {readOnly:configurationReadOnly(buildView,client,taskOwnRole()),id:buildView.id,role:buildView.role,mode:buildView.mode,coreIndex:buildView.coreIndex,conditions:[...buildView.conditions],...selectedBuildFields(buildView,{preserveUnavailable:true,preparation:true}),...(buildView.mode==='hex'?{augmentIds:buildView.augmentIds||[],compareIds:buildView.compareIds||[],ownedAugmentIds:buildView.ownedAugmentIds||[]}:{})};}
function buildSelectionContext(build){const own=currentPlayerSelection(client.session,data.champions,slots);return JSON.stringify([buildChoiceKey(buildSelection()),buildView.augmentIds||[],buildView.compareIds||[],buildView.ownedAugmentIds||[],data.patch,data.buildSource,build?.reference?.fetchedAt,client.connected,client.phase,client.game?.gameId,client.mode?.id,own?.id,own?.formalRole,own?.role,buildView.ownQuickBinding?ownQuickBuildIdentity():null,runeAppliedKeys.has(runeApplicationKey(build?.champion,build?.role,build?.runePage))]);}
function acceptGuideSelection(selection){if(!selection)return;rememberPreparation(selection);guideSyncBase=selection;lastGuideSyncKey=buildChoiceKey(selection);if(buildView&&!buildView.snapshotPreview&&selection.id===buildView.id&&selection.role===buildView.role&&selection.mode===buildView.mode){for(const field of [...CONFIGURATION_FIELDS,'compareIds','ownedAugmentIds'])delete buildView[field];Object.assign(buildView,selection);renderBuild();}if(windowLayout.docked)render();}
function receiveGuideSelection(selection,revision=0){
 if(revision&&revision<=guideRevision)return;
 guideRevision=revision||guideRevision;guideSelection=selection;
 if(!guideSyncPending)acceptGuideSelection(selection);
}
function syncPreparedGuide(selection,stillCurrent=null){
 if(restoringSave||!api.updateGuide||!guideSelection||guideSelection.id!==selection.id||guideSelection.role!==selection.role||guideSelection.mode!==selection.mode)return;
 const key=buildChoiceKey(selection);if(key===lastGuideSyncKey)return;
 const changedFields=configurationPatch(guideSyncBase||guideSelection,selection);guideSyncBase=selection;lastGuideSyncKey=key;if(!changedFields.length)return;
 const revision=guideRevision;guideSyncPending++;guideSyncChain=guideSyncChain.catch(()=>{}).then(async()=>{
  await saveChain;const prepared=preparations.recall(selection);
  if(stillCurrent&&!stillCurrent()){if(lastGuideSyncKey===key){lastGuideSyncKey='';guideSyncBase=guideSelection;}return;}
  if(!prepared||!guideSelection||['id','role','mode'].some(field=>guideSelection[field]!==prepared[field]))return;
  // Only send this window's actual edits. A later guide update may have
  // changed a different field while this request was waiting to be sent.
  const acceptedFields=changedFields.filter(field=>JSON.stringify(guideSelection[field])!==JSON.stringify(prepared[field]));
  if(!acceptedFields.length)return;
  const response=await api.updateGuide({...prepared,changedFields:acceptedFields,...(stillCurrent?{expectedPreparation:prepared}:{})});
  // The invoke response can arrive before its guide-selection notification.
  // Use the accepted result so finally cannot save the preceding default.
  if(response?.updated&&response.selection)receiveGuideSelection(response.selection,response.revision);
 }).catch(error=>{if(lastGuideSyncKey===key)lastGuideSyncKey='';toast('指引尚未同步：'+error.message,true);}).finally(()=>{guideSyncPending--;if(!guideSyncPending&&guideRevision>revision)acceptGuideSelection(guideSelection);});
}
async function openPreparedGuide(selection){
 const revision=guideRevision,response=await api.openGuide(selection);
 if(response&&typeof response==='object'&&'selection' in response)receiveGuideSelection(response.selection,response.revision);
 // Browser preview has no versioned IPC. A late unversioned response must
 // still leave a newer notification's accepted configuration intact.
 else if(selection&&guideRevision===revision)guideSelection=selection;
 return response;
}
function runeTargetNotice(c){const own=currentPlayerSelection(client.session,data.champions,slots),applied=runeAppliedKeys.has(runeApplicationKey(c.id,buildView.role,buildView.build.runePage));return `${own&&own.id!==c.id?`<div class="callout warning rune-target-warning">你已选择 ${e(champ(own.id)?.name)}，正在查看 ${e(c.name)}。下面的操作会将 ${e(c.name)} 的符文应用到你自己的客户端。</div>`:''}<p class="rune-application-status">${applied?'本次已应用这套符文，客户端修改后需重新应用':'当前选择尚未在本次选人中应用'} · 应用前核对英雄与位置</p>`;}
const buildKey=(id,role,mode,source=data.buildSource)=>buildSourcePendingKey(data.patch,id,mode==='hex'?'hex':role,source);
let rankedRefreshRunning=false;
async function prefetchRankedDraft(){
 if(rankedRefreshRunning||!boot.desktop||!saved.preferences.autoCheck||client.mode?.id!=='rift'||clientPreparing||riftHeroPending>0)return;
 rankedRefreshRunning=true;
 const source=JSON.stringify(data.buildSource),patch=data.patch,game=publicClientGameId(client);
 try{
  while(source===JSON.stringify(data.buildSource)&&patch===data.patch&&game===publicClientGameId(client)&&!clientPreparing&&riftHeroPending===0){
   const target=rankedRefreshTargets(client,data,slots,saved.draft?.enemyRoles).find(value=>!isFreshBuildReference(data.builds?.[value.champion+':'+value.role],data.patch,'rift')&&Date.now()-(refreshAttempts.get(buildKey(value.champion,value.role,'rift'))||0)>=3600000);
   if(!target)break;
   await refreshConfiguration(target.champion,target.role,'rift',true);
  }
 }finally{rankedRefreshRunning=false;}
}
function maybeRefreshBuild(id,role,mode){
 if(!boot.desktop||!saved.preferences.autoCheck||clientPreparing||riftHeroPending>0)return;
 const ref=mode==='hex'?data.hexBuilds?.[id]:data.builds?.[id+':'+role],key=buildKey(id,role,mode);
 if(isFreshBuildReference(ref,data.patch,mode))return;
 if(Date.now()-(refreshAttempts.get(key)||0)<3600000)return;
 refreshConfiguration(id,role,mode,true).catch(()=>{});
}
async function refreshConfiguration(id,role,mode,silent=false){
 const source=normalizeBuildSource(data.buildSource),key=buildKey(id,role,mode,source),patch=data.patch,baseGeneration=dataState.baseGeneration(),context=selectionRequestContext();buildErrors.delete(key);
 if(refreshingBuilds.has(key))return refreshingBuilds.get(key);
 refreshAttempts.set(key,Date.now());
 const task=(async()=>{
  try{
   const ref=await dataOperation(api.refreshBuild(id,mode==='hex'?'hex':role,source));
   if(data.patch!==patch||dataState.baseGeneration()!==baseGeneration)throw Error('资料版本刚刚更新，请重新获取这套配置');
   if(mode==='hex'){if(!hasDataRevision(ref))dataState.local({hexBuilds:{...data.hexBuilds,[id]:ref}});}else{
    if(!sameBuildSource(ref,source))throw Error('来源筛选不一致，已保留本地参考');
    const previousRecommendation=recommendationKey(recommendationInput());
    if(!hasDataRevision(ref))dataState.local({buildSources:{...(data.buildSources||{}),[buildSourceKey(id,role,ref,ref.patch)]:ref}});
    if(context===selectionRequestContext()&&previousRecommendation!==recommendationKey(recommendationInput()))invalidate();
   }
   if(!silent&&context===selectionRequestContext())toast(mode==='hex'?(ref.patch===data.patch?'已刷新本版本配置':'当前版本海克斯配置尚未就绪'):`已缓存${buildSourceLabel(ref)} · ${ref.patch}${ref.patch!==data.patch?' 旧版本参考':''}`);return ref;
  }catch(error){if(context===selectionRequestContext()){const message=String(error.message||'版本配置刷新未完成').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,'');buildErrors.set(key,message);if(!silent)toast(message,true);}return null;}
  finally{
   refreshingBuilds.delete(key);
   if(buildView&&buildKey(buildView.id,buildView.role,buildView.mode)===key)renderBuild();
   if(windowLayout.docked&&(activeAppSelect||!document.activeElement?.matches('input,select')))render();
   else if(route==='hex'&&hexHero===id&&mode==='hex'&&!document.activeElement?.matches('input,select'))render();
  }
 })();
 refreshingBuilds.set(key,task);
 if(windowLayout.docked)queueMicrotask(()=>{if(windowLayout.docked)render();});
 if(buildView&&buildKey(buildView.id,buildView.role,buildView.mode)===key)renderBuild();
 return task;
}
const savedBuild=v=>findSavedBuild(saved.favorites.filter(f=>hexFavoriteIsCurrent(data,f)),v);
const currentBuildFavoriteId=v=>(v.mode==='hex'?`hex-current:${data.patch}:`:'')+buildFavoriteId(v);
const hexFavoriteId=()=>saved.favorites.find(f=>f.type==='hex'&&hexFavoriteIsCurrent(data,f)&&f.champion===hexHero&&[...f.augments].sort().join('-')===[...hexSelected].sort().join('-'))?.id||`hex:${data.patch}:${hexHero||'any'}:${[...hexSelected].sort().join('-')}`;
async function openBuildHexWorkbench(){
 const view=buildView;
 if(!view||view.mode!=='hex'||configurationReadOnly(view,client,taskOwnRole()))throw Error('请回到本人海克斯配置比较强化');
 if(!await chooseHexHero(view.id))return;
 if(buildView!==view||configurationReadOnly(view,client,taskOwnRole()))throw Error('配置窗口已变化，请按当前页面重试');
 view.hexWorkbench=true;renderBuild();
}
function finishHexWorkbenchChange(){if(buildView?.hexWorkbench){renderBuild();return;}closeOverlay();if(!windowLayout.docked){hexTab='handbook';route='hex';}render();}
function renderBuild(){
 if(!buildView)return;
 const binding=buildView.ownQuickBinding,own=binding&&ownQuickBuildIdentity();
 const ownChanged=binding&&(!own||own.gameId!==binding.gameId||own.cellId!==binding.cellId||['id','role','mode'].some(field=>buildView[field]!==own[field]));
 if(ownChanged)buildRenderInteraction.invalidate();
 const followedOwn=buildView.ownQuickBinding&&followOwnQuickBuild();
 if(ownChanged&&buildView.ownQuickBinding&&!followedOwn){
  activeOverlaySelect=null;pendingBuildRender=false;renderedBuildContext=null;
  overlay.innerHTML=`<div class="modal-backdrop drawer-backdrop" data-backdrop="true"><section class="modal drawer" role="dialog" aria-modal="true" aria-label="英雄配置"><header class="modal-header"><h3>我的配置</h3>${button('close','','close','quiet icon-only','aria-label="关闭"')}</header><p class="callout">本人选人已变化，正在同步当前配置；也可关闭后重新打开。</p></section></div>`;
  return;
 }
 if(buildRenderInteraction.defer())return;
 if(buildView.snapshotPreview&&buildView.snapshotSource){
  const conflict=favoriteSnapshotConflict(buildView.snapshotSource),changed=buildChoiceKey(buildView)!==buildView.snapshotKey;
  if(conflict&&changed){for(const field of CONFIGURATION_FIELDS)delete buildView[field];Object.assign(buildView,{conditions:[],coreIndex:0},buildView.snapshotSource.selection);}
  buildView.readOnly=conflict||!!buildView.snapshotSource.missing;buildView.savedSnapshotConflict=conflict;buildView.savedSnapshotMissing=!!buildView.snapshotSource.missing;
  if(!conflict&&!buildView.snapshotSource.missing&&changed){buildView.snapshotPreview=false;delete buildView.snapshotKey;delete buildView.snapshotSource;}
 }
 buildView.readOnly=configurationReadOnly(buildView,client,taskOwnRole());
 const c=champ(buildView.id),b=getBuild(c,buildView.role,data,buildView);
 if(activeOverlaySelect?.isConnected&&overlay.contains(activeOverlaySelect)&&renderedBuildContext===buildSelectionContext(b)&&currentMatchupSelect(activeOverlaySelect)){pendingBuildRender=true;return;}
 activeOverlaySelect=null;pendingBuildRender=false;
 const restoreOverlay=preserveOverlay(overlay),refreshing=refreshingBuilds.has(buildKey(buildView.id,buildView.role,buildView.mode));
 buildView.build=b;maybeRefreshBuild(b.champion,b.role,b.mode);if(!buildView.snapshotPreview&&!b.unavailable&&(!buildView.coreId||buildView.coreId===b.selectedCoreId)){buildView.coreIndex=b.selectedCoreIndex;if(buildView.coreAuto!==true&&!(buildView.mode==='rift'&&buildView.comboId&&(buildView.loadoutId===undefined||buildView.loadoutId==='auto')))buildView.coreId=b.selectedCoreId||undefined;}renderedBuildContext=buildSelectionContext(b);if(!followedOwn&&!buildView.readOnly&&!buildView.snapshotPreview&&!b.unavailable){rememberPreparation(buildSelection());syncPreparedGuide(buildSelection());}
 if(b.unavailable){
  overlay.innerHTML=`<div class="modal-backdrop drawer-backdrop" data-backdrop="true"><section class="modal drawer configuration-drawer recommendation-ui" role="dialog" aria-modal="true" aria-label="英雄配置"><header class="modal-header"><h3>我的配置 · ${e(c.name)}</h3>${button('close','','close','quiet icon-only','aria-label="关闭"')}</header><div class="drawer-content">${companionPlanView(data,{selection:buildSelection(),build:b},saved.favorites,{surface:'build'})}</div></section></div>`;
  if(buildView.savedSnapshotConflict)overlay.querySelector('.drawer-content')?.insertAdjacentHTML('afterbegin','<p class="callout warning">收藏身份与当前阵容不一致，仅供查看；原配置未修改。</p>');if(buildView.savedSnapshotMissing)overlay.querySelector('.drawer-content')?.insertAdjacentHTML('afterbegin','<p class="callout">收藏未保存该成员的配置；这里展示当前资料参考，仅供查看。</p>');restoreOverlay();reflectRunePending();return;
 }
 if(b.mode==='hex'&&buildView.hexWorkbench&&!buildView.readOnly){
  const round=hexRoundForHero(hexRoundSnapshot,b.champion);
  overlay.innerHTML=`<div class="modal-backdrop drawer-backdrop" data-backdrop="true"><section class="modal drawer" role="dialog" aria-modal="true" aria-label="英雄强化比较"><header class="modal-header"><h3>${e(c.name)} · 强化与出装</h3><div class="build-header-actions">${button('build-hex-back','返回配置','arrow','quiet small')}${button('close','','close','quiet icon-only','aria-label="关闭"')}</div></header><div class="drawer-content">${round?renderHexComparison({data,hero:b.champion,options:round.options,owned:round.owned,round,plan:{selection:buildSelection(),build:b},surface:'build'}):'<p class="bottom-note">本局记录已变化，请返回配置重新打开。</p>'}</div></section></div>`;
  restoreOverlay();return;
 }
 const buildSaved=savedBuild(buildView);const runeMap=new Map(data.runes.flatMap(t=>t.slots.flatMap(s=>s.runes.map(r=>[r.id,r]))));const primary=data.runes.find(t=>t.id===b.runePage?.primaryStyleId),secondary=data.runes.find(t=>t.id===b.runePage?.subStyleId);
 if(buildView.mode==='rift'&&buildView.quickConfiguration){
  overlay.innerHTML=`<div class="modal-backdrop drawer-backdrop" data-backdrop="true"><section class="modal drawer configuration-drawer recommendation-ui" role="dialog" aria-modal="true" aria-label="英雄配置"><header class="modal-header"><h3>我的配置</h3><div class="build-header-actions">${buildReturn?button('back-result','','arrow','quiet icon-only','aria-label="返回阵容" title="返回阵容"'):''}${button('close','','close','quiet icon-only','aria-label="关闭"')}</div></header><div class="drawer-content">${rankedCurveLink(client,data,{slots,enemyRoles:saved.draft?.enemyRoles})}${companionPlanView(data,{selection:buildSelection(),build:b},saved.favorites,{surface:'build',heroStatistics:championStatisticsView(client,data,buildSelection()),rankedAdvice:rankedConfigurationAdvice(client,data,buildSelection(),b,saved.draft?.enemyRoles),itemSetStatuses,pending:clientPreparing||runeApplying||!!itemSetPending,refreshing,error:buildErrors.get(buildKey(b.champion,b.role,b.mode)),enemyIds:publicMatchupIds(),opponentId:chosenMatchupOpponent(buildView)?.id||'',publicContext:matchupPreparationContext(),clientControls:clientControls({selection:buildSelection(),build:b},'build')})}</div></section></div>`;
  restoreOverlay();reflectRunePending();return;
 }
 const itemsHTML=items=>`<div class="items-row">${items.map(i=>`<div class="item" title="${e(gameDescription(i.description))}">${asset('item',i.id,i.name)}<span>${e(i.name)}</span><small>${i.gold.total} 金</small>${i.purchaseBase?`<small class="text-green">购买${e(i.purchaseBase.name)}后升级</small>`:''}</div>`).join('')}</div>`;
 let buildHtml=`<div class="modal-backdrop drawer-backdrop" data-backdrop="true"><section class="modal drawer" role="dialog" aria-modal="true" aria-label="英雄配置"><header class="modal-header"><div><h3>符文与出装</h3></div><div class="build-header-actions">${buildReturn?button('back-result','返回这套方案','arrow','quiet small'):''}${button('close','','close','quiet icon-only','aria-label="关闭"')}</div></header><div class="drawer-content"><div class="champ-summary">${portrait(c,'lg')}<div><h2>${e(c.name)}</h2><p>${e(c.title)} · ${e(b.title)}</p><span class="badge green" style="margin-top:7px">${b.mode==='hex'?'海克斯大乱斗':roleName(b.role)}</span> <span class="badge">${e(data.version)}</span></div>${button('reference-hero','技能与改动','book','quiet small',`data-id="${e(c.id)}"`)}</div><div class="toolbar"><select class="select" id="build-role" aria-label="配置位置" ${b.mode==='hex'?'disabled':''}>${ROLES.map(r=>`<option value="${r.id}" ${b.role===r.id?'selected':''}>${r.name}</option>`).join('')}</select><div class="segmented"><button class="segment ${b.mode==='rift'?'active':''}" data-action="build-mode" data-mode="rift">召唤师峡谷</button><button class="segment ${b.mode==='hex'?'active':''}" data-action="build-mode" data-mode="hex">海克斯大乱斗</button></div></div>${rankedCurveLink(client,data,{slots,enemyRoles:saved.draft?.enemyRoles})}${b.mode==='rift'?buildSourceControls(data,{reference:b.reference,champion:b.champion,role:b.role,refreshing}):''}<nav class="build-nav" aria-label="配置内容">${button("build-jump","玩法","","quiet small",'data-section="loadout"')}${button("build-jump","出装","","quiet small",'data-section="items"')}${button(b.mode==='hex'&&!buildView.readOnly?"build-hex-open":"build-jump",b.mode==="rift"?`符文 · ${b.runeOptions.length} 套`:"强化与出装","","quiet small",'data-section="runes"')}${button("build-jump","加点","","quiet small",'data-section="skills"')}${b.mode==='rift'?button('build-jump','对手应对','','quiet small','data-section="opponent"'):''}</nav>${sourceOpponentNotice(b,data,{requested:buildView.sourceOpponent,plan:[buildView.id,buildView.role,buildView.mode].join(':')})}${loadoutSelector(b,data)}${clientControls({selection:buildSelection(),build:b},'build')}${preparationSummary(data,b,c,{own:currentPlayerSelection(client.session,data.champions,slots),appliedKey:runeAppliedKeys.has(runeApplicationKey(c.id,b.role,b.runePage))?runeApplicationKey(c.id,b.role,b.runePage):'',refreshing,error:buildErrors.get(buildKey(b.champion,b.role,b.mode)),selection:buildSelection()})}<div class="guide-launch"><div><b>${guideSelection?.id===b.champion&&guideSelection?.role===b.role&&guideSelection?.mode===b.mode?"已带入指引 · 修改自动同步":"把配置带到本局指引"}</b><p>紧凑小窗 · 鼠标穿透 · ${boot.guideHotkeyAvailable===false?'从托盘呼出':'Ctrl + Shift + G 呼出'}</p></div>${button('open-guide','本局指引','book','primary small',buildView.readOnly?'disabled title="只读配置不替换本人指引"':'')}</div><p class="section-copy">${e(b.tips)}</p>${b.stale?'<div class="callout warning">当前资料版本已更新，这套机制方案尚未完成新版本复核。</div>':''}
 <section class="detail-section" data-build-section="items"><h3>出门购买</h3>${itemsHTML(b.start)}${gearSelector(b,'start')}${b.granted.length?`<p class="bottom-note">位置任务自动给予：${b.granted.map(i=>e(i.name)).join("、")}，不是需要购买的出门装备。</p>`:""}${b.early.length?`<p class="bottom-note">尽早补出：${b.early.map(i=>e(i.name)).join('、')}；按用途和对线安排购买。</p>`:''}${b.support?'<p class="bottom-note">辅助位的云游图鉴由客户端按位置规则提供；没有自动获得时检查游戏模式与位置。完成任务后会升级，后续为它保留一个位置。</p>':''}</section>
 <section class="detail-section" data-build-section="items"><h3>成装路线 <span class="badge">${e(b.source)}</span></h3>${coreRouteChoices(b,b.selectedCoreIndex,data)}${gearSelector(b,'boots')}${itemsHTML(preparationEquipment(data,b,buildSelection()))}${bottomQuestPlanControl(b)}${laterItemSelector(b)}${itemSetControls(c,b,data,{statuses:itemSetStatuses,readOnly:!!buildView.readOnly})}<p class="bottom-note">鞋子可按对线提前购买；后续装备按局势调整。${b.mode==='hex'?'海克斯会改变装备价值，请结合已选强化。':b.role==='bottom'?'下路位置任务完成后，鞋子可移入任务槽，再按对局补第六件成装。':''}${b.missing.length?' 部分装备在当前模式不可用，已从方案中隐藏。':''}</p></section>
 <section class="detail-section"><h3>遇到这些情况</h3><div class="chips">${[['ad','普攻压力大'],['ap','魔法伤害多'],['control','控制多'],['heal','对手回血多'],['burst','容易被秒']].map(([id,n])=>`<button class="chip ${buildView.conditions.includes(id)?'active':''}" data-action="build-condition" data-condition="${id}">${n}</button>`).join('')}</div>${b.adjustments.map(a=>`<div class="callout"><b>${e(a.title)}</b>　${e(a.text)}</div>`).join('')}</section>
 <section class="detail-section" data-build-section="runes"><h3>${b.mode==='hex'?'强化与玩法':'推荐符文'}</h3>${b.runePage?`${runeSelector(b,data)}<div class="rune-columns">${[[primary,b.runePage.selectedPerkIds.slice(0,4)],[secondary,b.runePage.selectedPerkIds.slice(4,6)]].map(([tree,ids])=>`<div class="rune-tree"><h4>${e(tree?.name||'')}</h4>${ids.map((id,i)=>`<div class="rune-row ${tree===primary&&i===0?'keystone':''}" title="${e(gameDescription(runeMap.get(id)?.longDesc))}">${asset('rune',id,runeMap.get(id)?.name)}<span>${e(runeMap.get(id)?.name)}</span></div>`).join('')}</div>`).join('')}</div><div class="shard-row">${b.runePage.selectedPerkIds.slice(6).map(id=>`<span class="shard">${SHARDS[id]}</span>`).join('')}</div>${runeTargetNotice(c)}<div class="detail-actions">${button('apply-runes','用'+e(c.name)+'方案替换符文','check','primary',buildView.readOnly?'disabled title="队友配置仅供查看"':!boot.desktop?'title="桌面版支持应用符文"':'')}</div><p class="bottom-note">点击后直接覆盖一张可编辑符文页，不保留原方案。优先复用上次写入的页，再使用当前页或第一张可编辑页；没有可编辑页时才新建。</p>`:`<p>${b.mode==='hex'?'按局内实际选项比较强化，联动装备仅作购买参考。':'这套符文与当前资料不匹配，暂时不可应用。'}</p>${b.mode==='hex'&&!buildView.readOnly?button('build-hex-open','比较强化与出装','hex','small'):''}`}</section>
 <section class="detail-section" data-build-section="skills"><h3>召唤师技能与加点</h3>${skillSelector(b)}${summonerSelector(b,data,{planKey:[buildView.id,buildView.role,buildView.mode].join(':')})}${b.priority?`<div class="skill-row" style="margin-top:16px">${b.priority.split('').map((s,i)=>`${i?'›':''}<span class="skill-key">${s}</span>`).join('')}<small>升级优先级</small></div>`:''}${b.first?`<p class="bottom-note">前三级参考：${b.first.split('').join(' → ')}。遇到入侵或特殊对线，一级技能按实际情况调整。</p>`:b.attributePlan?'':'<p class="bottom-note">前三级技能请参考游戏内提示，根据对线或入侵情况调整。</p>'}${b.attributePlan?'':'<p class="bottom-note">按所选序列的技能节点升级；没有序列时通常优先大招，特殊机制以游戏内规则为准。</p>'}</section>
 ${b.combo?.play?`<section class="detail-section" data-build-section="combo"><h3>${e(b.combo.title)} · 分阶段配合</h3>${duoPlayView(b.combo.play,{currentPatch:data.patch})}</section>`:''}
 ${buildView.mode==='rift'?`<section class="detail-section" data-build-section="opponent">${matchupTargetView(data,buildView,publicMatchupIds(),chosenMatchupOpponent(buildView)?.id,{status:matchupFocusStatus(buildView)})}${matchupPreparationView(matchupPreparation({data,selection:buildSelection(),enemyIds:publicMatchupIds(),targetId:chosenMatchupOpponent(buildView)?.id,publicContext:matchupPreparationContext(),build:b}),data,{plan:[buildView.id,buildView.role,buildView.mode].join(':'),refresh:opponentRefreshStatus(buildSelection())})}${heroCoachView(heroCoach({data,champion:buildView.id,role:buildView.role,priority:b.priority,enemyId:chosenMatchupOpponent(buildView)?.id,combo:b.combo,stage:b.combo?'key':'opening'}))}</section>`:''}
 ${buildView.mode==='rift'?`<section class="detail-section build-matchups"><h3>位置对阵参考</h3>${matchupView(data,b.reference,{publicEnemies:(client.session?.theirTeam||[]).map(p=>data.champions.find(c=>c.key===p.championId)?.id).filter(Boolean)})}</section>`:''}
 <section class="detail-section build-source"><h3>配置来源</h3><p class="bottom-note">${e(b.sourceNote)}</p>${comboSourceLinks(b.combo?.sources)}${b.reference?`<p class="bottom-note">获取于 ${dateLabel(b.reference.fetchedAt)}。${b.reference.core[b.selectedCoreIndex].samples>0&&b.reference.core[b.selectedCoreIndex].samples<200?'原始核心路线样本较少，尤其适合作为娱乐玩法参考，请结合对线调整。':''}</p>${button('link','查看原始数据','arrow','small',`data-url="${e(b.reference.sourceUrl)}"`)}`:''}${b.mode==='hex'?button('refresh-build',refreshing?'刷新中…':'刷新海克斯配置','refresh','small',refreshing?'disabled':''):''}</section><div class="detail-actions">${button('copy-build','复制配置','copy')}${button('favorite-build',buildSaved?'已收藏 · 点击取消':'收藏配置','star',buildSaved?'saved':'')}</div><p class="bottom-note">玩法提示整理：${e(b.displayRulesDate||b.rulesDate)}；版本出装与机制提示分别维护。</p></div></section></div>`;if(buildView.readOnly)buildHtml=readOnlyConfigurationMarkup(buildHtml);overlay.innerHTML=buildHtml;if(!buildView.readOnly&&buildView.localReference)overlay.querySelector('.drawer-content')?.insertAdjacentHTML('afterbegin','<p class="callout">本机配置参考 · 可编辑，不代表队友当前配置</p>');if(buildView.savedSnapshotConflict)overlay.querySelector('.drawer-content')?.insertAdjacentHTML('afterbegin','<p class="callout warning">收藏身份与当前阵容不一致，仅供查看；原配置未修改。</p>');if(buildView.savedSnapshotMissing)overlay.querySelector('.drawer-content')?.insertAdjacentHTML('afterbegin','<p class="callout">收藏未保存该成员的配置；这里展示当前资料参考，仅供查看。</p>');foldConfigurationSections(overlay);restoreOverlay();reflectRunePending();
}
function showResult(index){if(resultsSignature!==recommendationKey(recommendationInput()))throw Error('推荐条件已变化，请重新推荐');detailResult=results[index];if(!detailResult)throw Error('方案已变化，请重新推荐');resultDraftSignature=resultsSignature;picker=null;buildView=null;buildReturn=null;overlay.innerHTML=resultPlayCard(detailResult,index,data,{favorites:saved.favorites,style});}
function markResultStale(){if(detailResult){const notice=document.getElementById('result-stale');if(notice)notice.hidden=false;overlay.querySelectorAll('[data-action="use-result"],[data-action="replace-member"],[data-action="favorite-result"],[data-action="copy-result"]').forEach(b=>b.disabled=true);}}
// Client status ticks only inspect a recommendation signature. Keep immutable
// source references here; postMessage takes the isolated worker snapshot once.
let roleEvidenceCache=null;
let recommendationBatch=0;
const recommendationFamiliarity=createRecommendationFamiliarityState();
function currentRoleEvidence(){
 const keys=[data.champions,data.runes,data.items,data.buildSources,data.builds,data.patch];
 if(!roleEvidenceCache||keys.some((value,index)=>value!==roleEvidenceCache.keys[index]))roleEvidenceCache={keys,value:buildRoleEvidence(data)};
 return roleEvidenceCache.value;
}
function recommendationInput(refreshFamiliarity=false,operation=null){
 // A recommendation keeps the last range for this exact public draft. Its
 // display freshness and every client write still require a fresh read.
 const ownRole=taskOwnRole();
 const at=Date.parse(client.eligibility?.receivedAt),now=Date.now(),referenceTime=Number.isFinite(at)?Math.min(now,at+15000):now;
 const eligibility=localPickEligibility(client,slots,data.champions,{scope,soloRole,playerPosition:saved.draft?.playerPosition,now:referenceTime});
 const includePreselected=includePublicPreselection(),confirmed=clientRecommendationDraft(slots,client.connected?client.session:null,data.champions,{includePreselected,ownRole}),session=confirmed.session,claiming=activeRoleClaim(positionClaim,client),singleParty=['party','context'].includes(scope)&&slots.filter(s=>s.party).length===1&&slots.find(s=>s.party)?.role===ownRole;
 let contextSession=!includePreselected&&(scope==='solo'||draftComparing)&&session?{...session,myTeam:session.myTeam.map(p=>p.cellId===session.localPlayerCellId?{...p,championPickIntent:0}:p)}:session;
 const currentPlan=automaticCreativePlan(activeCreativePlan,data.catalogInfo?.status,data.patch);
 let base=draftComparing||scope==='solo'||singleParty?comparisonDraft(confirmed.slots,currentPlan,session,data.champions):confirmed.slots;
 if(!includePreselected&&(claiming||singleParty||scope==='solo'))({slots:base,session:contextSession}=editableLocalDraft(base,session,data.champions,ownRole));
 const contextSlots=recommendationDraft(base,contextSession,data.champions,{ownRole,party:currentParty(),confirmedOnly:true,includePreselected,bans:clientBans,disabled:client.eligibility?.disabled||[],eligibleByRole:eligibility.eligibleByRole});
 const own=currentPlayerSelection(contextSession,data.champions,base);
 const knownPicks=new Set((contextSession?.myTeam||[]).map(player=>data.champions.find(champion=>Number(champion.key)===Number(player.championId))?.id).filter(Boolean));
 const publicPicks=[...new Set([...unassigned.map(p=>p.champion),...unassignedPublicPicks(base,contextSession,data.champions).map(p=>p.champion)])].filter(id=>!contextSession||knownPicks.has(id));
 const liveFamiliarity=roomFamiliarityContext({client,room,slots:contextSlots,scope,ownRole,summary:championUsage,mass:saved.preferences.familiarityMass});
 const input={includePreselected,rankedDraft:resolvedRankedDraft(client,data,saved.draft?.enemyRoles),randomSeed:String(publicClientGameId(client)||recommendationSessionSeed)+(recommendationBatch?":batch:"+recommendationBatch:""),clientSession:contextSession,party:currentParty(),soloRole,soloChampion:scope==='solo'?(own?.id||base.find(s=>s.role===soloRole&&s.locked)?.champion||null):null,slots:contextSlots,champions:data.champions,builds:data.builds,pairStatistics:data.pairStatistics,buildSource:data.buildSource,patch:data.patch,sourceRoles:currentRoleEvidence(),style,scope,pool:saved.preferences.pool,poolMode:saved.preferences.poolMode,play:saved.preferences.play,rolePools:saved.preferences.rolePools,catalog:data.catalog,catalogStatus:data.catalogInfo?.status,linkReviewContext:{baseKind:data.catalogInfo?.baseKind,combinationOrigins:data.catalogInfo?.combinationOrigins,publicIds:data.catalogInfo?.linkOrigins,status:data.catalogInfo?.linkStatus},excluded:[...saved.excluded],publicBans:clientBans,eligibleByRole:eligibility.eligibleByRole,confirmedPick:localPickLocked(session)?eligibility.confirmedPick:null,publicPicks,enemy:client.session?.allowDuplicatePicks===false?publicMatchupIds():[],visibleEnemies:publicMatchupIds(),creativePlan:draftComparing?null:currentPlan,catalogChoice:draftComparing?null:saved.draft?.catalogChoice,version:data.version,catalogVersion:data.catalog.version,limit:6,offset};
 input.ownRole=ownRole;
 input.fitSlots=recommendationDraft(slots,client.connected?client.session:null,data.champions,{ownRole,party:currentParty()});input.fitSession=client.connected?client.session:null;
 const captured=operation?.captured===true;
 if(operation){
  const identity=recommendationConditionsKey(input),refs=RECOMMENDATION_FACTORY_FIELDS.map(field=>input[field]);
  if(captured){
   if(operation.generation!==recommendationFactoryGeneration||operation.identity!==identity||operation.binding!==liveFamiliarity.bindingKey||operation.seed!==input.randomSeed||refs.some((value,index)=>value!==operation.refs[index]))return null;
  }else Object.assign(operation,{generation:recommendationFactoryGeneration,identity,binding:liveFamiliarity.bindingKey,seed:input.randomSeed,refs});
 }
 // Reuse only this operation's already confirmed freeze condition. Current
 // probes still rebuild all effective picks/roles/owners and verify data
 // revision plus references, without repeatedly sorting the whole build set.
 const condition=captured?operation.condition:recommendationKey(input)+'|'+liveFamiliarity.bindingKey;
 if(operation&&!captured)Object.assign(operation,{captured:true,condition});
 return {...input,factoryGeneration:recommendationFactoryGeneration,communityAfter,...recommendationFamiliarity.read({...liveFamiliarity,condition},refreshFamiliarity)};
}
function useCatalogResult(result){if(hasDataRevision(result))return;cancelRecommendation();dataState.local({catalog:result.catalog,catalogInfo:result.info});results=[];offset=0;render();}
function rolePoolsDialog(){closeOverlay();overlay.innerHTML=`<div class="modal-backdrop" data-backdrop="true"><section class="modal" role="dialog" aria-modal="true" aria-label="各位置英雄池"><header class="modal-header"><div><h2>各位置英雄池</h2><p>只限制本次需要推荐的位置，保留已经锁定的英雄。</p></div>${button('close','','close','quiet icon-only','aria-label="关闭"')}</header><div class="panel-body">${ROLES.map(r=>`<div class="setting-row"><div><b>${r.name}</b><p>${saved.preferences.rolePools[r.id].heroes.map(id=>e(champ(id)?.name||id)).join('、')||'未设置英雄池'}</p></div><select class="select" data-role-pool-mode="${r.id}" aria-label="${r.name}英雄池模式">${[['off','全部英雄'],['prefer','优先这个池'],['only','仅使用这个池']].map(([id,name])=>`<option value="${id}" ${saved.preferences.rolePools[r.id].mode===id?'selected':''}>${name}</option>`).join('')}</select>${button('role-pool-edit','选英雄','','small',`data-role="${r.id}"`)}</div>`).join('')}<p class="bottom-note">与全局英雄池同时限制时取交集；空池设为“仅使用”会提示你调整。</p></div></section></div>`;}
function showAugment(id){refreshHexNotes();if(!isCurrentHexData(data)&&!isReadableHexData(data)){toast(HEX_DATA_PENDING,true);return;}const activeHero=windowLayout.docked?currentHexRound()?.hero||hexHero:hexHero;const poolRow=hexHeroPool({data,hero:activeHero,round:hexPoolRound,mechanism:hexMechanism}).rows.find(r=>r.id===id);const actual=hexOptions.includes(id)||hexOwned.includes(id),a=hexAugmentReference((actual?data.augments:hexHandbookAugments(data)).find(x=>x.id===id),{patch:data.patch});if(!a||!hexAugmentAcquisition(data,a).displayable)return;const acquisition=hexAugmentAcquisition(data,a),detail=hexAugmentDetail(a);picker=null;buildView=null;detailResult=null;overlay.innerHTML=`<div class="modal-backdrop" data-backdrop="true"><section class="modal augment-modal" style="width:530px" role="dialog" aria-modal="true" aria-label="强化详情" ${currentHexRound()?`data-hex-context="${e(currentHexRound().context)}" data-hex-revision="${currentHexRound().revision}"`:''}><header class="modal-header"><div class="augment-title">${asset('augment',a.id,a.name)}<div><h2>${e(a.name)}</h2><span class="rarity-${a.rarity}">${rarityName[a.rarity]}</span></div></div>${button('close','','close','quiet icon-only','aria-label="关闭"')}</header><div class="panel-body"><p class="section-copy" style="white-space:pre-line">${e(detail.description||'已确认收录于当前海克斯大乱斗模式清单。详细效果尚未补充，以游戏内说明为准。')}</p>${a.review?`<p class="bottom-note">${e(a.review.label)} · ${e(a.review.note)} ${button('link','官方依据 ↗','','quiet small',`data-url="${e(a.review.sourceUrl)}"`)}</p>`:''}${detail.partial?'<p class="bottom-note">部分动态数值和适用技能以局内为准。</p>':''}${acquisition.kind==='unknown'?`<p class="bottom-note">${e(acquisition.note)}</p>`:''}<div class="callout">${hexPoolBadge(poolRow)}<p>${e(poolRow?.reason||'英雄与轮次资格尚未确认。')}</p>${poolRow?.sourceUrl?button('link','查看池资料来源 ↗','','quiet small',`data-url="${e(poolRow.sourceUrl)}"`):''}</div></div>${acquisition.manualOption?`<footer class="modal-footer augment-actions">${button('compare-augment',hexOptions.includes(id)?'移出本次比较':'加入本次比较','hex','',`data-id="${id}"`)}${button('own-augment',hexOwned.includes(id)?'本局已选':'标记本局已选','check','',`data-id="${id}" ${hexOwned.includes(id)?'disabled':''}`)}${hexCurrentAugmentIds(data,[id]).length?button('toggle-augment',hexSelected.includes(id)?'移出我的备选':'加入我的备选',hexSelected.includes(id)?'close':'check','primary',`data-id="${id}"`):''}</footer>`:''}</section></div>`;}

recommendationRunner=createRecommendationRunner(()=>new Worker(new URL('./recommend-worker.mjs',import.meta.url),{type:'module'}));
window.addEventListener('pagehide',()=>recommendationRunner.dispose());
function calculateRecommendation(input,accept=()=>true,sliceOnly=false){
 const task=recommendationRunner.run(input,{manualAcceptance:true,sliceOnly,snapshotRevision:input.factoryGeneration});activeRecommendation=task;
 return task.promise.then(rows=>{
  // Search progress and the visible page commit together. A response rejected
  // by the current draft guard destroys the worker instead of skipping rows.
  try{if(!accept(rows)||!task.accept())throw Object.assign(Error('条件已变化'),{cancelled:true});}catch(error){task.cancel();throw error;}
  return {rows,search:task.search};
 }).finally(()=>{if(activeRecommendation===task)activeRecommendation=null;});
}
async function generate(next=false,automatic=false){
 if(generating)return;clearTimeout(autoRecommendTimer);autoRecommendTimer=null;cancelRecommendationReveal();recommendationError='';const run=++recommendationRun;let reveal=false,retry=false,prepareNextGuard=()=>false;generating=true;render();
 try{
  const deadline=performance.now()+1200;
  if(next)recommendationBatch++;
  offset=0;const operation={},input=recommendationInput(!automatic,operation);input.continueSearch=next||recommendationSearchActive;input.newRecommendationPage=next;
  const signature=recommendationKey(input);
  const conditionIdentity=recommendationConditionsKey(input);
  const current=()=>{if(run!==recommendationRun||input.factoryGeneration!==recommendationFactoryGeneration)return false;const fresh=recommendationInput(false,operation);return !!fresh&&conditionIdentity===recommendationConditionsKey(fresh);};
  prepareNextGuard=()=>resultsSignature===signature&&current();
  const accept=rows=>{if(!current())return false;for(const row of rows)resultCreativePlan(row);return true;};
  let page=await calculateRecommendation(input,accept),slices=1;
  recommendationSearchActive=!!page.search;
  if(page.search?.restarted)toast('搜索会话已重启，从头查找');
  let emptyPages=page.search?.complete&&!page.rows.length?1:0;
  // Each worker slice shares one page-size scoring budget across all lanes.
  // Pending draws retain their original heroes; a slow draw is never rerolled.
  // A ready recipe should not end the first slice before ordinary candidates get a chance.
  const needsNormalCandidate=()=>slices===1&&page.rows.length===1&&page.rows[0].communityRecommendation===true;
  while(page.search&&(!page.search.complete||!page.rows.length&&!page.search.exhausted)&&(!page.rows.length||needsNormalCandidate()||page.search.communityPending&&!page.search.prepared)&&!page.search.capacity&&emptyPages<3&&slices<192&&performance.now()<deadline){
   // Yield between slices so client sync, picks and cancellation can run.
   await new Promise(resolve=>setTimeout(resolve,0));if(!current())throw Object.assign(Error('条件已变化'),{cancelled:true});
   page=await calculateRecommendation({...input,continueSearch:true},accept,true);slices++;
   if(page.search?.complete&&!page.rows.length)emptyPages++;
  }
  const result=page.rows;
  if(!current())throw Object.assign(Error('条件已变化'),{cancelled:true});
  if(result.length&&page.search?.communityAfter)communityAfter=page.search.communityAfter;
  if(page.search&&!page.search.complete){
   // A partial page stays owned by the session and is returned again on resume.
   // Keep the preceding cards if no new draw has completed yet.
   if(result.length){results=result;showAllCandidates=false;}
   resultsSignature=signature;
   if(page.search.capacity){recommendationRunner.dispose();recommendationSearchActive=false;recommendationError='搜索缓存已满，下次重新搜索';}
   else recommendationError=result.length?'':'暂未找到达标方案，可换一批';
   return;
  }
  if(!result.length&&results.length){resultsSignature=signature;recommendationError=page.search?.preferenceConflict?'英雄偏好与所选玩法无匹配':page.search?.exhausted?'当前范围已搜索完，保留上一批':'暂无新候选，保留上一批';return;}
  results=result;showAllCandidates=false;resultsSignature=signature;
  if(page.search?.fallback)recommendationError='暂无所选玩法，显示其他匹配';
  if(!result.length)recommendationError=page.search?.preferenceConflict?'英雄偏好与所选玩法无匹配':page.search?.exhausted?'当前范围已搜索完，可调整选人条件':'本批暂无达标候选，可继续查找';if(!results.length)toast(recommendationError,true);else reveal=true;
 }catch(err){if(run===recommendationRun){if(err.cancelled){autoRecommendationKey='';recommendationSearchActive=false;communityAfter='';markResultStale();results=[];resultsSignature='';retry=true;}else{recommendationError=err.message;toast(err.message,true);}}}finally{if(run===recommendationRun){generating=false;render();if(retry)queueCompanionRecommendation();else if(recommendationSearchActive&&prepareNextGuard())recommendationRunner.prepareNext();}}
}
const sync=createClientSync(performSync);
const recommendationSessionSeed=crypto.randomUUID();
let sharedClient=null;
async function performSync(manual=true,fresh=false){
 const previousClient=client,previousOwn=client.session?.myTeam?.find(p=>p.cellId===client.session.localPlayerCellId),previousOwnIntent=previousOwn?.championId||previousOwn?.championPickIntent||0;
 lastSyncStarted=Date.now();
 try{
 syncing=true;manualSyncing=manual;const before=lastRenderedClient||clientRenderIdentity(client),previousMatchups=matchupContext(),previousPhase=client.phase,previousRecommendation=recommendationKey(recommendationInput());let changed=false,newGame=false;if(manual)render();
 try{
   await saveChain;const incoming=sharedClient;sharedClient=null;const received=!manual&&!fresh&&incoming?incoming:await api.client(manual||fresh);
   client=sharedClient||received;sharedClient=null;history.observeClient({...client,historySession:championUsage?.session||''});if(route==='history')history.autoLoadOwn(client,championUsage).catch(()=>{});ongoing.observeClient(client);drainExternalState();
  if(positionClaim&&!positionClaim.pending&&!activeRoleClaim(positionClaim,client)){
   if(localPickLocked(client.session)&&preparationGameId(client)===positionClaim.gameId)draftComparing=false;
   positionClaim=null;
  }
  const selectionContext=client.selectionContext||'';if(api.matchupFocus&&lastMatchupSession!==selectionContext){matchupTargets.clear();lastMatchupSync='';}lastMatchupSession=selectionContext;
  const matchupGame=publicClientGameId(client)||'';
  if(matchupGame&&lastMatchupGame&&matchupGame!==lastMatchupGame||client.phase==='ChampSelect'&&!['Offline','ChampSelect'].includes(previousPhase)||['None','Lobby','Matchmaking','ReadyCheck'].includes(client.phase))matchupTargets.clear();
  if(matchupGame)lastMatchupGame=matchupGame;
  if(client.connected&&client.receivedAt)lastClientRead=client.receivedAt;else if(lastClientRead)client.receivedAt=lastClientRead;
  if(manual&&client.needsElevation){toast('正在等待 Windows 权限确认…');client=await api.authorizeClient();}
  const draftContext=reconcileClientDraft({...saved.draft,slots,style,scope,soloRole},publicClientGameId(client),saved.guide?.match?.gameId,{phase:client.phase,previousPhase});
  if(draftContext.changed){saved.draft=draftContext.draft;slots=saved.draft.slots;soloRole=saved.draft.soloRole;changed=true;if(draftContext.newGame){newGame=true;clearSelectionUi();if(activeCreativePlan&&!saved.draft.creativePlan)creativePlanNotice='新局已开始，原组合不会自动沿用；可以从收藏重新选择。';activeCreativePlan=saved.draft.creativePlan||null;pendingIntentPreparation=null;companionPreview=null;matchupTargets.clear();unassigned=[];}persist({derived:!manual});}
  if(client.session){
   if(!positionClaim){positionClaim=restoredRoleClaim(saved.draft?.preselection,client,data.champions);if(positionClaim){draftComparing=true;companionTab='recommend';companionPreview=null;lastTaskSelection=null;}}
   if(!validPartyCount(saved.draft?.partyCount)){
    const count=selectionPartyCount(client,previousClient);
    slots=reconcilePartyRange(slots,client.session,data.champions,{count,party:currentParty(),ownRole:taskOwnRole(),roleOrder:currentRankedRoles(),initial:true});
    scope='party';saved.draft={...saved.draft,scope,partyCount:count};changed=true;
   }
   const referenceScope=selectionReferenceScope(saved.draft,client);if(referenceScope){scope=referenceScope.scope;saved.draft={...saved.draft,scope,referenceQueue:referenceScope.queue};changed=true;}
   const nextOwn=client.session.myTeam.find(p=>p.cellId===client.session.localPlayerCellId),nextOwnIntent=nextOwn?.championId||nextOwn?.championPickIntent||0;
   // Only the explicitly requested hover belongs to this operation. A player
   // changing or clearing it in the client must still replace the old plan.
   const expectedHover=(candidatePreparing||clientPreparing)&&nextOwnIntent===champ(preparationTarget?.id)?.key;
   const ownIntentChanged=previousOwnIntent!==nextOwnIntent&&!expectedHover;
   if(ownIntentChanged)lastTaskSelection=null;
   // Recognizing a party updates its members, not an explicit recommendation scope.
   const merged=mergeClientSession(slots,client.session,data.champions,clientSyncOptions());merged.slots=restorePlayerPosition(merged.slots,client.session,data.champions,saved.draft?.playerPosition);merged.unassigned=unassignedPublicPicks(merged.slots,client.session,data.champions);
   if(ownIntentChanged){
    const currentId=data.champions.find(c=>c.key===nextOwnIntent)?.id,role=taskOwnRole();
    merged.slots=merged.slots.map(s=>{
     if(s.role!==role||s.champion===currentId||!s.automaticPosition||s.manualPosition||Number.isInteger(s.clientCellId)&&s.clientCellId!==client.session.localPlayerCellId)return s;
     const {automaticPosition,publicIntent,...rest}=s;return {...rest,champion:null,locked:false};
    });
   }
   // Merging re-adds client metadata, so key order differs from the saved copy; compare content only or every sync repaints and re-saves.
   changed=changed||canonicalJSON(slots)!==canonicalJSON(merged.slots)||JSON.stringify(unassigned)!==JSON.stringify(merged.unassigned);slots=merged.slots;changed=reconcileCreativePlan({ownIntentChanged})||changed||ownIntentChanged;unassigned=merged.unassigned;{
    const own=currentPlayerSelection(client.session,data.champions,slots),player=client.session.myTeam.find(p=>p.cellId===client.session.localPlayerCellId);
    // The client declares a lane before the player chooses a champion.
    const role=manualPlayerSlot(slots,client.session.localPlayerCellId)?.role||(saved.draft?.playerPosition?.cellId===client.session.localPlayerCellId?saved.draft.playerPosition.role:null)||(own?.positionKnown?own.role:null)||CLIENT_POSITION_ROLES[String(player?.assignedPosition||'').toUpperCase()];
    if(role&&soloRole!==role){soloRole=role;changed=true;}
   }
   const keys=new Map(data.champions.map(c=>[c.key,c.id]));
   const nextEnemy=client.session.theirTeam.map(p=>keys.get(p.championId)).filter(Boolean),nextBans=client.session.bans.map(id=>keys.get(id)).filter(Boolean);
   if(JSON.stringify(enemy)!==JSON.stringify(nextEnemy)||JSON.stringify(clientBans)!==JSON.stringify(nextBans))changed=true;
   enemy=nextEnemy;clientBans=nextBans;if(changed)persist({derived:!manual});
   const matchupOwn=currentPlayerSelection(client.session,data.champions,slots),ownKey=matchupOwn?matchupTargetKey({...matchupOwn,mode:client.mode?.id}):'';
   if(lastMatchupOwn&&lastMatchupOwn!==ownKey){matchupTargets.clear();lastMatchupSync='';}lastMatchupOwn=ownKey;
   for(const [key,target] of matchupTargets)if(target&&!enemy.includes(target)){matchupTargets.delete(key);lastMatchupSync='';}
   const ownPlan=myPreparation();if(ownPlan&&matchupTargets.has(matchupTargetKey(ownPlan.selection)))syncMatchupFocus(ownPlan.selection,matchupTargets.get(matchupTargetKey(ownPlan.selection)));
   if(pendingIntentPreparation){const prepared=myPreparation();if(prepared){const intended=pendingIntentPreparation;pendingIntentPreparation=null;if(pendingIntentPlanId===(activeCreativePlan?.id||'')&&['id','role','mode'].every(field=>intended[field]===prepared.selection[field])){rememberPreparation(intended);syncPreparedGuide(intended);}}}
   if(manual)toast((unassigned.length?'读取成功，部分英雄需要你确认位置':'选人信息已同步')+(merged.markedLocalChanged?' · 已按客户端标出你的分路':''));
  }else{
   if(client.connected&&['None','Lobby','Matchmaking','ReadyCheck'].includes(client.phase)){
    if(saved.draft?.playerPosition){delete saved.draft.playerPosition;changed=true;persist({derived:!manual});}
    const cleaned=clearClientPicks(slots),ranged=saved.preferences.autoParty!==false?reconcilePartyRange(cleaned,null,data.champions,{count:initialPartyCount(client.party),party:currentParty(),ownRole:saved.draft?.preselection?.role||'',initial:true}):cleaned;if(JSON.stringify(ranged)!==JSON.stringify(slots)){slots=ranged;changed=true;persist({derived:!manual});}
   }
   if(enemy.length||clientBans.length||unassigned.length){enemy=[];clientBans=[];unassigned=[];changed=true;}
   if(manual)toast(client.message,!client.connected);
  }
 }catch(err){client={connected:false,phase:'Offline',message:err.message,...(lastClientRead?{receivedAt:lastClientRead}:{})};if(manual)toast(err.message,true);}
 finally{scheduleRoomPublish();if(previousPhase==='ChampSelect'&&client.phase!=='ChampSelect')cancelRecommendation();if(newGame||previousRecommendation!==recommendationKey(recommendationInput())){markResultStale();cancelRecommendation();results=[];offset=0;changed=true;}changed=runeAppliedKeys.observe(client)||changed;await saveChain;syncing=false;manualSyncing=false;if(manual||changed||before!==clientRenderIdentity(client)){
  // A background status tick must not replace an active search field while typing.
  if(dragPick)pendingDragRender=true;else if(manual||activeAppSelect||windowLayout.docked&&changed||!document.activeElement?.matches('input,select'))render();
  else if(!windowLayout.docked)refreshMainSidebar();
  if(buildView&&(renderedBuildContext!==buildSelectionContext(buildView.build)||previousMatchups!==matchupContext()))renderBuild();
 }}
 refreshClientClock();queueCompanionRecommendation();prefetchRankedDraft().catch(()=>{});if(sharedClient?.receivedAt&&sharedClient.receivedAt===client.receivedAt&&sharedClient.gameDisplay===client.gameDisplay&&sharedClient.gameDisplayPending===client.gameDisplayPending)sharedClient=null;if(sharedClient)setTimeout(()=>sync(false),0);
 }finally{syncing=false;manualSyncing=false;}
}
function reflectRunePending(){
 reflectItemSetPending();
 if(clientPreparing)for(const control of document.querySelectorAll('[data-action="client-prepare"],[data-action="my-runes"],[data-action="apply-runes"],[data-action="import-item-set"],[data-action="authorize-item-set"]'))control.disabled=true;
 if(runeApplying)for(const button of document.querySelectorAll('[data-action="my-runes"],[data-action="apply-runes"]')){button.disabled=true;button.textContent='正在替换…';}
}
function reflectItemSetPending(){
 if(itemSetPending)for(const control of document.querySelectorAll('[data-action="import-item-set"],[data-action="export-item-set"],[data-action="authorize-item-set"]')){control.disabled=true;if(control.dataset.action===itemSetPending)control.textContent=itemSetPending==='import-item-set'?'正在导入…':'正在导出…';}
}
async function useItemSet(action,el){
 if(itemSetPending||clientPreparing)throw Error('装备集正在处理，请等待本次操作完成');
 const authorize=action==='authorize-item-set';if(authorize)action='import-item-set';
 const plan=el.dataset.itemsetView==='task'?ownTaskPreparation():el.dataset.itemsetView==='companion'?companionPreparation():buildView?{selection:buildView,build:buildView.build}:null;
 if(!plan||el.dataset.plan!==[plan.selection.id,plan.selection.role,plan.selection.mode].join(':'))throw Error('方案已变化，请核对当前英雄后重试');
 if(action==='import-item-set'&&readOnlyPreparation(el.dataset.itemsetView==='companion'?'companion':'build',plan))throw Error('当前是只读配置，可导出参考；请回到本人的准备操作导入');
 const itemSet=createItemSet(champ(plan.selection.id),plan.build,data),key=JSON.stringify(itemSet),gameId=preparationGameId(client);
 if(el.closest('[data-itemset-fingerprint]')?.dataset.itemsetFingerprint!==key)throw Error('装备方案已变化，请查看当前方案后重新点击');
 itemSetPending=action;itemSetStatuses.set(key,{text:authorize?'正在等待 Windows 权限确认…':action==='import-item-set'?'正在写入当前装备集…':'正在导出当前装备集…'});render();if(buildView)renderBuild();
 try{
  if(authorize)await api.authorizeClient();
  const result=await (action==='import-item-set'?api.importItemSet(itemSet):api.exportItemSet(itemSet));
  const text=action==='import-item-set'?itemSetSuccessStatus(result).text:result.exported?'已导出 JSON，可在客户端“藏品 → 装备”中导入。':'已取消导出，当前方案保留。';
  const current=action!=='import-item-set'||gameId===preparationGameId(client)&&(!result.preparationRevision||result.preparationRevision>=preparationRevision);
  if(current)itemSetStatuses.set(key,{...itemSetStatuses.get(key),text});if(current&&action==='import-item-set'&&el.dataset.itemsetView==='companion')returnToTeamAfterPreparation(plan.selection);toast(current?(result.title?text+' '+result.title:text):'装备集操作已结束，选人或配置已变化，请重新核对。');
 }catch(error){const text=String(error.message||'装备集操作未完成').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,'');itemSetStatuses.set(key,{text:text+(action==='import-item-set'&&!text.includes('导出')?'；可点击“导出 JSON”手动导入。':''),error:true,needsAuthorization:text.includes('Windows 权限')||text.includes('连接授权')});toast(text,true);
 }finally{itemSetPending='';while(itemSetStatuses.size>50)itemSetStatuses.delete(itemSetStatuses.keys().next().value);render();if(buildView)renderBuild();}
}
async function applyPreparedRunes(page,ticket,notice=null){
 const result=await api.applyRunes(page,runeWriteContext(client),notice);
 await sync(false,{fresh:true});
 const confirmed=runeAppliedKeys.confirm(ticket)||runeAppliedKeys.confirmShared(ticket,result.preparationRevision,preparationRevision);
 toast(confirmed?'本次已应用：'+result.name:'符文写入已完成，但选人或连接已变化；请在客户端核对后重新应用',!confirmed);
 return confirmed;
}
async function checkAppUpdate(silent=false){
 if(['checking','downloading','verifying','installing'].includes(appUpdate.phase))return;
 appUpdate={phase:'checking',release:null,received:0,total:null,error:'',via:null};if(!silent)render();
 const cleanError=message=>String(message||'请稍后重试').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,'');
 try{
  const snapshot=await api.checkAppUpdate(silent);
  if(appUpdate.phase==='checking')appUpdate={phase:snapshot.phase,release:snapshot.release||null,received:snapshot.received||0,total:snapshot.total??null,kind:snapshot.kind||snapshot.record?.kind||'full',via:snapshot.via||null,error:snapshot.error||'',...(snapshot.record?{record:snapshot.record}:{}),...(snapshot.dismissed?{dismissed:true}:{})};
  if(['available','current','ready','paused'].includes(snapshot.phase)){saved.preferences.lastAppUpdateCheck=new Date().toISOString();persist();}
  if(!silent){if(snapshot.phase==='available')toast(`发现新版 v${snapshot.release.version}，可下载安装`);else if(snapshot.phase==='ready')toast(snapshot.record?.kind==='incremental'?'增量更新已就绪，可安装更新':'新版安装包已就绪，可退出并安装');else if(snapshot.phase==='paused')toast('已找到上次下载，可继续下载');else if(snapshot.phase==='current')toast('软件已是最新版本');else toast('软件更新检查未完成：'+cleanError(snapshot.error),true);}
 }catch(err){appUpdate={phase:'error',release:null,received:0,total:null,error:cleanError(err.message),via:null};if(!silent)toast('软件更新检查未完成：'+appUpdate.error,true);}
 finally{if(route==='settings'||!silent)render();}
}
let updateMirrorSave=null,updateMirrorError=null,appUpdateStart=null;
function saveUpdateMirror(value){
 saved.preferences.updateMirror=value;
 const request=persist({throwOnError:true});updateMirrorSave=request;updateMirrorError=null;
 const settled=error=>{if(updateMirrorSave===request){updateMirrorSave=null;updateMirrorError=error||null;}};request.then(()=>settled(),settled);
 return request;
}
async function downloadAppUpdate(){
 if(appUpdateStart)return;
 const request={previous:{...appUpdate},waitingSource:true};appUpdateStart=request;appUpdate={...appUpdate,phase:'downloading',error:''};render();
 try{
  while(updateMirrorSave){await updateMirrorSave;if(appUpdateStart!==request)return;}
  if(appUpdateStart!==request)return;
  if(updateMirrorError)throw updateMirrorError;
  request.waitingSource=false;await api.downloadAppUpdate();
 }catch(err){
  if(appUpdateStart!==request)return;
  if(updateMirrorError===err)updateMirrorError=null;
  const prev=appUpdate;appUpdate={phase:'error',release:request.previous.release,received:0,total:null,error:String(err.message||'下载未完成').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,''),via:prev.via||null,fallbackNotice:prev.fallbackNotice||false};render();toast(appUpdate.error,true);
 }finally{if(appUpdateStart===request)appUpdateStart=null;}
}
async function stopAppUpdateDownload(pause=false){
 const request=appUpdateStart?.waitingSource?appUpdateStart:null;
 if(request){appUpdateStart=null;appUpdate={...request.previous,phase:pause?'paused':'cancelling',error:''};render();if(pause)return;}
 try{
  await (pause?api.pauseAppUpdate():api.cancelAppUpdate());
  if(request&&!appUpdateStart&&appUpdate.phase==='cancelling'){appUpdate={...request.previous,phase:'available',error:''};render();}
 }catch(err){
  const error=String(err.message||'操作未完成').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,'');
  if(request&&!appUpdateStart&&appUpdate.phase==='cancelling'){appUpdate={...request.previous,error};render();}
  toast(error,true);
 }
}
async function installAppUpdate(){
 if(appUpdate.phase!=='ready')return;
 const prev=appUpdate;appUpdate={...prev,phase:'installing',error:''};render();
 try{const r=await api.installAppUpdate();if(r?.dryRun){appUpdate=prev;render();toast('已记录安装演练，未真实拉起安装程序');}}
 catch(err){
  const error=String(err.message||'安装未启动').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,'');
  appUpdate={...(appUpdate.phase==='installing'?prev:appUpdate),error};if(route==='settings')render();toast(error,true);
 }
}
async function updateData(silent=false){
 if(updating)return;updating=true;updateMessage='正在检查官方版本';if(!silent)render();
 saved.preferences.lastCheck=new Date().toISOString();persist();
 try{const next=await dataOperation(api.updateData());if(!hasDataRevision(next)){dataState.local(next.data,{replace:true});markResultStale();cancelRecommendation();results=[];}updateMessage='已检查，当前资料 '+data.version;if(!silent)toast(next.imageCache?.failed?'资料已更新；部分新增图片暂未缓存，联网时仍可查看':'基础资料已检查，收藏和偏好已保留');}
 catch(err){updateMessage='更新未完成，继续使用本地资料';if(!silent)toast('更新失败，继续使用本地资料：'+err.message,true);}
 finally{updating=false;if(!document.activeElement?.matches('input,select'))render();if(buildView){renderBuild();maybeRefreshBuild(buildView.id,buildView.role,buildView.mode);}if(hexHero)maybeRefreshBuild(hexHero,profile(champ(hexHero)).roles[0],'hex');}
}
async function changeFavorites(next,message){
 if(favoriteSaving)throw Error('收藏正在保存，请稍候再操作');
 favoriteSaving=true;saved.favorites=next;render();
 try{await persist({throwOnError:true});toast(message);}
 catch(error){throw Error('收藏未保存，已保留原收藏：'+error.message);}
 finally{favoriteSaving=false;render();if(buildView)renderBuild();}
}
async function addFavorite(fav){const index=saved.favorites.findIndex(f=>f.id===fav.id);if(index>=0){await changeFavorites(saved.favorites.filter((_,i)=>i!==index),'已取消收藏');}else{if(saved.favorites.length>=500)throw Error('收藏已达到 500 项，请先移出一项再收藏');await changeFavorites([{...fav,version:data.version,createdAt:new Date().toISOString()},...saved.favorites],'已收藏，下次就玩这套');}}

function finishDrag(){
 dragPick=null;document.querySelectorAll('.drop-ready,.drag-origin').forEach(el=>el.classList.remove('drop-ready','drag-origin'));
 if(pendingDragRender){pendingDragRender=false;render();}
}
function dragElementPick(element){
 const raw=element?.dataset.dragOwner??element?.dataset.dragCell;
 return {champion:element?.dataset.id||null,cellId:raw===undefined||raw===''?undefined:Number(raw)};
}
document.addEventListener('dragstart',event=>{
 const el=event.target.closest('[data-drag-role],[data-drag-cell]');if(!el||route!=='draft'&&!windowLayout.docked||el.getAttribute('draggable')==='false')return;
 const displayed=!!el.closest('.companion-shell'),roster=displayed?companionDisplayRoster():slots;
 const pick=el.dataset.dragRole?roster.find(s=>s.role===el.dataset.dragRole):unassigned.find(p=>p.cellId===Number(el.dataset.dragCell));
 if(!pick?.champion){event.preventDefault();return;}
 const shown=dragElementPick(el);
 if(shown.champion!==pick.champion||shown.cellId!==(pick.clientCellId??pick.cellId)){event.preventDefault();render();toast('选人已变化，请重新拖动当前英雄',true);return;}
 dragPick={kind:el.dataset.dragRole?'slot':'client',role:pick.role,cellId:pick.clientCellId??pick.cellId,champion:pick.champion,displayed,game:publicClientGameId(client),targets:[...document.querySelectorAll('[data-drop-role]')].map(target=>({role:target.dataset.dropRole,...dragElementPick(target.querySelector('[data-drag-role]'))}))};
 event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-rift-buddy-champion',JSON.stringify(dragPick));
 el.closest('.slot,.companion-roster-row')?.classList.add('drag-origin');
});
document.addEventListener('dragover',event=>{
 if(!dragPick)return;const target=event.target.closest('[data-drop-role]');if(!target)return;
 event.preventDefault();event.dataTransfer.dropEffect='move';
 document.querySelectorAll('.drop-ready').forEach(el=>{if(el!==target)el.classList.remove('drop-ready');});target.classList.add('drop-ready');
});
document.addEventListener('dragleave',event=>{const target=event.target.closest('[data-drop-role]');if(target&&!target.contains(event.relatedTarget))target.classList.remove('drop-ready');});
document.addEventListener('drop',event=>{
 if(!dragPick)return;const target=event.target.closest('[data-drop-role]');if(!target){finishDrag();return;}
 event.preventDefault();const pick=dragPick;draggedAt=Date.now();dragPick=null;pendingDragRender=false;
 try{
  if(clientPreparing||runeApplying||itemSetPending)throw Error('配置应用中，完成后可换位');
  if(pick.game!==publicClientGameId(client))throw Error('对局已变化，请重新拖动当前英雄');
  const previousRole=taskOwnRole();
  const currentRoster=pick.displayed?companionDisplayRoster():slots,currentTarget=currentRoster.find(slot=>slot.role===target.dataset.dropRole),initialTarget=pick.targets.find(slot=>slot.role===target.dataset.dropRole);
  if(!initialTarget||initialTarget.champion!==(currentTarget?.champion||null)||initialTarget.cellId!==currentTarget?.clientCellId)throw Error('目标位置的选人已变化，请重新拖动当前英雄');
  if(pick.kind==='slot'){
   const displayed=pick.displayed?companionDisplayRoster():slots,current=displayed.find(s=>s.role===pick.role);
   if(current?.champion!==pick.champion||current?.clientCellId!==pick.cellId)throw Error('选人已变化，请重新拖动当前英雄');
   const next=moveDisplayedChampion(slots,displayed,pick.role,target.dataset.dropRole);
   if(globalThis.localStorage)migrateBpPrivateSlots(slots,next);
   slots=next;
  }else{
   const current=unassigned.find(p=>p.cellId===pick.cellId&&p.champion===pick.champion);
   slots=assignClientChampion(slots,current,target.dataset.dropRole);unassigned=unassigned.filter(p=>p!==current);
  }
  afterPositionChange(previousRole);invalidate();toast('位置已生效，手动安排会在同步时保留');
 }catch(error){render();toast(error.message,true);}
});
document.addEventListener('dragend',()=>{draggedAt=Date.now();finishDrag();});

function configurationEventSelection(el){
 if(buildView&&overlay.contains(el))return buildSelection();
 if(companionTab==='plan'&&el.closest('.companion-content'))return companionPreparation()?.selection;
 return null;
}
// Native disabled controls are presentation only. Recheck the current view
// before any bubbled or synthetic editor event can change persisted choices.
document.addEventListener('change',event=>{
 const selection=configurationEventSelection(event.target);
 if(!selection?.readOnly)return;
 event.preventDefault();event.stopImmediatePropagation();toast('队友配置仅供查看，请回到本人的配置',true);render();if(buildView)renderBuild();
},true);

function historyChartAction(event){const el=event.target.closest?.('[data-history-chart][data-value]');if(!el)return false;const detail=history.current()?.details[el.dataset.historyChart];if(detail&&['chartFrame','chartPlayer','rawStatsMetric'].includes(el.dataset.chartField)){detail[el.dataset.chartField]=el.dataset.value;if(!updateHistoryCards())render();return true;}return false;}
document.addEventListener('keydown',event=>{if(['Enter',' '].includes(event.key)&&event.target.matches?.('[data-history-chart][data-value]')){event.preventDefault();historyChartAction(event);}});
document.addEventListener('keydown',event=>{const tab=event.target.closest?.('.history-detail-tabs [role=tab]');if(!tab||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;const tabs=[...tab.parentElement.querySelectorAll('[role=tab]')],index=tabs.indexOf(tab),next=event.key==='Home'?tabs[0]:event.key==='End'?tabs.at(-1):tabs[(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];event.preventDefault();next.click();});
let feedbackUI,backdropGesture=null;
document.addEventListener('pointerdown',event=>{
 backdropGesture=null;const backdrop=overlay.firstElementChild;
 if(event.button===0&&event.isPrimary!==false&&event.target===backdrop&&backdrop?.dataset.backdrop)backdropGesture={backdrop,pointerId:event.pointerId,released:false};
},true);
document.addEventListener('pointerup',event=>{
 if(!backdropGesture)return;
 if(event.button!==0||event.isPrimary===false||event.pointerId!==backdropGesture.pointerId||event.target!==backdropGesture.backdrop||overlay.firstElementChild!==backdropGesture.backdrop)backdropGesture=null;
 else backdropGesture.released=true;
},true);
document.addEventListener('pointercancel',()=>{backdropGesture=null;},true);
window.addEventListener('blur',()=>{backdropGesture=null;});
document.addEventListener('click',async event=>{
 if(historyChartAction(event))return;
 const gesture=backdropGesture;backdropGesture=null;
 const el=event.target.closest('[data-action]');if(!el){if(gesture?.released&&event.target===gesture.backdrop&&overlay.firstElementChild===gesture.backdrop)closeOverlay();return;}
 if(Date.now()-draggedAt<250)return;
 const action=el.dataset.action;try{
 if(action==='find-bp-substitutes'){requestBpSubstitutes(el.dataset.role);return;}
 if(action==='apply-bp-substitute'){applyBpSubstitute(el.dataset.role,el.dataset.champion);return;}
 if(action.startsWith('feedback-')){feedbackUI||=createFeedbackUI({overlay,api});await feedbackUI.action(action,el);return;}
 if(action.startsWith('history-')||action==='champion-usage-refresh'||action==='champion-usage-import'){await historyAction(action,el,event.ctrlKey||event.metaKey);return;}
 if(action.startsWith('ongoing-')){await ongoingAction(action,el);return;}
 const configuration=configurationEventSelection(el);
 if(configuration?.readOnly&&!readOnlyConfigurationAction(action))assertConfigurationEditable(configuration);
 if(action==='window-info'||action==='window-info-refresh'){await showWindowInfo(action==='window-info-refresh');return;}
 if(action==='window-info-copy'){if(!currentWindowInfo)throw Error('请先读取窗口资料');await api.copy(windowInfoText(currentWindowInfo));toast('窗口资料已复制');return;}
 if(action==='game-display-borderless'||action==='game-display-dismiss'){
  if(!api.gameDisplay)return;
  const borderless=action==='game-display-borderless',controls=[...el.closest('.game-display-notice').querySelectorAll('button')];
  for(const button of controls)button.disabled=true;
  try{await api.gameDisplay(borderless?'borderless':'dismiss');if(borderless)toast('已保存无边框，进局时生效');}
  finally{for(const button of controls)if(button.isConnected)button.disabled=client.gameDisplayPending===true;}
  return;
 }
 if(action==='sidebar-toggle'||action==='sidebar-restore-auto'){
  if(action==='sidebar-toggle')saved.preferences.sidebarCollapsed=!sidebarCollapsed(saved.preferences.sidebarCollapsed,window.innerWidth);
  else delete saved.preferences.sidebarCollapsed;
  persist();render();
  if(action==='sidebar-restore-auto')app.querySelector('.window-tools>summary')?.focus({preventScroll:true});
  return;
 }
 if(action==='theme-open'){closeOverlay();updateThemeDialog(overlay,saved.preferences.presentation);return;}
 if(action==='presentation-open'){updatePresentationDialog(overlay,saved.preferences.presentation);return;}
  if(action==='presentation'){const change={field:el.dataset.field,value:el.dataset.field==='textScale'?Number(el.dataset.value):el.dataset.value},panel=overlay.firstElementChild;const themeOnly=!!overlay.querySelector('.theme-settings');saved.preferences.presentation=await api.presentation(change);render();if(panel&&overlay.firstElementChild===panel){if(themeOnly)updateThemeDialog(overlay,saved.preferences.presentation);else updatePresentationDialog(overlay,saved.preferences.presentation);}return;}
  if(action==='build-source-cache'){
   const selection=el.dataset.plan?companionPreparation()?.selection:buildView&&buildSelection();
   if(!selection||selection.mode!=='rift'||selection.id!==el.dataset.cacheChampion||selection.role!==el.dataset.cacheRole||el.dataset.plan&&el.dataset.plan!==[selection.id,selection.role,selection.mode].join(':'))throw Error('英雄或位置已变化，请核对当前配置');
   const source=requireBuildSource({region:el.dataset.cacheRegion,tier:el.dataset.cacheTier});
   if(!cachedBuildAlternatives(data,selection.id,selection.role).some(reference=>sameBuildSource(reference,source)))throw Error('这份来源缓存已变化，请重新选择');
   if(await changeWindowBuildSource(source))toast('已改用本机缓存的'+buildSourceLabel(source));return;
  }
 if(action==='companion-summoner'){editCompanionPlan(el,el.dataset.field,el.dataset.id);return;}
 if(action==='companion-core'){editCompanionPlan(el,'core',el.dataset.id);return;}
 if(action==='companion-shared-reset'){editCompanionPlan(el,'shared-reset');return;}
 if(action==='recovery-settings'){if(windowLayout.docked&&api.openMainPage){await api.openMainPage({route:'settings'});return;}route='settings';render();return;}
 if(action==='dismiss-hero-click-hint'){saved.preferences.heroClickHintDismissed=true;await persist();render();return;}
 if(action==='dismiss-recovery'){stateRecovery=null;render();return;}
 if(action==='companion-start'||action==='companion-boots'){editCompanionPlan(el,action==='companion-start'?'start':'boots',el.dataset.id);return;}
 if(action==='companion-favorite'){const plan=overlay.contains(el)&&buildView?{selection:buildSelection(),build:buildView.build}:companionPreparation();if(!plan||el.dataset.plan!==[plan.selection.id,plan.selection.role,plan.selection.mode].join(':'))throw Error('选人已变化，请核对当前方案');const v={...plan.selection,build:plan.build,conditions:plan.selection.conditions||[],coreIndex:plan.build.selectedCoreIndex||0};await addFavorite({id:savedBuild(v)?.id||currentBuildFavoriteId(v),...selectedBuildFields(v,{preserveUnavailable:true}),type:'build',title:champ(v.id).name+' · '+v.build.title+(v.build.selectedRune?' · '+v.build.selectedRune.name:''),champion:v.id,role:v.role,mode:v.mode,conditions:v.conditions,coreIndex:v.coreIndex});render();return;}
 if(action==='import-item-set'||action==='export-item-set'||action==='authorize-item-set'){await useItemSet(action,el);return;}
 if(action==='ranking-role'){if(!ROLES.some(r=>r.id===el.dataset.role)||rankingRole===el.dataset.role)return;rankingRole=el.dataset.role;resetCompanionRankingScroll();render();return;}
 if(action==='reference-hero'){if(!champ(el.dataset.id))throw Error('英雄资料已变化');if(windowLayout.docked&&api.openMainPage){await api.openMainPage({route:'reference',id:el.dataset.id,tab:el.dataset.tab==='changes'?'changes':'skills'});return;}referenceKind='champions';referenceHero=el.dataset.id;referenceTab=el.dataset.tab==='changes'?'changes':'skills';referenceSkill='Q';referenceVariant=0;route='reference';closeOverlay();render();return;}
 if(action==='reference-kind'){if(!['champions','items','runes'].includes(el.dataset.kind))return;referenceKind=el.dataset.kind;render();document.querySelector(`[data-action="reference-kind"][data-kind="${referenceKind}"]`)?.focus({preventScroll:true});return;}
 if(action==='reference-rune'){const id=el.dataset.id,shardRow=el.dataset.shardRow||'';if(route!=='reference'||referenceKind!=='runes'||!referenceRune(data,id)||shardRow&&!/^[0-2]$/.test(shardRow))return;referenceRuneId=id;referenceShardRow=shardRow;render();[...app.querySelectorAll('button[data-action="reference-rune"]')].find(node=>node.dataset.id===id&&(node.dataset.shardRow||'')===shardRow)?.focus({preventScroll:true});if(window.matchMedia('(max-width:760px)').matches){const detail=app.querySelector('.rune-reference-detail'),rect=detail?.getBoundingClientRect();if(rect&&(rect.top<0||rect.top+Math.min(rect.height,160)>window.innerHeight))detail.scrollIntoView({block:'nearest'});}return;}
 if(action==='reference-item-mode'){if(!['rift','hex'].includes(el.dataset.mode))return;const scroll=document.getElementById('item-reference-grid')?.scrollTop||0;referenceItemMode=el.dataset.mode;render();const grid=document.getElementById('item-reference-grid');if(grid)grid.scrollTop=scroll;document.querySelector(`[data-action="reference-item-mode"][data-mode="${referenceItemMode}"]`)?.focus({preventScroll:true});return;}
 if(action==='reference-item-scope'){if(!['shop','all'].includes(el.dataset.scope))return;const scroll=document.getElementById('item-reference-grid')?.scrollTop||0;referenceItemScope=el.dataset.scope;render();const grid=document.getElementById('item-reference-grid');if(grid)grid.scrollTop=scroll;document.querySelector(`[data-action="reference-item-scope"][data-scope="${referenceItemScope}"]`)?.focus({preventScroll:true});return;}
 if(action==='reference-item'){const id=el.dataset.id;if(!/^\d{1,8}$/.test(id||'')||!Object.hasOwn(data.items||{},id)||data.items[id].maps?.[referenceItemMode==='hex'?'12':'11']!==true)return;referenceItem=id;render();const detail=document.getElementById('item-reference-detail');if(detail){detail.focus({preventScroll:true});const rect=detail.getBoundingClientRect();if(rect.top<0||rect.top+Math.min(rect.height,160)>window.innerHeight)detail.scrollIntoView({block:'start',inline:'nearest'});}return;}
 if(action==='reference-back'){referenceHero='';render();return;}
 if(action==='reference-role'){if(!['all',...ROLES.map(r=>r.id)].includes(el.dataset.role))return;referenceRole=el.dataset.role;render();return;}
 if(action==='reference-tab'){referenceTab=el.dataset.tab==='changes'?'changes':'skills';render();app.querySelector(`.reference-detail [data-action="reference-tab"][data-tab="${referenceTab}"]`)?.focus({preventScroll:true});return;}
 if(action==='reference-skill'){if(!['P','Q','W','E','R'].includes(el.dataset.skill))return;referenceSkill=el.dataset.skill;referenceVariant=0;render();app.querySelector(`.reference-detail [data-action="reference-skill"][data-skill="${referenceSkill}"]`)?.focus({preventScroll:true});return;}
 if(action==='reference-variant'){const index=Number(el.dataset.variant);if(!Number.isInteger(index)||index<0||index>11)return;referenceVariant=index;render();app.querySelector(`.reference-detail [data-action="reference-variant"][data-variant="${index}"]`)?.focus({preventScroll:true});return;}
 if(action==='ranking-refresh'){await refreshRanking();return;}
 if(action==='national-refresh'){await nationalState().refresh(nationalRankInput(),{force:true});return;}
 if(action==='national-source'){await api.openLink('https://101.qq.com/');return;}
 if(action==='national-hero'){
  const ref=nationalState().snapshot(nationalRankInput()).reference,id=el.dataset.id,role=el.dataset.role;
  if(rankingProvider!=='tencent101'||!ref?.boards[role]?.some(row=>row.champion===id))throw Error('国服榜单已变化，请重新选择');
  const input=nationalRequest({kind:'build',tier:nationalTier,champion:id,role},data);nationalDetail={input,generation:dataState.baseGeneration()};
  overlay.innerHTML='<div data-national-detail></div>';repaintNationalDetail();await nationalState().refresh(input);return;
 }
 if(action==='ranking-hero'){
  const id=el.dataset.id,role=el.dataset.role,ref=rankingReference(data,rankingSource||data.buildSource);
  if(!ref?.boards[role]?.some(row=>row.champion===id)||!champ(id))throw Error('榜单已变化，请重新选择');
  const combo=currentCombo(slots,id,role,data.catalogInfo?.status,null,activeCreativePlan,{patch:data.patch,catalogChoice:saved.draft?.catalogChoice});
  await prepareHeroClick({id,role,mode:'rift',...creativeComboContext(combo)});
  return;
 }
 if(action==='task-configuration'){const plan=ownTaskPreparation();if(!plan)throw Error('请先选择英雄');if(windowLayout.docked){companionTab='plan';render();}else showBuild(plan.selection.id,plan.selection.role,plan.selection.mode,{...plan.selection,quickConfiguration:true},{followOwn:true});return;}
 if(action==='task-compare'){if(clientPreparing||runeApplying||candidatePreparing)throw Error('当前配置进行中，请等待完成后换方案');draftComparing=true;companionTab='recommend';cancelRecommendation();results=[];offset=0;await generate();return;}
 if(action==='task-return'){draftComparing=false;cancelRecommendation();results=[];offset=0;render();return;}
 if(action==='task-members'){renderTaskMembers();return;}
 if(action==='draft-filters'){overlay.innerHTML=`<div class="modal-backdrop" data-backdrop="true"><section class="modal" role="dialog" aria-modal="true" aria-label="推荐偏好"><header class="modal-header"><h3>推荐偏好</h3>${button('close','','close','quiet icon-only','aria-label="关闭"')}</header><div class="modal-body"><details class="draft-preferences" open><summary>${e(restrictionSummary())}</summary>${playControls(saved.preferences)}</details><div class="segmented">${Object.entries(STYLES).map(([id,s])=>`<button class="segment ${style===id?'active':''}" data-action="style" data-style="${id}">${s.name}</button>`).join('')}</div>${button('combination-library','浏览组合库','','small')}${button('hero-pool','英雄池','','small')}${button('role-pools','各位置英雄池','','small')}${button('exclusions','排除英雄','','small')}${button('reset-draft','清空未选英雄','','quiet small')}${pairRefreshView(data,currentPairTargets(),pairRefreshStatus())}${button('example','载入空阵容示例','','quiet small')}</div></section></div>`;return;}
 if(action==='task-rankings'){rankingRole=taskOwnRole()||'top';if(windowLayout.docked)companionTab='rankings';else route='rankings';render();return;}
 if(action==='task-edit'){const plan=ownTaskPreparation();if(!plan)throw Error('请先确认本人英雄与位置');if(windowLayout.docked){companionPreview=structuredClone(plan.selection);companionTab='plan';render();}else showBuild(plan.selection.id,plan.selection.role,plan.selection.mode,{...plan.selection,readOnly:false,quickConfiguration:true},{followOwn:true});return;}
 if(action==='companion-tab'){if(el.dataset.tab==='plan'&&companionPreview?.readOnly)companionPreview=null;companionTab=el.dataset.tab;closeOverlay();render();return;}
 if(action==='hex-quick-pick'){const hero=champ(el.dataset.id);if(!hero)throw Error('英雄资料已变化');await useHexQuickSelection({selection:{id:hero.id,mode:'hex'}});return;}
 if(action==='hex-local-pick'){const hero=champ(el.dataset.id);if(!hero)throw Error('英雄资料已变化');const ownsView=hexChoiceOwner();if(!await chooseHexHero(hero.id)||!ownsView())return;const selection=heroClickSelection(data,{id:hero.id,role:profile(hero).roles[0],mode:'hex',readOnly:false,localReference:true});if(windowLayout.docked){companionPreview=selection;companionTab='plan';companionScroll.delete('plan');closeOverlay();render();}else showBuild(hero.id,selection.role,'hex',selection);return;}
 if(action==='hex-reference-preview'){const hero=champ(el.dataset.id);if(!hero)throw Error('英雄资料已变化');showBuild(hero.id,profile(hero).roles[0],'hex',{readOnly:true});return;}
 if(action==='hex-bench-preview'){const hero=champ(el.dataset.id);if(!hero||!client.connected||client.phase!=='ChampSelect'||client.mode?.id!=='hex'||!client.session?.bench?.championIds.includes(hero.key)||client.session.myTeam.some(p=>p.championId===hero.key))throw Error('本局备选池已变化，请按当前页面查看');showBuild(hero.id,profile(hero).roles[0],'hex',{readOnly:true});return;}
 if(action==='companion-current'){companionPreview=null;companionTab='plan';closeOverlay();render();return;}
 if(action==='companion-preview'){await prepareCandidate(el);return;}
 if(action==='configuration-switch'){
  if(el.isConnected===false)throw Error('英雄已变化，请重新选择配置');
  const binding=overlay.contains(el)&&buildView?.ownQuickBinding,own=binding&&ownQuickBuildIdentity();
  if(binding&&(!own||own.gameId!==binding.gameId||own.cellId!==binding.cellId||['id','role','mode'].some(field=>buildView[field]!==own[field])))throw Error('本人选人已变化，请等待当前配置同步');
  const plan=overlay.contains(el)&&buildView?{selection:buildSelection(),build:buildView.build}:companionPreparation();
  if(!plan||el.dataset.plan!==[plan.selection.id,plan.selection.role,plan.selection.mode].join(':'))throw Error('英雄已变化，请重新选择配置');
  assertConfigurationEditable(plan.selection);
  const choice=configurationChoices(data,plan.selection,plan.build).find(value=>value.id===el.dataset.config);
  if(!choice)throw Error('配置已更新，请重新选择');
  if(clientPreparing||runeApplying||itemSetPending)throw Error('正在应用配置，请稍候');
  const selected=structuredClone(choice.selection);if(choice.id!=='default'){delete selected.coreAuto;if(choice.build.reference&&choice.build.selectedCoreId){selected.coreId=choice.build.selectedCoreId;selected.coreIndex=choice.build.selectedCoreIndex;}}
  const revision=++riftHeroClickRevision,context=selectionRequestContext(),manualRole=ownManualRole(),ownRole=taskOwnRole(),sourceEpoch=buildSourceEpoch,sourceSnapshot=JSON.stringify(normalizeBuildSource(data.buildSource));
  const ownPlayer=()=>client.session?.myTeam?.find(player=>player.cellId===client.session?.localPlayerCellId),assigned=()=>String(ownPlayer()?.assignedPosition||'').toUpperCase(),assignedRole=assigned();
  const publicHero=()=>{const player=ownPlayer(),picked=player?.championId||0,intent=player?.championPickIntent||0;return picked&&intent&&picked!==intent?null:picked||intent;},clickedPublicHero=publicHero();
  const current=()=>revision===riftHeroClickRevision&&context===selectionRequestContext()&&manualRole===ownManualRole()&&ownRole===taskOwnRole()&&assignedRole===assigned()&&clickedPublicHero!==null&&clickedPublicHero===publicHero()&&sourceEpoch===buildSourceEpoch&&sourceSnapshot===JSON.stringify(normalizeBuildSource(data.buildSource));
  reflectSwitchedConfiguration(selected);
  const next=rememberPreparation(selected);render();if(buildView)renderBuild();
  await saveChain;if(!current())throw Error('选人已变化，请重新选择配置');
  syncPreparedGuide(next,current);await guideSyncChain;if(!current())throw Error('选人已变化，请重新选择配置');
  await prepareHeroClick(next,null,false,null,{preserveConfiguration:true});return;
 }
 if(action==='companion-jump'){const section=document.querySelector(`[data-companion-section="${el.dataset.section}"]`);if(section){if(section.tagName==='DETAILS')section.open=true;section.scrollIntoView({block:'start'});}return;}
 if(action==='companion-refresh'){const plan=companionPreparation();if(!plan||el.dataset.plan!==[plan.selection.id,plan.selection.role,plan.selection.mode].join(':'))throw Error('选人已变化，请核对当前方案');await refreshConfiguration(plan.selection.id,plan.selection.role,plan.selection.mode);return;}
 if(['matchup-rune','matchup-core','matchup-skill'].includes(action)){chooseMatchupConfiguration(el,action.slice(8));return;}
 if(action==='ranked-advice-adopt'){adoptDraftConfigurationAdvice(el);return;}
 if(action==='refresh-opponent-build'){await refreshOpponentConfiguration(el);return;}
 if(action==='source-opponent-reset'){resetOpponentConfiguration(el);return;}
 if(action==='companion-rune'){editCompanionPlan(el,'rune',el.dataset.id);return;}
 if(action==='companion-rune-reset'){editCompanionPlan(el,'rune-reset');return;}
 if(action==='companion-skill-reset'){editCompanionPlan(el,'skill-reset');return;}
 if(action==='companion-quest-plan'){editCompanionPlan(el,'quest-plan');return;}
 if(action==='companion-later'){editCompanionPlan(el,'later',el.dataset.id);return;}
 if(action==='companion-condition'){editCompanionPlan(el,'condition',el.dataset.condition);return;}
 if(action==='companion-full'){acceptWindowLayout(await api.companionMode(false));return;}
 if(action==='companion-attach'){if(!api.companionMode)throw Error('贴边选人请在桌面版使用');const layout=await api.companionMode(true);if(layout.docked&&layout.surface!=='companion')acceptWindowLayout(layout);if(!(layout.opened??layout.companionVisible??layout.docked))throw Error(layout.reason||'当前还不能打开选人侧栏，请连接客户端并进入选人');toast('已打开本次选人侧栏，主窗保持打开');return;}
 if(action==='client-companion'){saved.preferences.clientCompanion=saved.preferences.clientCompanion===false;await persist();render();return;}
  if(action==='chat-notice'){saved.preferences.chatNotice=saved.preferences.chatNotice!==true;await persist();render();return;}
 if(action==='recover-guide'){if(!api.recoverGuide)throw Error('找回指引请在桌面版使用');await api.recoverGuide();if(overlay.querySelector('[data-window-info]'))await showWindowInfo(true);toast('指引已展开并移回游戏所在屏幕');return;}
 if(action==='room-focus'){
  closeOverlay();if(windowLayout.docked)companionTab='room';else route='room';render();return;
 }
 if(action==='room-reconnect'){
  if(!api.roomReconnect)throw Error('重新连接请在桌面版使用');if(roomBusy)return;roomBusy=true;roomError='';render();
  try{applyRoomSnapshot(await api.roomReconnect());roomShareSig='';await publishRoomShare({force:true});toast('已连接当前游戏组队的房间');}
  catch(error){roomError=roomErrorMessage(error);toast(roomError,true);}
  finally{roomBusy=false;render();}return;
 }
 if(action==='room-to-draft'){route='draft';companionTab='recommend';closeOverlay();render();queueCompanionRecommendation();return;}
 if(action==='active-hero-prepare'){
  const currentPlan=automaticCreativePlan(activeCreativePlan,data.catalogInfo?.status,data.patch);
  if(!currentPlan?.members.some(m=>m.champion===el.dataset.id&&m.role===el.dataset.role))throw Error('原组合说明已保留；当前资格需重新核对，请重新推荐或查看本机配置。');
  await prepareHeroClick({id:el.dataset.id,role:el.dataset.role,mode:'rift',...creativeComboContext(creativeMemberCombo(currentPlan,el.dataset.id,el.dataset.role))});return;
 }
 if(action==='player-flow-settings'){closeOverlay();overlay.innerHTML=playerFlowSettings(saved.preferences,windowLayout);return;}
 if(action==='window-fold'){await api.windowLayoutControl('fold');return;}
 if(['window-follow','window-reset-side','window-reset-all'].includes(action)){const settingsPanel=overlay.firstElementChild;await saveChain;const operation=action==='window-follow'?'follow':action==='window-reset-side'?'reset-side':'reset-all';acceptWindowLayout(await api.windowLayoutControl(operation));if(operation!=='follow'){saved.preferences.companionWidth=440;savedBase.preferences.companionWidth=440;}if(overlay.firstElementChild===settingsPanel)overlay.innerHTML=playerFlowSettings(saved.preferences,windowLayout);toast(operation==='follow'?'侧栏已重新跟随客户端':'已恢复默认窗口布局');return;}
 if(action==='player-flow-toggle'){const field=el.dataset.field;if(!['clickPrepare','autoArrange','autoParty','compactTeam'].includes(field))throw Error('设置项不正确');const settingsPanel=overlay.firstElementChild;saved.preferences[field]=saved.preferences[field]===false;await persist({throwOnError:true});render();if(overlay.firstElementChild===settingsPanel)overlay.innerHTML=playerFlowSettings(saved.preferences);await sync(false,{fresh:true});return;}
 if(action==='room-connect-focus'){document.querySelector('#room-connection')?.scrollIntoView({block:'start'});return;}
 if(action==='client-prepare'){await useClientPreparation(el);return;}
 if(action==='room-own-edit'){const plan=roomOwnPreparation();if(!plan)throw Error('请先选择自己的英雄与位置');showBuild(plan.selection.id,plan.selection.role,plan.selection.mode,plan.selection);return;}
 if(action==='room-combinations'){closeOverlay();comboView={kind:'trios',style:'all',query:'',fit:false,source:'all',configured:false};overlay.innerHTML=combinationDialog(data,comboView,slots);document.querySelector('#combo-search')?.focus();return;}
 if(action==='room-copy-plan'){const share=roomSharePayload();if(!share?.configurations?.length)throw Error('请先准备阵容');await api.copy(share.configurations.map(c=>roomConfigurationText(c,data,'本机方案',share.strategy)).join('\n\n'));toast('配合与配置已复制');return;}
 if(action==='room-host'){if(!api.roomHost)throw Error('局域网房间请在桌面版使用');if(roomBusy)return;roomBusy=true;roomError='';render();try{applyRoomSnapshot(await api.roomHost(roomNickname()));roomAddresses=await api.roomAddresses?.()||[];roomShareSig='';roomShareWarned=false;await publishRoomShare({force:true});toast('房间已创建，把邀请码和口令发给队友');}catch(error){roomError=roomErrorMessage(error);}finally{roomBusy=false;}render();return;}
 if(action==='room-scan'){if(!api.roomScan)throw Error('局域网房间请在桌面版使用');if(roomScanning)return;roomScanning=true;roomScanResults=null;roomError='';render();try{roomScanResults=await api.roomScan();}catch(error){roomError=roomErrorMessage(error);}finally{roomScanning=false;}render();return;}
 if(action==='room-refresh-addresses'){roomAddresses=await api.roomAddresses?.()||[];render();toast('已刷新本机地址');return;}
 if(action==='room-fill'){roomInvite=el.dataset.invite||'';roomError='';render();return;}
 if(action==='room-join'){if(!api.roomJoin)throw Error('局域网房间请在桌面版使用');if(roomBusy)return;const target=decodeRoomInvitation(roomInvite.trim());if(!target)throw Error('粘贴房主复制的完整邀请，或输入 192.168.1.5:47833#482913');const secret=target.pin||roomPin.trim();if(!validPin(secret))throw Error('口令是 6 位数字');roomBusy=true;roomError='';render();try{applyRoomSnapshot(await api.roomJoin({host:target.host,port:target.port,room:target.room,pin:secret},roomNickname()));roomShareSig='';roomShareWarned=false;await publishRoomShare({force:true});}catch(error){roomError=roomErrorMessage(error);}finally{roomBusy=false;}render();return;}
 if(action==='room-leave'){if(!api.roomLeave)throw Error('局域网房间请在桌面版使用');applyRoomSnapshot(await api.roomLeave());roomScanResults=null;roomError='';roomShareSig='';roomShareWarned=false;render();toast('已离开房间');return;}
 if(action==='room-transport'){roomTransport=el.dataset.id==='relay'?'relay':'lan';roomError='';render();return;}
 if(action==='room-relay-join'){
  if(!api.roomRelay)throw Error('中继房间请在桌面版使用');
  // The address is handed over as typed: the service explains exactly why a
  // given one is unusable, which a second, vaguer check here would only hide.
  if(!validRoomCode(roomRelayRoom.trim()))throw Error('房间码是 6 位数字');
  if(!validPin(roomPin.trim()))throw Error('口令是 6 位数字');
  if(roomBusy)return;
  roomBusy=true;roomError='';render();
  try{applyRoomSnapshot(await api.roomRelay({url:roomRelayUrl.trim(),room:roomRelayRoom.trim(),pin:roomPin.trim()},roomNickname()));roomShareSig='';roomShareWarned=false;await publishRoomShare({force:true});toast('已加入中继房间');}
  catch(error){roomError=roomErrorMessage(error);}
  finally{roomBusy=false;}
  render();return;}
 if(action==='propose-result'){
 const r=results[Number(el.dataset.index)];if(!r||resultsSignature!==recommendationKey(recommendationInput()))throw Error('候选已变化，请重新推荐');
 if(!room||room.mode==='idle'){closeOverlay();if(windowLayout.docked)companionTab='room';else route='room';render();toast('连接组队房间后即可提议阵容');return;}
 const proposal=structuredClone(roomResultProposal(r)),proposalContext=resultProposalContext();
 const snapshot=await api.roomBallot({version:1,proposal,addVote:proposalKey(proposal)});
 resultProposalSnapshots.set(r,{context:proposalContext,proposal:structuredClone(proposal)});
 applyRoomSnapshot(snapshot);render();toast('已提议并投票，等待队友选择');return;
 }
 if(action==='room-ballot-details'){
 const row=roomBallotBoard(room,publicDraftContext(),data.champions,{scope,soloRole:taskOwnRole(),clientSession:client.connected?client.session:null,party:currentParty(),includePreselected:includePublicPreselection(),patch:data.patch,catalogStatus:data.catalogInfo?.status}).find(r=>r.key===el.dataset.key);if(!row)throw Error('候选已撤回');
 closeOverlay();overlay.innerHTML='<div class="modal-backdrop" data-backdrop="true"><section class="modal" role="dialog" aria-modal="true" aria-label="候选阵容详情"><header class="modal-header"><h3>'+e(history.state.streamer?'队友':row.from)+'的提议</h3>'+button('close','','close','quiet icon-only','aria-label="关闭"')+'</header><div class="modal-body"><p>'+e(row.proposal.strategy?.why||row.proposal.strategy?.name||'分路搭配')+'</p>'+row.proposal.lineup.filter(s=>s.champion).map(s=>'<div class="setting-row"><b>'+e(champ(s.champion)?.name||s.champion)+' · '+roleName(s.role)+'</b>'+button('room-ballot-hero','查看配置','','small','data-key="'+e(row.key)+'" data-id="'+e(s.champion)+'" data-role="'+s.role+'" data-readonly="true"')+'</div>').join('')+'<p class="bottom-note">'+e(row.fit.reason)+'</p>'+button('room-adopt-ballot','采用整套方案','','small','data-key="'+e(row.key)+'"')+'</div></section></div>';return;
 }
 if(action==='room-ballot-hero'){
 const row=roomBallotBoard(room,publicDraftContext(),data.champions,{scope,soloRole:taskOwnRole(),clientSession:client.connected?client.session:null,party:currentParty(),includePreselected:includePublicPreselection(),patch:data.patch,catalogStatus:data.catalogInfo?.status}).find(r=>r.key===el.dataset.key);if(!row)throw Error('候选已撤回');
 if(!row.proposal.lineup.some(member=>member.champion===el.dataset.id&&member.role===el.dataset.role))throw Error('候选已变化，请按当前阵容选择');
 if(el.dataset.readonly!=='true'&&memberHeroAction(el.dataset.id,el.dataset.role).prepare){await prepareCandidate(el);return;}
 const config=row.proposal.configurations?.find(c=>c.champion===el.dataset.id&&c.role===el.dataset.role);
 if(config){closeOverlay();roomConfigurationView={config:structuredClone(config),from:row.from,strategy:row.proposal.strategy?structuredClone(row.proposal.strategy):null,localStrategy:captureRoomStrategy(slots,data,activeCreativePlan,config.mode,saved.draft?.catalogChoice)};overlay.innerHTML=roomConfigurationDialog(roomConfigurationView.config,data,row.from,roomConfigurationView.strategy,{localStrategy:roomConfigurationView.localStrategy,streamer:!!history.state.streamer});}
 else{closeOverlay();overlay.innerHTML=roomMissingConfigurationDialog({id:el.dataset.id,role:el.dataset.role,mode:'rift',nick:row.from,champ,streamer:!!history.state.streamer});}return;
 }
 if(action==='room-vote'){
 if(!roomBallotBoard(room,publicDraftContext(),data.champions,{scope,soloRole:taskOwnRole(),clientSession:client.connected?client.session:null,party:currentParty(),includePreselected:includePublicPreselection(),patch:data.patch,catalogStatus:data.catalogInfo?.status}).some(row=>row.key===el.dataset.key))throw Error('提议已失效，请重新选择');
 applyRoomSnapshot(await api.roomBallot({version:1,toggleVote:el.dataset.key}));render();return;
 }
 if(action==='room-adopt-ballot'){
 const originRoom=room?.room||'',originGen=room?.sessionGen;
 const row=roomBallotBoard(room,publicDraftContext(),data.champions,{scope,soloRole:taskOwnRole(),clientSession:client.connected?client.session:null,party:currentParty(),includePreselected:includePublicPreselection(),patch:data.patch,catalogStatus:data.catalogInfo?.status}).find(r=>r.key===el.dataset.key);if(!row)throw Error('候选已撤回');
 if(client.connected&&client.phase==='ChampSelect'){await sync(false,{fresh:true});if(!client.connected||client.phase!=='ChampSelect'||!client.session)throw Error('无法确认本局选人，请重新同步');}
 if((room?.room||'')!==originRoom||room?.sessionGen!==originGen)throw Error('房间已切换，请重新选择候选');
 const current=roomBallotBoard(room,publicDraftContext(),data.champions,{scope,soloRole:taskOwnRole(),clientSession:client.connected?client.session:null,party:currentParty(),includePreselected:includePublicPreselection(),patch:data.patch,catalogStatus:data.catalogInfo?.status}).find(r=>r.key===el.dataset.key);if(!current)throw Error('候选已撤回，请重新选择');preservePlayerPosition();
 const adopted=adoptRoomLineup({kind:'state',v:1,from:current.from,...current.proposal,pick:null,at:Date.now()},data,slots,client,localPickEligibility(client,slots,data.champions,{scope:'party',soloRole,playerPosition:saved.draft?.playerPosition}),{...clientSyncOptions(),ownRole:taskOwnRole()});
 slots=adopted.slots;unassigned=adopted.unassigned;activeCreativePlan=adopted.creativePlan;if(saved.draft)delete saved.draft.catalogChoice;lastTaskSelection=null;draftComparing=false;scope='party';for(const selection of adopted.configurations)preparations.remember(selection);
 creativePlanNotice=[adopted.conflicts.length?'已保留本局选人或手动位置，未完全采用提议。':'',adopted.configurationErrors.length?'有'+adopted.configurationErrors.length+'套发送方配置与当前资料不符，保留本机参考。':'',!current.proposal.configurations?.length?'未收到具体配置，使用本机参考。':''].filter(Boolean).join(' ');
 cancelRecommendation();results=[];offset=0;companionPreview=null;companionTab='recommend';await persist({throwOnError:true,publishRoom:false});render();
 if(await publishRoomShare({force:true,targetRoom:originRoom,targetGen:originGen})){
  if(room?.room===originRoom&&room?.sessionGen===originGen)await confirmRoomAdoption(current,adopted);
 }else creativePlanNotice=[creativePlanNotice,'本机方案已保存，房间同步失败，请检查连接后重新采用。'].filter(Boolean).join(' ');render();toast('已采用阵容'+(adopted.configurations.length?'及 '+adopted.configurations.length+' 套发送方配置':'；使用本机配置参考')+'。'+creativePlanNotice,!!creativePlanNotice);return;
 }
 if(action==='room-copy-relay'){const text=room?.auto?`开黑搭子组队房间｜中继 ${room?.relayUrl||''}｜房间 ${room?.room||''}｜口令 ${room?.pin||''}`:`开黑搭子中继房间｜中继 ${room?.relayUrl||''}｜房间 ${room?.room||''}`;await api.copy(text);toast(room?.auto?'地址、房间码和口令已复制；可直接发给队友手动加入':'地址和房间码已复制；口令请另行告知');return;}
 if(action==='room-copy-invite'){await api.copy(`开黑搭子房间 ${room?.room||''}｜邀请码 ${el.dataset.invite}｜口令 ${room?.pin||''}`);toast('邀请信息已复制');return;}
 if(action==='room-file-export'){
  if(!api.exportPreparation)throw Error('准备文件请在桌面版使用');if(preparationFileBusy)return;
  const snapshot=preparationShare({...roomSharePayload(),from:roomNickname(),at:Date.now()});preparationFileBusy=true;render();
  try{if(await api.exportPreparation(snapshot))toast('准备文件已导出；请自行发给队友，助手不会上传');}catch(error){toast(roomErrorMessage(error),true);}finally{preparationFileBusy=false;render();}return;
 }
 if(action==='room-file-import'){
  if(!api.importPreparation)throw Error('准备文件请在桌面版使用');if(preparationFileBusy)return;preparationFileBusy=true;render();
  try{const incoming=await api.importPreparation();if(incoming){roomPreparationFile=preparationShare(incoming);closeOverlay();overlay.innerHTML=roomPreparationFileDialog(roomPreparationFile,champ,{streamer:!!history.state.streamer});toast('准备文件已打开；先核对再采用');}}catch(error){toast(roomErrorMessage(error),true);}finally{preparationFileBusy=false;render();}return;
 }
 if(action==='room-file-preview'){if(!roomPreparationFile)throw Error('尚未打开准备文件');closeOverlay();overlay.innerHTML=roomPreparationFileDialog(roomPreparationFile,champ,{streamer:!!history.state.streamer});return;}
 if(action==='room-file-build'){
  const config=roomPreparationFile?.configurations.find(c=>c.champion===el.dataset.id&&c.role===el.dataset.role);if(!config)throw Error('文件中没有这位成员配置，请重新打开文件');
  closeOverlay();roomConfigurationView={config:structuredClone(config),from:'准备文件 · '+roomPreparationFile.from,strategy:roomPreparationFile.strategy?structuredClone(roomPreparationFile.strategy):null,localStrategy:captureRoomStrategy(slots,data,activeCreativePlan,config.mode,saved.draft?.catalogChoice)};
  overlay.innerHTML=roomConfigurationDialog(roomConfigurationView.config,data,roomConfigurationView.from,roomConfigurationView.strategy,{localStrategy:roomConfigurationView.localStrategy,fromFile:true,streamer:!!history.state.streamer});return;
 }
 if(action==='room-prepare'){
  if(!memberHeroAction(el.dataset.id,el.dataset.role).prepare)throw Error('当前选人已变化，请先查看配置；队友已选英雄不会替你预选。');
  const member=room?.members.find(m=>m.nick===el.dataset.member),config=member?.share?.configurations?.find(c=>c.champion===el.dataset.id&&c.role===el.dataset.role);
  if(!member?.share?.lineup.some(c=>c.champion===el.dataset.id&&c.role===el.dataset.role))throw Error('队友阵容已变化，请重新选择');
  if(config){clickedRoomPlan={member:member.nick,id:config.champion,role:config.role};const plan=selectedClientPreparation('incoming-room');if(!plan)throw Error('配置已变化');const result=await useClientPreparation({dataset:{preparationView:'incoming-room'}},true);if(result.complete)toast('已预选并应用队友符文、D/F 和装备集；锁定请在客户端确认。');}
  else{if(member.share.mode!=='rift')throw Error('收到的模式未确认或不支持，先查看队友分享');const combo=member.share.strategy&&creativeMemberCombo(member.share.strategy,el.dataset.id,el.dataset.role);companionPreview={id:el.dataset.id,role:el.dataset.role,mode:'rift',...creativeComboContext(combo)};companionTab='plan';render();const result=await useClientPreparation({dataset:{preparationView:'companion'}},true);if(result.complete)toast('只收到阵容，已按本机默认参考预选并配置；未收到队友的具体配置。');}return;
 }
 if(action==='room-adopt-lineup'){
  const originRoom=room?.room||'',originGen=room?.sessionGen;
  const member=room?.members.find(m=>m.nick===el.dataset.member),identity=member?.share&&roomLineupIdentity(member.share,member.nick);
  if(!identity||identity!==el.dataset.share)throw Error('队友阵容已变化，请重新核对再采用');
  if(client.connected&&client.phase==='ChampSelect'){await sync(false,{fresh:true});if(!client.connected||client.phase!=='ChampSelect'||!client.session)throw Error('无法确认本局选人，已保留当前阵容');}
  if((room?.room||'')!==originRoom||room?.sessionGen!==originGen)throw Error('房间已切换，请重新查看阵容');
  const current=room?.members.find(m=>m.nick===el.dataset.member);if(!current?.share||roomLineupIdentity(current.share,current.nick)!==identity)throw Error('队友刚更新了阵容，请重新查看再采用');
  preservePlayerPosition();const availability=localPickEligibility(client,slots,data.champions,{scope:'party',soloRole,playerPosition:saved.draft?.playerPosition});
  const adopted=adoptRoomLineup({...current.share,kind:'state',v:1,from:current.nick},data,slots,client,{eligibleByRole:availability.eligibleByRole,confirmedPick:availability.confirmedPick},{...clientSyncOptions(),ownRole:taskOwnRole()});
  slots=adopted.slots;unassigned=adopted.unassigned;activeCreativePlan=adopted.creativePlan;if(saved.draft)delete saved.draft.catalogChoice;lastTaskSelection=null;draftComparing=false;scope='party';
  for(const selection of adopted.configurations)preparations.remember(selection);
  const conflicts=adopted.conflicts.filter(c=>c.role).map(c=>roleName(c.role)+'的'+(champ(c.champion)?.name||c.champion));
  creativePlanNotice=[conflicts.length?'未采用'+conflicts.join('、')+'，已保留本局已选或手动安排。':'',adopted.conflicts.some(c=>c.kind==='plan')?'成员不一致，未采用发送方组合职责。':'',adopted.configurationErrors.length?'有'+adopted.configurationErrors.length+'套发送方配置与当前资料不符，保留本机参考。':''].filter(Boolean).join(' ');
  cancelRecommendation();results=[];offset=0;companionPreview=null;companionTab='recommend';closeOverlay();await persist({throwOnError:true,publishRoom:false});
  if(room?.room===originRoom&&room?.sessionGen===originGen)lastAdoptedRoomShare=identity;
  companionScroll.delete('recommend');render();await publishRoomShare({force:true,targetRoom:originRoom,targetGen:originGen});
  toast('已采用'+adopted.loadedMembers+'位阵容成员'+(adopted.configurations.length?'及'+adopted.configurations.length+'套发送方配置':'；未收到可用配置，使用本机参考')+'；点击自己的英雄预选并配置。'+(adopted.modeAssumed?'本次按当前峡谷选人采用。':''),!!creativePlanNotice);return;
 }
 if(action==='room-build'){const member=room?.members.find(m=>m.nick===el.dataset.member),config=member?.share?.configurations?.find(s=>s.champion===el.dataset.id&&s.role===el.dataset.role);if(config){closeOverlay();roomConfigurationView={config:structuredClone(config),from:member.nick,strategy:member.share.strategy?structuredClone(member.share.strategy):null,localStrategy:captureRoomStrategy(slots,data,activeCreativePlan,config.mode,saved.draft?.catalogChoice)};overlay.innerHTML=roomConfigurationDialog(roomConfigurationView.config,data,member.nick,roomConfigurationView.strategy,{localStrategy:roomConfigurationView.localStrategy,streamer:!!history.state.streamer});}else{closeOverlay();overlay.innerHTML=roomMissingConfigurationDialog({id:el.dataset.id,role:el.dataset.role,mode:el.dataset.mode||null,nick:member?.nick||el.dataset.member||'队友',champ,streamer:!!history.state.streamer});}return;}
 if(action==='room-local-reference'){const {id,role,mode}=el.dataset;if(!['rift','hex'].includes(mode))throw Error('请先选择本机参考模式');closeOverlay();showBuild(id,role,mode,{readOnly:!taskOwnRole()||taskOwnRole()!==role});toast('本机配置参考；不代表队友所选');return;}
 if(action==='room-copy-configuration'){if(!roomConfigurationView)throw Error('共享配置已变化，请重新打开');await api.copy(roomConfigurationText(roomConfigurationView.config,data,roomConfigurationView.from,roomConfigurationView.strategy));toast('发送方配置已复制');return;}
 if(action==='room-configuration-jump'){
  const section=overlay.querySelector(`[data-room-section="${el.dataset.section}"]`);
  if(section){section.style.scrollMarginTop=((overlay.querySelector('.modal-header')?.getBoundingClientRect().height||84)+16)+'px';section.scrollIntoView({block:'start'});}return;
 }
 if(action==='room-adopt-configuration'){if(!roomConfigurationView)throw Error('共享配置已变化，请重新打开');const localStrategy=captureRoomStrategy(slots,data,activeCreativePlan,roomConfigurationView.config.mode,saved.draft?.catalogChoice);if((localStrategy?.id||'')!==(roomConfigurationView.localStrategy?.id||''))throw Error('本机组合已变化，请重新打开共享配置再采用');const selection=roomPreparation(roomConfigurationView.config,data,roomConfigurationView.strategy,{localStrategy});showBuild(selection.id,selection.role,selection.mode,{...selection,readOnly:!taskOwnRole()||taskOwnRole()!==selection.role});roomConfigurationView=null;toast('已载入本机配置参考');return;}
 if(action.startsWith('catalog-')&&!boot.desktop)throw Error('组合库管理请在桌面版使用');
 if(action==='navigate'){if(route==='ongoing'&&el.dataset.route!=='ongoing')ongoing.stop();route=el.dataset.route;closeOverlay();render();if(route==='ongoing')ongoing.start();if(route==='history')history.autoLoadOwn(client,championUsage).catch(error=>toast(error.message,true));window.scrollTo(0,0);}
 else if(action==='catalog-import'||action==='catalog-check'){if(catalogBusy)return;catalogBusy=true;const request=++catalogRequest;try{const preview=action==='catalog-import'?await api.catalogPreview():await api.catalogCheck();if(preview&&request===catalogRequest){closeOverlay();catalogPreview=preview;overlay.innerHTML=catalogPreviewDialog(preview);}}finally{catalogBusy=false;}}
 else if(action==='catalog-source'){catalogRequest++;const result=await dataOperation(api.catalogSource(document.querySelector('#catalog-url').value.trim()));useCatalogResult(result);toast('组合库地址已保存');}
 else if(action==='catalog-apply'){if(catalogBusy)return;catalogBusy=true;const request=++catalogRequest;try{const result=await dataOperation(api.catalogApply(catalogPreview?.token));useCatalogResult(result);if(request===catalogRequest)closeOverlay();toast('组合库已更新，推荐与配置已同步');}finally{catalogBusy=false;}}
 else if(action==='catalog-rollback'){const request=++catalogRequest;useCatalogResult(await dataOperation(api.catalogRollback()));if(request===catalogRequest)closeOverlay();toast('已回退组合库，自定义组合保留');}
 else if(action==='catalog-export'){if(await api.catalogExport())toast('组合库已导出');}
 else if(action==='catalog-manage'){closeOverlay();route='settings';render();document.querySelector('.catalog-panel')?.scrollIntoView({block:'start'});}
 else if(action==='catalog-edit'||action==='catalog-edit-entry'){const entry=action==='catalog-edit-entry'?[...TRIOS,...DUOS].find(c=>c.id===el.dataset.id):null;closeOverlay();catalogEditorKind=entry&&comboMembers(entry).length===2?'duo':'trio';overlay.innerHTML=catalogEditorDialog(data,catalogEditorKind,entry);}
 else if(action==='catalog-editor-kind'){catalogRequest++;catalogEditorKind=el.dataset.kind;overlay.innerHTML=catalogEditorDialog(data,catalogEditorKind);}
 else if(action==='catalog-save'){event.preventDefault();const form=document.querySelector('#catalog-form');if(!form||form.dataset.saving||!form.reportValidity())return;form.dataset.saving='true';const saveButton=overlay.querySelector('[data-action=catalog-save]');saveButton.disabled=true;try{const request=++catalogRequest;const values=Object.fromEntries(new FormData(form)),read=key=>String(values[key]||'').trim();const previous=[...TRIOS,...DUOS].find(c=>c.id===form.dataset.entry),entry=personalCombo({previous,kind:catalogEditorKind,values,patch:data.patch,today:new Date().toLocaleDateString('sv-SE'),id:form.dataset.entry||'local-'+crypto.randomUUID()});if(!previous||read('review-current')){entry.reviewBaseline=reviewBaseline(entry,data.catalog,data);if(data.mechanicSourceRevision===1)entry.reviewSourceAnchors=reviewSourceAnchors(entry,data.catalog,data);}useCatalogResult(await dataOperation(api.catalogPersonal(entry)));if(request===catalogRequest)closeOverlay();toast(data.catalogInfo?.status?.[entry.id]?.invalid?'自定义组合已保存，请先修正配置':data.catalogInfo?.status?.[entry.id]?.stale?'自定义组合已保存，待复核后参与推荐':'自定义组合已保存，并加入推荐');}finally{delete form.dataset.saving;saveButton.disabled=false;}}
 else if(action==='catalog-json'){closeOverlay();overlay.innerHTML=`<div class="modal-backdrop" data-backdrop="true"><section class="modal catalog-modal" role="dialog" aria-modal="true" aria-label="编辑组合数据包"><header class="modal-header"><div><h2>编辑组合数据包</h2><p>适合整理新来源、专用出装与完整符文；检查通过后先预览变化。</p></div>${button('close','','close','quiet icon-only','aria-label="关闭"')}</header><div class="panel-body"><textarea id="catalog-json" class="catalog-json" aria-label="组合库 JSON">${e(JSON.stringify(data.catalog,null,2))}</textarea>${button('catalog-validate','检查并预览','check','primary')}</div></section></div>`;}
 else if(action==='catalog-validate'){const request=++catalogRequest,raw=document.querySelector('#catalog-json').value,preview=await api.catalogPreview(raw);if(request!==catalogRequest)return;catalogPreview=preview;overlay.innerHTML=catalogPreviewDialog(preview);}
 else if(action==='combo-member')showBuild(el.dataset.id,el.dataset.role,'rift',{comboId:el.dataset.combo});
 else if(action==='load-trio'){const t=TRIOS.find(t=>t.id===el.dataset.id);if(!t)throw Error('组合已变化');await loadCatalogCombo(t,'context');}
 else if(action==='role-pools')rolePoolsDialog();
 else if(action==='role-pool-edit')openPicker('rolepool',el.dataset.role);
 else if(action==='replace-member'){
   if(generating)return;if(!results[Number(el.dataset.index)]||resultDraftSignature!==recommendationKey(recommendationInput()))throw Error('推荐条件已变化，请重新推荐');
   const run=++recommendationRun,input=recommendationInput(),signature=recommendationKey(input);input.replace={result:results[Number(el.dataset.index)],role:el.dataset.role};generating=true;render();
   try{const {rows:next}=await calculateRecommendation(input,()=>run===recommendationRun&&signature===recommendationKey(recommendationInput()));if(run!==recommendationRun||signature!==recommendationKey(recommendationInput()))return;if(!next.length)throw Error('没有可替换英雄，请调整英雄池；原方案已保留');for(const r of next)resultCreativePlan(r);results=next;resultsSignature=signature;closeOverlay();generating=false;render();showResult(0);}
   catch(error){if(!error.cancelled)toast(error.message+'；原方案已保留，可调整英雄池后重试',true);}
   finally{if(run===recommendationRun){generating=false;render();}}
  }
 else if(action==='go-draft'){route='draft';render();}
 else if(action==='draft-scope'){scope=el.dataset.scope;saved.draft={...saved.draft,scopeSelection:scope};draftComparing=true;companionTab='recommend';invalidate();}
 else if(action==='draft-style'){if(!['balanced','fun','wild'].includes(el.dataset.style))return;style=el.dataset.style;invalidate();}
 else if(action==='more-candidates'){showAllCandidates=!showAllCandidates;render();}
 else if(action==='combination-library'){closeOverlay();comboView={kind:'duos',style:'all',query:'',fit:false,source:'all',configured:false};overlay.innerHTML=combinationDialog(data,comboView,slots);document.querySelector('#combo-search')?.focus();}
 else if(action==='combo-kind'){comboView.kind=el.dataset.kind;overlay.innerHTML=combinationDialog(data,comboView,slots);}
 else if(action==='load-duo'){const d=DUOS.find(d=>d.id===el.dataset.id);if(!d)throw Error('组合已变化，请重新打开组合库');await loadCatalogCombo(d,comboMembers(d).every(m=>['bottom','support'].includes(m.role))?'bot':'party');}
 else if(action==='move-slot'){const from=slots.find(s=>s.role===el.dataset.role);overlay.innerHTML=`<div class="modal-backdrop" data-backdrop="true"><section class="modal" style="width:470px" role="dialog" aria-modal="true" aria-label="移动英雄位置"><header class="modal-header"><h3>把 ${e(champ(from.champion).name)} 放到哪里？</h3>${button('close','','close','quiet icon-only','aria-label="关闭"')}</header><div class="panel-body"><p class="section-copy">已有英雄会交换位置。</p><div class="chips">${slots.filter(s=>s.role!==from.role).map(s=>button('move-confirm',roleName(s.role)+(s.champion?' · 交换'+e(champ(s.champion).name):''),'','',`data-from="${from.role}" data-role="${s.role}"`)).join('')}</div></div></section></div>`;}
 else if(action==='move-confirm'){
  if(clientPreparing||runeApplying||itemSetPending)throw Error('配置应用中，完成后可换位');
  const previousRole=taskOwnRole(),next=moveChampion(slots,el.dataset.from,el.dataset.role);
  if(globalThis.localStorage)migrateBpPrivateSlots(slots,next);
  slots=next;afterPositionChange(previousRole);closeOverlay();invalidate();toast('英雄位置已调整');
 }
 else if(action==='style'){style=el.dataset.style;invalidate();}
 else if(action==='pregame-clear')await cancelPregameHero();
 else if(action==='pregame-hero')openPicker('preselection',saved.draft?.preselection?.role||taskOwnRole()||null);
 else if(action==='pick-hex')openPicker('hex');
 else if(action==='hero-pool')openPicker('pool');
 else if(action==='exclusions')openPicker('excluded');
 else if(action==='back-result'){const origin=buildReturn;closeOverlay();if(origin&&origin.signature===recommendationKey(recommendationInput())&&results[origin.index]?.id===origin.id){showResult(origin.index);overlay.querySelector('.drawer-content').scrollTop=origin.scroll;}else toast('原方案已变化，请重新推荐',true);}
  else if(action==='close')closeOverlay();
 else if(action==='picker-role'){picker.filter=el.dataset.role;renderPicker();document.getElementById('picker-search')?.focus();}
 else if(action==='ranked-curve'){acknowledgeRankedCurve(client,{companion:!!windowLayout.docked});closeOverlay();if(windowLayout.docked){companionTab='recommend';companionScroll.delete('recommend');}else route='draft';render();app.querySelector('.ranked-curve')?.scrollIntoView({block:'nearest'});return;}
 else if(action==='pick-champion'){const id=el.dataset.id;if(picker.kind==='rolepool'){const pool=saved.preferences.rolePools[picker.role];pool.heroes=pool.heroes.includes(id)?pool.heroes.filter(x=>x!==id):[...pool.heroes,id];invalidate();renderPicker();}else if(picker.kind==='pool'){saved.preferences.pool=saved.preferences.pool.includes(id)?saved.preferences.pool.filter(x=>x!==id):[...saved.preferences.pool,id];invalidate();renderPicker();}else if(picker.kind==='excluded'){saved.excluded=saved.excluded.includes(id)?saved.excluded.filter(x=>x!==id):[...saved.excluded,id];invalidate();renderPicker();}else if(picker.kind==='preselection'){const role=picker.role||taskOwnRole()||profile(champ(id)).roles[0];if(!client.connected){slots=selectManualChampion(slots,role,id);soloRole=role;lastTaskSelection={id,role,mode:'rift'};companionPreview=null;closeOverlay();invalidate();return;}if(pregamePhase(client.phase)){closeOverlay();await stagePregameIntent({champion:id});render();}else{closeOverlay();await prepareHeroClick({id,role,mode:'rift'});}return;}else if(picker.kind==='hex'){const sourcePicker=picker,layer=overlay.firstElementChild;if(!await chooseHexHero(id)||picker!==sourcePicker||overlay.firstElementChild!==layer)return;closeOverlay();render();maybeRefreshBuild(id,profile(champ(id)).roles[0],'hex');}}
 else if(action==='solo-role'){setCompanionRole(el.dataset.role);}
 else if(action==='position-auto'){setCompanionRole('');}
 else if(action==='party-range-mode'){setPartyRangeMode(el.dataset.mode);}
 else if(action==='toggle-party'){const s=slots.find(s=>s.role===el.dataset.role);s.party=!s.party;s.partyManual=true;const count=markedPartyCount(slots);saved.draft={...saved.draft,partyRangeMode:'manual',partyAutoCount:count||saved.draft?.partyAutoCount||initialPartyCount(client.party),...(client.phase==='ChampSelect'||validPartyCount(saved.draft?.partyCount)?{partyCount:count}:{})};const rangeEdit=client.connected&&client.phase==='ChampSelect'?{role:s.role,checked:s.party,selectedRoles:slots.filter(slot=>slot.party).map(slot=>slot.role),gameId:publicClientGameId(client),cellId:client.session?.localPlayerCellId}:null;const membersOpen=!!overlay.querySelector('.task-members-dialog');invalidate({rangeEdit});if(membersOpen)renderTaskMembers();}
 else if(action==='toggle-lock'){const s=slots.find(s=>s.role===el.dataset.role);guardClientSlot(s);s.locked=!s.locked;invalidate();}
 else if(action==='clear-slot'){const s=slots.find(s=>s.role===el.dataset.role);guardClientSlot(s);s.champion=null;s.locked=false;delete s.clientCellId;delete s.manualPosition;if(client.session)unassigned=unassignedPublicPicks(slots,client.session,data.champions);invalidate();}
 else if(action==='reset-draft'){slots=slots.map(s=>selectedInClient(s)?{...s,locked:true}:clearDraftPicks([s])[0]);unassigned=unassignedPublicPicks(slots,client.session,data.champions);recommendationError='';invalidate();toast('未选定的英雄已清空，客户端已选英雄和位置保留');}
 else if(action==='reset-party'){setPartyRangeMode('auto');}
 else if(action==='example'){if(slots.some(selectedInClient))throw Error('当前已有客户端选人，示例会覆盖阵容；请在空阵容时使用。');scope='context';slots=createSlots();slots[0]={...slots[0],champion:'Garen',locked:true};slots[1]={...slots[1],champion:'LeeSin',locked:true};invalidate();toast('已载入示例：队友选了盖伦和李青，你们补中下辅');}
 else if(action==='recommend'||action==='reroll'){await generate(action==='reroll');}
 else if(action==='result-detail')showResult(Number(el.dataset.index));
 else if(action==='party-route'){const index=Number(el.dataset.index),result=results[index];if(!result||resultsSignature!==recommendationKey(recommendationInput()))throw Error('选人已变化，请重新推荐');const original=result.preparationOrigin||resultCreativePlan(result),plan=selectPartyRoute(resultCreativePlan(result),el.dataset.route),reopen=!!detailResult,strategy=plan.members.length===result.analysis.members.length?strategySummary(result.analysis,{tempo:plan.tempo,why:plan.why,risk:plan.caution},saved.preferences.play.tempo,summarizeEnemyTraits(publicMatchupIds(),data.champions)):result.strategy;results[index]={...result,preparationOrigin:original,title:plan.name,reason:plan.why,reasonPoints:[plan.why],strategy,creativePlan:plan,adaptive:plan.shared,trio:null,duo:null,creative:null,origin:'adaptive'};closeOverlay();render();if(reopen)showResult(index);toast('已切换方案内行动路线，点击“就试这套”采用');}
 else if(action==='use-result'){await adoptResult(Number(el.dataset.index));await publishRoomShare({force:true});toast('已采用；点自己的英雄准备配置');}
  else if(action==='open-guide'){if(buildView?.readOnly)throw Error('当前是只读配置，请回到本人的准备操作打开指引');const identity=preparationIdentity(buildSelection());await matchupFocusChain;await guideSyncChain;await saveChain;if(!buildView||preparationIdentity(buildSelection())!==identity)throw Error('配置窗口已变化，请重新打开当前英雄的指引');const selection={...buildSelection(),augmentIds:buildView.mode==='hex'&&hexHero===buildView.id?hexSelected:buildView.augmentIds||[],compareIds:buildView.mode==='hex'&&hexHero===buildView.id?hexOptions:buildView.compareIds||[],ownedAugmentIds:buildView.mode==='hex'&&hexHero===buildView.id?hexOwned:buildView.ownedAugmentIds||[]};await openPreparedGuide(selection);if(buildView)renderBuild();toast('指引已打开；游戏中 Ctrl + Shift + H 切换穿透与交互');}
  else if(action==='guide-current'){await matchupFocusChain;await guideSyncChain;await saveChain;const prepared=myPreparation();await openPreparedGuide(prepared?.selection);}
 else if(action==='my-runes'){
  const selected=myPreparation();if(!selected?.build.runePage||selected.own.id!==el.dataset.id)throw Error('选人已变化，请核对当前英雄');
  if(selected.positionKnown===false)throw Error('请先确认本人位置，再应用符文');
  if(runeApplying||clientPreparing)throw Error('正在应用配置，请等待本次操作完成');runeApplying=true;const ticket=runeAppliedKeys.begin(runeApplicationKey(selected.own.id,selected.build.role,selected.build.runePage));reflectRunePending();
  try{await sync(false,{fresh:true});const current=myPreparation();if(!runeAppliedKeys.isCurrent(ticket)||!client.connected||current?.positionKnown===false||current?.own.id!==selected.own.id)throw Error('选人会话已变化，请核对当前英雄后重新应用');if(runeApplicationKey(current.own.id,current.build.role,current.build.runePage)!==runeApplicationKey(selected.own.id,selected.build.role,selected.build.runePage))throw Error('推荐方案已变化，请核对后重新应用');const page=structuredClone(current.build.runePage);const notice=saved.preferences.chatNotice===true?champSelectNoticePayload(current.own.id,current.build):null;if(await applyPreparedRunes(page,ticket,notice))returnToTeamAfterPreparation(current.selection);}catch(error){runeAppliedKeys.clear();throw error;}finally{runeApplying=false;render();if(buildView)renderBuild();}
 }
 else if(action==='my-build'){const own=currentPlayerSelection(client.session,data.champions,slots);if(own){if(client.mode?.id==='aram')throw Error('普通大乱斗暂未提供专用配置，请手动查询参考');if(!['rift','hex'].includes(client.mode?.id))throw Error('客户端模式尚未确认，请在配置库手动选择模式');const prepared=myPreparation();showBuild(own.id,prepared.selection.role,client.mode.id,prepared.selection);}else throw Error('当前没有你已选择的英雄');}
 else if(action==='build'){
  if(el.hasAttribute('data-result-index')){await prepareCandidate(el);return;}
  const selection=el.dataset.combo?{comboId:el.dataset.combo}:{};
  if(el.dataset.prepareClick==='true'||(el.dataset.mode||'rift')==='rift'&&client.connected&&client.phase==='ChampSelect'){const task=ownTaskPreparation()?.selection;await prepareHeroClick(task?.id===el.dataset.id&&task.role===el.dataset.role?task:{id:el.dataset.id,role:el.dataset.role,mode:'rift',...selection});}
  else showBuild(el.dataset.id,el.dataset.role,el.dataset.mode||'rift',localConfigurationPreview({id:el.dataset.id,role:el.dataset.role,mode:el.dataset.mode||'rift',...selection},client,taskOwnRole()));
 }
 else if(action==='build-partner'&&el.dataset.id){const plan=buildView?.build?.combo?.creativePlan,reference={...(plan?.id===el.dataset.combo?creativeComboContext(creativeMemberCombo(plan,el.dataset.id,el.dataset.role)):{comboId:el.dataset.combo}),...localConfigurationPreview({role:el.dataset.role},client,taskOwnRole())};if(!showSnapshotPartner(el.dataset.id,el.dataset.role,reference))showBuild(el.dataset.id,el.dataset.role,'rift',reference);}
 else if(action==='build-partner'){const d=DUOS.find(d=>d.id===el.dataset.combo);if(d){const partner=comboMembers(d).find(m=>m.champion!==buildView.id);if(partner){const reference={comboId:d.id,...localConfigurationPreview({role:partner.role},client,taskOwnRole())};if(!showSnapshotPartner(partner.champion,partner.role,reference))showBuild(partner.champion,partner.role,'rift',reference);}}}
 else if(action==='build-shared-reset'){delete buildView.sharedEquipment;renderBuild();}
 else if(action==='build-loadout'){buildView.loadoutId=el.dataset.id;buildView.coreIndex=0;if(el.dataset.id==='default'&&buildView.mode==='rift')buildView.coreAuto=true;delete buildView.sharedEquipment;delete buildView.runeId;delete buildView.customRunePage;delete buildView.skillId;delete buildView.customSkillOrder;delete buildView.coreId;delete buildView.laterIds;renderBuild();}
 else if(action==='build-quest-plan'){const next=changeCompanionPlan(data,buildSelection(),'quest-plan');delete buildView.sharedEquipment;buildView.bottomQuestPlan=next.bottomQuestPlan;buildView.laterIds=next.laterIds;renderBuild();}
 else if(action==='build-start'||action==='build-boots'){const next=changeCompanionPlan(data,buildSelection(),action==='build-start'?'start':'boots',el.dataset.id);delete buildView.sharedEquipment;for(const key of ['startId','bootsId']){delete buildView[key];if(next[key])buildView[key]=next[key];}renderBuild();}
 else if(action==='build-later'){const next=changeCompanionPlan(data,buildSelection(),'later',el.dataset.id);delete buildView.sharedEquipment;buildView.laterIds=next.laterIds;renderBuild();}
 else if(action==='build-rune'){const next=changeCompanionPlan(data,buildSelection(),'rune',el.dataset.id);delete buildView.customRunePage;Object.assign(buildView,next);renderBuild();}
 else if(action==='build-rune-reset'){delete buildView.runeId;delete buildView.customRunePage;renderBuild();}
 else if(action==='build-hex-open'){await openBuildHexWorkbench();}
 else if(action==='build-hex-back'){buildView.hexWorkbench=false;renderBuild();}
 else if(action==='build-jump'){const target=overlay.querySelector(`[data-build-section="${el.dataset.section}"]`);for(let parent=target?.parentElement;parent&&parent!==overlay;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true;target?.scrollIntoView({block:'start'});}
 else if(action==='build-mode'&&el.dataset.mode!==buildView.mode)showBuild(buildView.id,buildView.role,el.dataset.mode,{conditions:[...buildView.conditions],coreIndex:buildView.coreIndex});
 else if(action==='build-summoner'){editBuildSummoners(el,el.dataset.field,el.dataset.id);}
 else if(action==='build-skill'){const next=changeCompanionPlan(data,buildSelection(),'skill',el.dataset.id||'');delete buildView.customSkillOrder;Object.assign(buildView,next);renderBuild();}
 else if(action==='build-skill-reset'){delete buildView.skillId;delete buildView.customSkillOrder;renderBuild();}
 else if(action==='build-core'){buildView.coreIndex=Number(el.dataset.index);delete buildView.coreAuto;delete buildView.sharedEquipment;const core=buildView.build?.reference?.core?.[buildView.coreIndex];if(core)buildView.coreId='core-'+core.items.join('-');else delete buildView.coreId;delete buildView.laterIds;renderBuild();}
 else if(action==='refresh-build')await refreshConfiguration(buildView.id,buildView.role,buildView.mode);
 else if(action==='build-condition'){const c=el.dataset.condition;buildView.conditions=buildView.conditions.includes(c)?buildView.conditions.filter(x=>x!==c):[...buildView.conditions,c];renderBuild();}
 else if(action==='apply-runes'){
  if(buildView?.readOnly)throw Error('当前是只读配置，请回到本人的准备操作');
  if(runeApplying||clientPreparing)throw Error('正在应用配置，请等待本次操作完成');
  const clickedBuild=structuredClone(buildView.build),page=structuredClone(clickedBuild.runePage),viewedHero=buildView.id,viewedRole=buildView.role,knownOwn=currentPlayerSelection(client.session,data.champions,slots)?.id,key=runeApplicationKey(viewedHero,viewedRole,page);
  let ticket=client.connected?runeAppliedKeys.begin(key):null;runeApplying=true;reflectRunePending();
  try{await persist();await guideSyncChain;await sync(!client.connected,{fresh:true});if(!client.connected)throw Error(client.message);if(ticket&&!runeAppliedKeys.isCurrent(ticket))throw Error('选人会话已变化，请核对当前英雄后重新应用');const own=currentPlayerSelection(client.session,data.champions,slots)?.id;if(own&&own!==viewedHero&&own!==knownOwn){renderBuild();toast('已确认你选的是'+champ(own).name+'，当前浏览'+champ(viewedHero).name+'；请核对页面中的符文对象后再点击',true);return;}ticket||=runeAppliedKeys.begin(key);const notice=saved.preferences.chatNotice===true?champSelectNoticePayload(viewedHero,clickedBuild):null;await applyPreparedRunes(page,ticket,notice);}catch(error){runeAppliedKeys.clear();throw error;}finally{runeApplying=false;render();if(buildView)renderBuild();}
 }
 else if(action==='copy-build'){await api.copy(buildAsText(buildView.build,champ(buildView.id),data));toast('配置已复制');}
 else if(action==='favorite-build'){await addFavorite({id:savedBuild(buildView)?.id||currentBuildFavoriteId(buildView),...selectedBuildFields(buildView,{preserveUnavailable:true}),type:'build',title:`${champ(buildView.id).name} · ${buildView.build.title}${buildView.build.selectedRune?' · '+buildView.build.selectedRune.name:''}${buildView.coreIndex?' · 方案 '+(buildView.coreIndex+1):''}`,champion:buildView.id,role:buildView.role,mode:buildView.mode,conditions:buildView.conditions,coreIndex:buildView.coreIndex,...(buildView.mode==='hex'?{augmentIds:[...(buildView.augmentIds||[])],compareIds:[...(buildView.compareIds||[])],ownedAugmentIds:[...(buildView.ownedAugmentIds||[])]}:{})});renderBuild();}
  else if(action==='favorite-result'){const r=results[Number(el.dataset.index)];if(!r)throw Error('推荐已变化，请重新选择');const creativePlan=resultCreativePlan(r);await addFavorite({...(creativePlan?{creativePlan}:{}),id:findSavedTeam(saved.favorites,r,style)?.id||teamFavoriteId(r,style),type:'team',title:r.title,slots:structuredClone(r.slots),configurations:captureTeamConfigurations(r,data,preparations,guideSelection),style,scope:r.scope,...(r.scope==='solo'?{soloRole:r.soloRole||r.targets[0]}:{})});if(detailResult===r){const scroll=overlay.querySelector(".drawer-content")?.scrollTop||0;showResult(Number(el.dataset.index));overlay.querySelector(".drawer-content").scrollTop=scroll;}}
 else if(action==='copy-result'){const r=results[Number(el.dataset.index)];if(!r)throw Error('推荐已变化，请重新选择');resultCreativePlan(r);await api.copy(resultAsText(r,data));toast('组合说明已复制');}
 else if(action==='library-role'){libraryRole=el.dataset.role;render();}
 else if(action==='sync'){if(el.hasAttribute('data-client-connect')&&saved.preferences.autoSync===false){saved.preferences.autoSync=true;await persist({throwOnError:true});}await sync(true);}
 else if(action==='pin'){pinned=await api.togglePin();render();}
 else if(action==='assign-import'){const id=el.dataset.id;overlay.innerHTML=`<div class="modal-backdrop" data-backdrop="true"><section class="modal" style="width:430px" role="dialog" aria-modal="true" aria-label="安排英雄位置"><header class="modal-header"><h3>把 ${e(champ(id)?.name)} 放在哪路？</h3>${button('close','','close','quiet icon-only')}</header><div class="panel-body"><div class="chips">${slots.filter(s=>!s.champion).map(s=>button('assign-confirm',roleName(s.role),'','',`data-id="${id}" data-role="${s.role}"`)).join('')||'<p>位置已满，请先清空一个位置。</p>'}</div></div></section></div>`;}
 else if(action==='assign-confirm'){const pick=unassigned.find(p=>p.champion===el.dataset.id);slots=assignClientChampion(slots,pick,el.dataset.role);unassigned=unassigned.filter(p=>p!==pick);closeOverlay();invalidate();}
 else if(action==='hex-tab'){hexTab=el.dataset.tab;render();}
 else if(action==='hex-rank-sort'){hexRankSort=el.dataset.sort;render();}
 else if(action==='hex-aug-rarity'){hexAugRarity=el.dataset.rarity;render();}
 else if(action==='hex-aug-sort'){hexAugSort=el.dataset.sort;render();}
 else if(action==='hex-aug-combos'){hexShowCombos=!hexShowCombos;render();}
 else if(action==='hex-radar-source'){hexRadarSource=el.dataset.source;render();}
 else if(action==='hex-radar-stat-only'){hexRadarStatOnly=!hexRadarStatOnly;render();}
 else if(action==='hex-rank-pick-hero'){
  const ownsView=hexChoiceOwner(),sourceTab=hexTab;
  if(await chooseHexHero(el.dataset.id)&&ownsView()&&hexTab===sourceTab){hexTab='handbook';render();}
 }
 else if(action==='augment-detail')showAugment(Number(el.dataset.id));
 else if(action==='compare-augment'){await changeHexRound('compare',Number(el.dataset.id),el);finishHexWorkbenchChange();}
 else if(action==='clear-compare'){await changeHexRound('clear',undefined,el);render();}
 else if(action==='own-augment'){await changeHexRound('own',Number(el.dataset.id),el);finishHexWorkbenchChange();toast('已标记为本局已选');}
 else if(action==='remove-owned'){await changeHexRound('remove',Number(el.dataset.id),el);render();}
 else if(action==='scan-hex-cards'){if(!api?.scanHexCards)throw Error('识卡仅在桌面客户端中可用');const activeHero=windowLayout.docked?currentHexRound()?.hero||hexHero:hexHero;el.disabled=true;try{const res=await api.scanHexCards({hero:activeHero});if(res?.error)toast(res.error,true);else if(res?.verdict?.summary)toast(res.verdict.summary);}finally{el.disabled=false;}}
 else if(action==='scan-hex-file'){if(!api?.scanHexFile)throw Error('截图测试仅在桌面客户端中可用');const activeHero=windowLayout.docked?currentHexRound()?.hero||hexHero:hexHero;el.disabled=true;try{const res=await api.scanHexFile({hero:activeHero});if(res?.error)toast(res.error,true);else if(res?.verdict?.summary)toast(res.verdict.summary);}finally{el.disabled=false;}}
 else if(action==='guide-auto-show'){saved.preferences.guideAutoShow=saved.preferences.guideAutoShow===false;persist();render();}
 else if(action==='guide-feature'){if(!['guideEconomy','guideEquipment','guideSkills','guideJungle'].includes(el.dataset.field))return;saved.preferences[el.dataset.field]=saved.preferences[el.dataset.field]===false;persist();render();}
 else if(action==='post-game-popup'){saved.preferences.postGamePopup=saved.preferences.postGamePopup===false;persist();render();}
 else if(action==='auto-live'){saved.preferences.autoLive=saved.preferences.autoLive===false;persist();render();}
 else if(action==='toggle-augment'){const id=Number(el.dataset.id);if(hexSelected.includes(id))hexSelected=hexSelected.filter(x=>x!==id);else{if(!hexHandbookAugments(data).some(a=>a.id===id))throw Error('当前版本没有这项强化');if(hexSelected.length>=5)throw Error('最多保留 5 项备选强化');hexSelected.push(id);}closeOverlay();render();}
 else if(action==='hex-pool-round'){const n=/^\d+$/.test(el.dataset.round)?Number(el.dataset.round):el.dataset.round;if(hexHeroPool({data,hero:hexHero,round:n,mechanism:hexMechanism}).round===n){hexPoolRound=n;render();}}
 else if(action==='hex-hero-filter'){hexForHero=!hexForHero;hexSelectedOnly=false;render();}
 else if(action==='refresh-hex'){el.disabled=true;try{await refreshConfiguration(hexHero,profile(champ(hexHero)).roles[0],'hex');}finally{el.disabled=false;}}
 else if(action==='hex-selected'){hexSelectedOnly=!hexSelectedOnly;render();}
 else if(action==='save-hex'){hexSelected=hexCurrentAugmentIds(data,hexSelected);if(!hexSelected.length)throw Error('先挑选强化再收藏');await addFavorite({id:hexFavoriteId(),type:'hex',champion:hexHero,title:`${hexHero?champ(hexHero).name:'我的'} · 海克斯灵感`,augments:[...hexSelected],compareIds:[...hexOptions],ownedAugmentIds:[...hexOwned]});}
 else if(action==='review-obsolete-hex'){const review=captureObsoleteHexFavorites(),count=review.targets.length;if(!count)return;closeOverlay();obsoleteHexFavoriteReview=review;overlay.innerHTML=`<div class="modal-backdrop" data-backdrop="true"><section class="modal" role="dialog" aria-modal="true" aria-label="移除旧版收藏"><header class="modal-header"><h2>移除 ${count} 项旧版海克斯收藏？</h2>${button('close','','close','quiet icon-only','aria-label="关闭"')}</header><div class="panel-body"><p>仅移除已隐藏的海克斯收藏，当前版本与其他模式收藏保留。</p></div><footer class="modal-footer">${button('close','保留','','quiet')}${button('clear-obsolete-hex','确认移除','','primary')}</footer></section></div>`;}
 else if(action==='clear-obsolete-hex'){await clearObsoleteHexFavorites(obsoleteHexFavoriteReview);closeOverlay();render();}
 else if(action==='delete-favorite'){await changeFavorites(saved.favorites.filter((_,i)=>i!==Number(el.dataset.index)),'已移出收藏');}
 else if(action==='open-team-build'){const f=saved.favorites[Number(el.dataset.index)],selection=f?.type==='team'&&f.configurations?.[Number(el.dataset.member)];if(!selection)throw Error('收藏配置已变化，请重新打开');const snapshotSource={slots:f.slots,scope:f.scope,creativePlan:f.creativePlan||null,configurations:f.configurations||[],selection},conflict=favoriteSnapshotConflict(snapshotSource);showBuild(selection.id,selection.role,selection.mode,{...selection,...(conflict?{readOnly:true,savedSnapshotConflict:true}:{})},{exactSelection:true,snapshotSource});}
 else if(action==='update-team-favorite'){const index=Number(el.dataset.index),f=saved.favorites[index];if(f?.type!=='team')throw Error('组合收藏已变化');if(f.scope==='solo'&&!f.soloRole)throw Error('旧单人收藏未保存位置，请重新推荐并收藏');const configurations=captureTeamConfigurations({...f,targets:f.soloRole?[f.soloRole]:[]},data,preparations,guideSelection);if(JSON.stringify(configurations)===JSON.stringify(f.configurations||[])){toast('成员配置没有变化，原收藏已保留');return;}const next={...f,configurations,version:data.version};await changeFavorites(saved.favorites.map((favorite,i)=>i===index?next:favorite),'已更新收藏里的成员配置');}
 else if(action==='open-favorite'){const f=saved.favorites[Number(el.dataset.index)];if(!hexFavoriteIsCurrent(data,f))throw Error('这套海克斯收藏不适用于当前版本');if(f.type==='team'){
   const connectedDraft=client.connected&&client.phase==='ChampSelect';
   if(connectedDraft){await sync(false,{fresh:true});if(!client.connected||client.phase!=='ChampSelect'||!client.session)throw Error('无法确认本局选人，已保留当前阵容，请重新连接后载入');}
   preservePlayerPosition();const availability=localPickEligibility(client,slots,data.champions,{scope:f.scope,soloRole:f.soloRole,playerPosition:saved.draft?.playerPosition});const restored=restoreTeamFavorite(f,slots,data.champions,client.connected&&client.phase==='ChampSelect'?client.session:null,{eligibleByRole:availability.eligibleByRole,confirmedPick:availability.confirmedPick,catalogStatus:data.catalogInfo?.status,patch:data.patch});
   slots=restored.slots;unassigned=restored.unassigned;activeCreativePlan=restored.creativePlan;if(saved.draft)delete saved.draft.catalogChoice;lastTaskSelection=null;
   creativePlanNotice=restored.conflicts.some(conflict=>conflict.kind==='plan')?'收藏配合与本局成员不一致，原说明仍可在收藏中查看。':restored.creativePlan&&!automaticCreativePlan(restored.creativePlan,data.catalogInfo?.status,data.patch)?'收藏中的原配合说明已保留；当前资格需重新核对，可重新推荐以查看可用子组。':'';
   for(const selection of restored.configurations)preparations.remember(selection);
   if(f.scope==='solo')soloRole=restored.markedLocalRole||f.soloRole;else if(f.soloRole)soloRole=f.soloRole;
   style=f.style||'fun';scope=f.scope||'context';route='draft';invalidate();
   const conflicts=restored.conflicts.filter(conflict=>conflict.role).map(conflict=>roleName(conflict.role)+'的'+(champ(conflict.champion)?.name||conflict.champion)+(conflict.reason==='unavailable'?'本局不可选':conflict.reason==='locked'?'与锁定英雄冲突':'与当前安排冲突'));
   toast('已载入 '+restored.loadedMembers+' 位开黑成员 · '+restored.configurations.length+' 套配置'+(conflicts.length?'；'+conflicts.join('、')+'，已保留当前安排；替换手动锁定英雄前请先解锁，公开禁选与敌方占用需另选英雄':'')+(restored.skippedConfigurations?'；'+restored.skippedConfigurations+' 套配置因成员或配合不匹配未载入':''),!!restored.conflicts.length);
  }else if(f.type==='build'){showBuild(f.champion,f.role,f.mode,{conditions:f.conditions||[],coreIndex:f.coreIndex||0,loadoutId:f.loadoutId||'default',runeId:f.runeId||undefined,...(f.customRunePage?{customRunePage:structuredClone(f.customRunePage)}:{}),skillId:f.skillId||undefined,...(f.customSkillOrder?{customSkillOrder:structuredClone(f.customSkillOrder)}:{}),coreId:f.coreId||undefined,startId:f.startId||undefined,bootsId:f.bootsId||undefined,summonerIds:f.summonerIds?[...f.summonerIds]:undefined,sourceOpponent:f.sourceOpponent,sharedEquipment:f.sharedEquipment?structuredClone(f.sharedEquipment):undefined,comboId:f.comboId,...(f.creativePlan?{creativePlan:f.creativePlan}:{}),...(f.bottomQuestPlan?{bottomQuestPlan:true}:{}),...(f.mode==='rift'&&f.laterIds!==undefined?{laterIds:[...f.laterIds]}:{}),...(f.mode==='hex'?{augmentIds:(f.augmentIds||[]).filter(id=>data.augments.some(a=>a.id===id)),compareIds:(f.compareIds||[]).filter(id=>data.augments.some(a=>a.id===id)),ownedAugmentIds:(f.ownedAugmentIds||[]).filter(id=>data.augments.some(a=>a.id===id))}:{})});}else{const ownsView=hexChoiceOwner();if(champ(f.champion)){if(!await chooseHexHero(f.champion)||!ownsView())return;}else{hexHeroSelectionRevision++;hexHero=null;refreshHexNotes();}hexSelected=hexCurrentAugmentIds(data,f.augments);hexSelectedOnly=true;hexForHero=false;hexQuery='';hexRarity='all';hexTab='handbook';route='hex';render();}}
 else if(action==='auto-sync'){saved.preferences.autoSync=saved.preferences.autoSync===false;persist();render();}
 else if(action==='auto-check'){saved.preferences.autoCheck=!saved.preferences.autoCheck;persist();render();}
 else if(action==='refresh-statistics'){if(!api.checkDataFeed)throw Error('请在桌面版中更新资料');const info=await dataOperation(api.checkDataFeed());if(!hasDataRevision(info))dataState.local({dataFeed:info});render();toast(data.dataFeed?.message||info.message,data.dataFeed?.phase==='offline');}
 else if(action==='adopt-server-data'){if(!api.adoptDataGeneration)throw Error('请在桌面版中采用资料');el.disabled=true;try{const info=await dataOperation(api.adoptDataGeneration(el.dataset.release));if(!hasDataRevision(info))dataState.local({dataFeed:info});toast(data.dataFeed?.message||info.message);}finally{render();}}
 else if(action==='update')await updateData();
 else if(action==='app-update-check-toggle'){saved.preferences.appUpdateCheck=!saved.preferences.appUpdateCheck;persist();render();}
 else if(action==='app-update-check')await checkAppUpdate();
 else if(action==='app-update-download')await downloadAppUpdate();
 else if(action==='app-update-cancel')await stopAppUpdateDownload();
 else if(action==='app-update-pause')await stopAppUpdateDownload(true);
 else if(action==='app-update-install')await installAppUpdate();
 else if(action==='app-update-open-folder'){if(!api.openAppUpdateFolder)throw Error('请在桌面版打开更新文件夹');try{await api.openAppUpdateFolder();}catch(error){toast(String(error.message||'无法打开更新文件夹').replace(/^Error invoking remote method '[^']+':(?: Error:)?\s*/,''),true);}}
 else if(action==='app-update-delete'){try{await api.deleteAppUpdate();appUpdate={phase:'idle',release:null,received:0,total:null,error:'',via:null};render();}catch(err){toast(err.message,true);}}
 else if(action==='app-update-dismiss'){saved.preferences.dismissedAppVersion=appUpdate.release?.tag;await persist();appUpdate={phase:'current',dismissed:true,release:appUpdate.release,received:0,total:null,error:'',via:null};render();}
else if(action==='app-update-mirror-preset'){await saveUpdateMirror(String(el.dataset.url||''));render();}
else if(action==='app-update-mirror-clear'){await saveUpdateMirror('');render();}
 else if(action==='refresh-pairs')await refreshPairData();
 else if(action==='launch-game'){if(!api.launchGame)throw Error('请在桌面版启动游戏');el.disabled=true;try{const r=await api.launchGame();toast(r.connected?'客户端已连接':'已打开'+r.label+'，登录后自动连接');await sync(false,{fresh:true});}finally{render();}}
 else if(action==='choose-launch-path'){const p=await api.chooseLaunchPath?.();if(p){saved.preferences.launchPath=p;await persist({throwOnError:true});render();}}
 else if(action==='reset-launch-path'){saved.preferences.launchPath='';await persist({throwOnError:true});render();}
 else if(action==='choose-dir'){const dir=await api.chooseDirectory();if(dir){saved.preferences.installPath=dir;await persist();render();await sync(true);}}
 else if(action==='export'){if(favoriteSaving)throw Error('收藏正在保存，请稍后再备份');await saveChain;if(await api.exportState())toast('收藏与偏好已导出');}
 else if(action==='import'){if(favoriteSaving)throw Error('收藏正在保存，请稍后再导入');if(pendingBuildSourceEpoch!==null)throw Error('配置来源正在切换，请稍后再导入');await saveChain;const importEpoch=++buildSourceEpoch,state=await api.importState({source:normalizeBuildSource(data.buildSource),sourceEpoch:importEpoch});if(state){if(importEpoch!==buildSourceEpoch){toast('已合并备份，后续来源选择将保留');return;}saved=state;savedBase=structuredClone(state);preparations.restore(saved.preparations);dataState.selectSource();style=saved.preferences.style;syncStreamerPreference();invalidate();toast('已合并收藏与配置并恢复偏好；推荐已按新条件清空');}}
 else if(action==='link')await api.openLink(el.dataset.url);
 }catch(err){toast(err.message||'操作没有完成，请重试',true);}
});
document.addEventListener('submit',event=>{if(event.target.id==='history-search'){event.preventDefault();history.state.query=document.getElementById('history-query').value;const search=event.target.closest('details');if(search)search.open=false;submitHistorySearch().catch(error=>toast(error.message,true));return;}if(event.target.id==='catalog-form'){event.preventDefault();overlay.querySelector('[data-action=catalog-save]')?.click();}});
document.addEventListener('input',event=>{if(event.target.id==='history-query')history.state.query=event.target.value;});
document.addEventListener('change',async event=>{const el=event.target;if(!el.matches('[data-hex-option-input]')||!el.value.trim())return;try{const inBuild=overlay.contains(el)&&buildView?.hexWorkbench,id=resolveHexAugmentInput(el.value,hexManualAugments(data,{includeDisabled:true})),context=el.closest('[data-hex-context]')?.dataset.hexContext,record=[hexRoundSnapshot.live,hexRoundSnapshot.manual].find(row=>row?.context===context);if(!record?.options.includes(id))await changeHexRound('compare',id,el);if(inBuild)renderBuild();else render();const host=inBuild?overlay:document; (host.querySelector('[data-hex-option-input]:not(:disabled)')||host.querySelector('.hex-workspace-options [data-augment="'+id+'"] [data-action=augment-detail]')||host.querySelector('.hex-comparison [data-augment="'+id+'"] summary'))?.focus();}catch(error){toast(error.message,true);}});
document.addEventListener('change',event=>{const el=event.target,tab=history.current();if(tab&&el.dataset.historyTool==='mastery-query'&&!history.state.streamer){tab.masteryQuery=String(el.value).slice(0,96);render();}});
document.addEventListener('input',event=>{const el=event.target,tab=history.current(),detail=tab?.details[el.dataset.historyChart];if(!detail||el.dataset.chartField!=='rawStatsQuery')return;detail.rawStatsQuery=String(el.value).slice(0,96);if(!updateHistoryCards())render();});
document.addEventListener('change',event=>{const tab=history.current(),field=event.target.dataset.historyPage;if(!tab?.page||!['count','queue'].includes(field))return;const change=field==='count'?{count:Number(event.target.value),start:0}:{queue:event.target.value?Number(event.target.value):'',start:0};if(field==='queue')history.filter('queue',change.queue);history.load(tab,change).catch(error=>toast(error.message,true));});
document.addEventListener('change',event=>{const el=event.target,tab=history.current();if(!tab||!el.hasAttribute('data-history-tree-path'))return;try{const advanced=tab.filter.advanced||{mode:'all',rules:[]},tree=updateHistoryFilterTree(advanced.tree,{action:'set',path:el.dataset.historyTreePath,field:el.dataset.historyTreeField,value:el.value});history.filter('advanced',{...advanced,tree});}catch(error){toast(error.message,true);render();}});
document.addEventListener('change',event=>{
 const el=event.target;if(el.dataset.historyTool==='streamer'||el.dataset.ongoingField==='streamer'){setStreamerPreference(el.checked).catch(error=>toast(error.message,true));return;}
 const field=el.dataset.ongoingField,tag=el.dataset.ongoingTag;if(!field&&!tag)return;
 const value=tag?{tags:el.checked?[...ongoing.state.settings.tags,tag]:ongoing.state.settings.tags.filter(v=>v!==tag)}:{[field]:el.type==='checkbox'?el.checked:el.type==='number'?Number(el.value):el.value};
 ongoing.configure(value).then(()=>{history.state.streamer=ongoing.state.settings.streamer;if(route==='ongoing'&&ongoing.state.settings.enabled)ongoing.start();saved.preferences.ongoing=ongoing.state.settings;return persist();}).catch(error=>toast(error.message,true));
});
document.addEventListener('change',event=>{const field=event.target.dataset.historyField,tab=history.current();if(event.target.dataset.historyChart&&tab){const detail=tab.details[event.target.dataset.historyChart];if(detail){detail[event.target.dataset.chartField]=event.target.multiple?[...event.target.selectedOptions].map(option=>option.value):event.target.value;if(!updateHistoryCards())render();}return;}if(event.target.hasAttribute('data-history-rule')&&tab){const advanced=tab.filter.advanced,index=Number(event.target.dataset.historyRule);history.filter('advanced',{...advanced,rules:advanced.rules.map((r,i)=>i===index?{...r,[event.target.dataset.ruleField]:event.target.value}:r)});return;}if(!field)return;if(field==='source'||field==='server'){if(history.state[field]!==event.target.value){history.state[field]=event.target.value;historySearchIntent=null;history.state.error='';history.cancelSearch();}return;}if(field==='advanced-mode'&&tab){history.filter('advanced',{...tab.filter.advanced,mode:event.target.value});return;}if(field.startsWith('filter-'))history.filter(field.slice(7),event.target.type==='checkbox'?event.target.checked:event.target.value);});
function updateHexRankSearch(event){
 const {id,value}=event.target;
 if(id==='hex-rank-search')hexRankQuery=value;
 else if(id==='hex-aug-search')hexAugQuery=value;
 else if(id==='hex-radar-search')hexRadarQuery=value;
 else return;
 if(!event.isComposing)render();
}
document.addEventListener('compositionend',updateHexRankSearch);
document.addEventListener('input',event=>{updateHexRankSearch(event);const el=event.target;if(el.id==='combo-search'&&comboView){comboView.query=el.value;document.getElementById('combo-list').innerHTML=combinationRows(data,comboView,slots);}if(el.id==='picker-search'){picker.query=el.value;document.getElementById('picker-grid').innerHTML=pickerTiles();}if(el.id==='library-search'){libraryQuery=el.value;document.getElementById('library-grid').innerHTML=libraryTiles();}if(el.id==='hex-search'){hexQuery=el.value;document.getElementById('augment-grid').innerHTML=augmentTiles();}if(el.id==='room-invite')roomInvite=el.value;if(el.id==='room-pin')roomPin=el.value;if(el.id==='room-relay-room')roomRelayRoom=el.value;if(el.id==='room-relay-url')roomRelayUrl=el.value;});
document.addEventListener('change',event=>{const el=event.target;if(el.id==='hex-mechanism'){hexMechanism=el.value;hexPoolRound=0;render();return;}if(el.id==='hex-pool-filter'){if(['all','observed','unobserved','reference','disabled','special','unknown'].includes(el.value))hexPoolFilter=el.value;document.getElementById('augment-grid').innerHTML=augmentTiles();return;}if(el.id==='familiarity-mass'){saved.preferences.familiarityMass=Number(el.value)/100;invalidate();return;}if(el.id==='include-preselected'){saved.preferences.includePreselected=el.checked;invalidate();return;}if(el.id==='flash-slot'){saved.preferences.flashSlot=el.value;persist();render();if(buildView)renderBuild();return;}if(el.id==='room-auto'){saved.preferences.roomAuto=el.checked;persist();render();return;}if(el.hasAttribute('data-matchup-target')){try{changeMatchupTarget(el);}catch(error){toast(error.message,true);render();if(buildView)renderBuild();}return;}if(el.dataset.buildSourceField){try{const source=requireBuildSource({...normalizeBuildSource(buildSourceDraft||data.buildSource),[el.dataset.buildSourceField]:el.value});changeWindowBuildSource(source);}catch(error){toast(error.message,true);}return;}if(el.dataset.presentationModule){const panel=overlay.firstElementChild;api.presentation({field:'toggleModule',value:el.dataset.presentationModule}).then(value=>{saved.preferences.presentation=value;render();if(panel&&overlay.firstElementChild===panel)updatePresentationDialog(overlay,value);}).catch(error=>toast(error.message,true));return;}if(el.id==='companion-width'){saved.preferences.companionWidth=Number(el.value);persist().then(()=>api.windowLayoutControl('follow')).then(acceptWindowLayout).catch(error=>toast(error.message,true));return;}if(el.id==='party-ids'){saved.preferences.partyIds=normalizePartyIds(el.value);persist().then(()=>sync(false,{fresh:true}));return;}if(el.id==='configuration-role'){try{changeConfigurationRole(el);}catch(error){toast(error.message,true);if(overlay.contains(el))renderBuild();else render();}return;}if(el.id==='solo-role'||el.id==='task-own-role'){if(el.id==='solo-role'&&client.connected&&pregamePhase(client.phase)){stagePregameIntent({role:el.value}).catch(error=>{toast(error.message,true);render();});return;}try{setCompanionRole(el.value);if(el.id==='solo-role'&&client.connected&&client.phase==='ChampSelect'&&!localPickLocked(client.session))claimPosition(el.value).catch(error=>toast(error.message,true));if(el.id==='task-own-role')renderTaskMembers();}catch(error){toast(error.message,true);render();}return;}if(el.dataset.buildSummoner){try{editBuildSummoners(el,'summoner-'+el.dataset.buildSummoner,el.value);}catch(error){toast(error.message,true);renderBuild();}return;}if(el.dataset.companionField){try{editCompanionPlan(el,el.dataset.companionField,el.value);}catch(error){toast(error.message,true);render();}return;}if(el.id==='companion-scope'){scope=el.value;invalidate();}if(el.id==='companion-style'){style=el.value;invalidate();}if(el.id==='guide-after-game'){saved.preferences.guideAfterGame=el.value;persist();}if(el.id==='update-mirror'){if(replacingApp||el.isConnected===false)return;el.restoredChangeDraft=false;try{const value=normalizeMirrorBase(el.value);el.value=value;saveUpdateMirror(value).catch(error=>toast(error.message,true));}catch(error){toast(error.message,true);}render();}if(['play-difficulty','play-tempo','play-unusual','play-meleeBottom'].includes(el.id)){saved.preferences.play[el.id.slice(5)]=el.type==='checkbox'?el.checked:el.value;invalidate();}if(el.dataset.rolePoolMode){saved.preferences.rolePools[el.dataset.rolePoolMode].mode=el.value;invalidate();}if(el.matches('[data-catalog-member],#catalog-form select[name^="role-"]')){const i=el.dataset.catalogMember??el.name.split('-')[1],form=el.closest('form'),id=form.querySelector('[name="hero-'+i+'"]').value,role=form.querySelector('[name="role-'+i+'"]').value;form.querySelector('[name="loadout-'+i+'"]').innerHTML=editorLoadouts(data,id,role);}if(comboView&&['combo-style','combo-fit','combo-source','combo-configured','combo-tempo'].includes(event.target.id)){if(event.target.id==='combo-tempo')comboView.tempo=event.target.value;else if(event.target.id==='combo-style')comboView.style=event.target.value;else if(event.target.id==='combo-source')comboView.source=event.target.value;else if(event.target.id==='combo-configured')comboView.configured=event.target.checked;else comboView.fit=event.target.checked;document.getElementById('combo-list').innerHTML=combinationRows(data,comboView,slots);}if(event.target.id==='pool-mode'){saved.preferences.poolMode=event.target.value;invalidate();}if(event.target.id==='hex-category'){hexCategory=event.target.value;document.getElementById('augment-grid').innerHTML=augmentTiles();}if(event.target.id==='build-role'&&event.target.value!==buildView.role){if(scope==='solo'&&currentPlayerSelection(client.session,data.champions,slots)?.id===buildView.id){soloRole=event.target.value;persist();}showBuild(buildView.id,event.target.value,buildView.mode);}if(event.target.id==='hex-rarity'){hexRarity=event.target.value;document.getElementById('augment-grid').innerHTML=augmentTiles();}if(el.id==='room-nick'){if(replacingApp||el.isConnected===false)return;el.restoredChangeDraft=false;const clean=sanitizeNick(el.value)||'队友';el.value=clean;if(saved.preferences.roomNick!==clean){saved.preferences.roomNick=clean;persist();}}if(el.id==='room-relay-url'){if(replacingApp||el.isConnected===false)return;el.restoredChangeDraft=false;roomRelayUrl=el.value;const clean=normalizeRelayUrl(el.value);if(clean){el.value=clean;if(saved.preferences.relayUrl!==clean){saved.preferences.relayUrl=clean;persist();}}}});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.defaultPrevented){if(activeOverlaySelect?.isConnected){deferOverlaySelect();return;}if(!activeAppSelect){if(!overlay.firstElementChild&&closeRecommendationMenus({restoreFocus:true}))event.preventDefault();else closeOverlay();}}if(event.key==='Tab'&&overlay.firstElementChild){const focusable=[...overlay.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],summary')].filter(el=>el.getClientRects().length&&el.checkVisibility({visibilityProperty:true}));const first=focusable[0],last=focusable.at(-1);if(!first){event.preventDefault();const dialog=overlay.querySelector('[role="dialog"]')||overlay.firstElementChild;if(!dialog.hasAttribute('tabindex'))dialog.tabIndex=-1;dialog.focus();}else if(!overlay.contains(document.activeElement)){event.preventDefault();(event.shiftKey?last:first)?.focus();}else if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}});
document.addEventListener('change',event=>{
 if(event.target.id!=='room-role')return;
 try{chooseRoomRole(event.target.value);}catch(error){toast(error.message,true);render();}
});
document.addEventListener('change',event=>{
 const input=event.target;if(!input.hasAttribute('data-skill-index')&&input.id!=='build-skill')return;event.stopImmediatePropagation();
 try{
  const field=input.id==='build-skill'?'skill':'skill-custom:'+input.dataset.skillIndex;
  if(input.dataset.skillSurface==='companion')editCompanionPlan(input,field,input.value);
  else{const next=changeCompanionPlan(data,buildSelection(),field,input.value);delete buildView.customSkillOrder;Object.assign(buildView,next);renderBuild();}
 }catch(error){toast(error.message,true);if(input.dataset.skillSurface==='companion')render();else renderBuild();}
},true);
document.addEventListener('change',event=>{
 const el=event.target;if(!el.hasAttribute('data-rune-field'))return;event.stopImmediatePropagation();
 try{
  const field='rune-custom:'+el.dataset.runeField;
  if(el.dataset.runeSurface==='companion')editCompanionPlan(el,field,el.value);
  else{const next=changeCompanionPlan(data,buildSelection(),field,el.value);Object.assign(buildView,next);renderBuild();}
 }catch(error){toast(error.message,true);if(el.dataset.runeSurface==='companion')render();else renderBuild();}
},true);
function positionFitTooltip(event){const number=event.target.closest?.('.lineup-fit-number'),tip=number?.querySelector('.lineup-fit-hover');if(!tip||dismissedFitTooltip===number)return;dismissedFitTooltip=null;for(const open of document.querySelectorAll('.lineup-fit-hover:popover-open'))if(open!==tip)open.hidePopover();if(!tip.matches(':popover-open'))tip.showPopover();const bounds=number.getBoundingClientRect(),width=tip.offsetWidth||230,height=tip.offsetHeight||230;tip.style.left=Math.max(8,Math.min(innerWidth-width-8,bounds.right-width))+'px';tip.style.top=Math.max(8,Math.min(innerHeight-height-8,bounds.bottom+6))+'px';}
let dismissedFitTooltip=null;
document.addEventListener('pointerover',positionFitTooltip);document.addEventListener('pointermove',positionFitTooltip);document.addEventListener('focusin',positionFitTooltip);
function hideFitTooltip(event){const number=event.target.closest?.('.lineup-fit-number');if(number&&!number.contains(event.relatedTarget)){if(dismissedFitTooltip===number)dismissedFitTooltip=null;number.querySelector('.lineup-fit-hover')?.hidePopover();}}
document.addEventListener('pointerout',hideFitTooltip);document.addEventListener('focusout',hideFitTooltip);
document.addEventListener('keydown',event=>{
 if(event.key!=='Escape'||event.defaultPrevented)return;
 const tips=document.querySelectorAll('.lineup-fit-hover:popover-open');if(!tips.length)return;
 for(const tip of tips){dismissedFitTooltip=tip.closest('.lineup-fit-number');tip.hidePopover();}
 event.preventDefault();
},true);
document.addEventListener('change',event=>{
 if(event.target.id==='patch-version'){patchVersion=event.target.value;render();return;}
 const field=event.target.dataset.rankingFilter;if(!field)return;
 if(field==='provider'){rankingProvider=event.target.value==='tencent101'?'tencent101':'opgg';if(rankingProvider==='tencent101'&&rankingSort==='samples')rankingSort='rank';resetCompanionRankingScroll();render();if(rankingProvider==='tencent101')nationalState().refresh(nationalRankInput());return;}
 if(field==='national-tier'){if(!NATIONAL_TIERS.some(t=>t.id===event.target.value))return;nationalTier=event.target.value;resetCompanionRankingScroll();render();nationalState().refresh(nationalRankInput());return;}
 if(field==='sort')rankingSort=['rank','winRate','pickRate','samples'].includes(event.target.value)?event.target.value:'rank';
 else if(['region','tier'].includes(field))rankingSource=normalizeBuildSource({...rankingSource||data.buildSource,[field]:event.target.value});
 resetCompanionRankingScroll();render();
});
document.addEventListener('input',event=>{
 if(event.target.id==='reference-search'){referenceQuery=event.target.value;const grid=document.getElementById('reference-grid');if(grid)grid.innerHTML=referenceHeroTiles(data,{query:referenceQuery,role:referenceRole});return;}
 if(event.target.id==='item-reference-search'){referenceItemQuery=event.target.value;const grid=document.getElementById('item-reference-grid');if(grid){grid.innerHTML=referenceItemTiles(data,{query:referenceItemQuery,mode:referenceItemMode,scope:referenceItemScope,id:referenceItem});const count=document.querySelector('[data-item-reference-count]');if(count)count.textContent=String(grid.querySelectorAll('.item-reference-tile').length);}return;}
 if(event.target.id==='patch-search'){patchQuery=event.target.value;const start=event.target.selectionStart;render();const input=document.getElementById('patch-search');input?.focus({preventScroll:true});try{input?.setSelectionRange(start,start);}catch{}return;}
 if(event.target.id!=='ranking-search')return;rankingQuery=event.target.value;const start=event.target.selectionStart,end=event.target.selectionEnd;
 render();const input=document.getElementById('ranking-search');input?.focus({preventScroll:true});try{input?.setSelectionRange(start,end);}catch{}
});
document.addEventListener('error',event=>{const img=event.target;if(img.tagName!=='IMG')return;if(img.dataset.fallback){const url=img.dataset.fallback;delete img.dataset.fallback;img.src=url;}else{img.style.visibility='hidden';}},true);
window.addEventListener('unhandledrejection',event=>{toast(event.reason?.message||'操作失败，请重试',true);event.preventDefault();});
let stopDataUpdates;
window.addEventListener('pagehide',()=>{if(appUpdateStart?.waitingSource)appUpdateStart=null;stopDataUpdates?.();dataState.dispose();});
try{api.onHexRound?.(acceptHexRound);api.onHexScanResult?.(res=>{if(res?.slots?.length)render();});stopDataUpdates=api.onData?.(acceptSharedData);boot=await api.bootstrap();appUpdate=boot.appUpdate||appUpdate;saved=boot.state;try{dataState.bootstrap({data:boot.data,revision:boot.dataRevision||0});}finally{boot.data=null;}savedBase=structuredClone(saved);stateRevision=boot.stateRevision||0;stateRecovery=saved.recovery||null;
 history.state.streamer=saved.preferences.ongoing?.streamer===true;
 ongoing.configure(saved.preferences.ongoing||{}).catch(()=>{});
  acceptHexRound(boot.hexRound);client=boot.client||client;championUsage=boot.championUsage||null;history.observeClient({...client,historySession:championUsage?.session||''});runeAppliedKeys.observe(client);windowLayout=boot.windowLayout||{docked:false};api.onWindowLayout?.(acceptWindowLayout);
 room=await api.roomStatus?.()||null;if(room?.mode==='host')roomAddresses=await api.roomAddresses?.()||[];
 applyRoomSnapshot(room);
 roomRelayUrl=initialRelayUrl(saved.preferences.relayUrl);roomTransport=room&&room.mode!=='idle'?(room.transport==='relay'?'relay':'lan'):'relay';
 api.onRoomUpdate?.(snapshot=>{
  const count=sidebarRoomCount(room);
  applyRoomSnapshot(snapshot);refreshPartyRange();
  if(windowLayout.docked||route==='draft'||route==='room')render();
  else if(count!==sidebarRoomCount(room))refreshMainSidebar();
 });
  preparations.restore(saved.preparations);guideSelection=saved.guide?.selection||null;if(guideSelection){if(!preparations.recall(guideSelection))preparations.remember(guideSelection);guideSyncBase=guideSelection;lastGuideSyncKey=buildChoiceKey(guideSelection);}
 api.onPresentation?.(value=>{saved.preferences.presentation=value;applyPresentation(value);if(overlay.querySelector('.theme-settings'))updateThemeDialog(overlay,value);else if(overlay.querySelector('.presentation-settings'))updatePresentationDialog(overlay,value);});
 api.onGuideSelection?.((selection,meta={})=>receiveGuideSelection(selection,meta.revision));
 api.onOpenBuild?.(selection=>{showBuild(selection.id,selection.role,selection.mode,selection);});
 api.onMainPage?.(destination=>{if(windowLayout.docked)return;if(destination?.route==='reference'&&champ(destination.id)){referenceKind='champions';referenceHero=destination.id;referenceTab=destination.tab==='changes'?'changes':'skills';referenceSkill='Q';referenceVariant=0;route='reference';}else if(destination?.route==='hex-source'&&champ(destination.id)){hexHeroSelectionRevision++;hexHero=destination.id;refreshHexNotes();hexTab='handbook';route='hex';}else if(destination?.route==='settings')route='settings';else if(destination?.route==='history'){route='history';history.openOwnGame(destination.gameId).catch(error=>toast(error.message,true));}else return;closeOverlay();render();if(destination.route==='hex-source'){const linked=destination.routeId?.match(/^([A-Za-z][A-Za-z0-9]{0,39})-item-(\d+)$/);if(linked?.[1]===destination.id&&data.augments.some(a=>a.id===Number(linked[2]))){showAugment(Number(linked[2]));return;}const details=[...document.querySelectorAll('.hex-route-details')].find(row=>row.dataset.guideSection==='hex-route-'+destination.routeId);if(details){details.open=true;details.scrollIntoView({block:'nearest'});details.querySelector('summary')?.focus({preventScroll:true});}}});
 api.onProgress?.(message=>{updateMessage=message;const status=document.getElementById('update-message');if(status)status.textContent=message;});
 api.onPreselection?.(value=>{if(value?.message)toast(value.message,true);});
 api.onAppUpdate?.(snapshot=>{if(appUpdateStart?.waitingSource){if(!['downloading','verifying','ready','installing','pausing','cancelling'].includes(snapshot.phase))return;appUpdateStart=null;}appUpdate={phase:snapshot.phase||'idle',release:snapshot.release||null,received:snapshot.received||0,total:snapshot.total??null,error:snapshot.error||'',via:snapshot.via||null,kind:snapshot.kind||snapshot.record?.kind||'full',fallbackNotice:snapshot.fallbackNotice||false,...(snapshot.record?{record:snapshot.record}:{}),...(snapshot.dismissed?{dismissed:true}:{})};if(route==='settings'&&!patchAppUpdateProgress(document,appUpdate))render();});
 saved.preferences={style:'fun',autoCheck:true,autoLive:true,appUpdateCheck:true,pool:[],poolMode:'off',...saved.preferences};saved.preferences.play={difficulty:'any',tempo:'any',unusual:true,meleeBottom:true,...saved.preferences.play};saved.preferences.rolePools=Object.fromEntries(ROLES.map(r=>[r.id,{heroes:[],mode:'off',...saved.preferences.rolePools?.[r.id]}]));saved.preferences.buildSource=normalizeBuildSource(saved.preferences.buildSource);dataState.selectSource();saved.favorites=saved.favorites||[];saved.excluded=saved.excluded||[];
 if(saved.draft?.slots){try{validateSlots(saved.draft.slots,data.champions);slots=saved.draft.slots;}catch{}}
 activeCreativePlan=saved.draft?.creativePlan?validateCreativePlan(saved.draft.creativePlan,slots,{allowUnknown:true}):null;
 scope=DRAFT_SCOPES[saved.draft?.scope]?saved.draft.scope:'party';soloRole=saved.draft?.soloRole||'';
 style=saved.draft?.style||saved.preferences.style||'fun';if(!STYLES[style])style='fun';
 if(saved.preferences.autoSync===false)client.message='自动同步已关闭，可手动连接客户端';
 api.onState?.(value=>{if(value?.state&&value.revision>Math.max(stateRevision,externalState?.revision||0)){externalState=value;drainExternalState();}});
 dataReady=true;api.onPreparation?.(event=>{acceptSharedPreparation(event).catch(error=>toast('另一窗口的配置结果尚未同步：'+error.message,true));});
  await restorePreparationSnapshot(boot.preparationSnapshot);render();api.onChampionUsage?.(acceptChampionUsage);api.championUsage?.().then(acceptChampionUsage).catch(()=>{});api.onClient?.(value=>{
   acceptOngoingClient(value);
  if(value?.connecting&&syncing){client={...client,...value};render();return;}
  if(value?.connected===false&&!value.connecting||value?.receivedAt&&(value.receivedAt!==client.receivedAt||value.gameDisplay!==client.gameDisplay||value.gameDisplayPending!==client.gameDisplayPending))sharedClient=value;
  if(!syncing&&(saved.preferences.autoSync!==false||sharedClient))sync(false);
 });const ready=await api.ready?.();await restorePreparationSnapshot(ready?.preparationSnapshot);if(ready?.state&&ready.revision>Math.max(stateRevision,externalState?.revision||0)){externalState=ready;drainExternalState();}queueCompanionRecommendation();if(saved.preferences.autoSync!==false)sync(false,{fresh:true});else if(client.receivedAt){sharedClient=client;sync(false);}
 
 // Statistics are checked once by the main process; renderer windows must
 // never independently replace base game data during an active draft.
 if(boot.desktop&&saved.preferences.appUpdateCheck!==false&&Date.now()-Date.parse(saved.preferences.lastAppUpdateCheck||0)>86400000)setTimeout(()=>{
  if(saved.preferences.appUpdateCheck===false||Date.now()-Date.parse(saved.preferences.lastAppUpdateCheck||0)<=86400000)return;
  if(['checking','downloading','verifying','installing','pausing','cancelling'].includes(appUpdate.phase))return;
  return checkAppUpdate(true);
 },2600);
}catch(err){app.innerHTML=`<div class="boot"><img class="brand-mark" src="../assets/icon.svg" alt="" /><h2>暂时无法打开助手</h2><p>${e(err.message)}</p><p>请保留整个程序文件夹后重新打开。</p></div>`;}


async function editEnemyRole(value){
 if(enemyRolePending||!api.enemyRole)return;enemyRolePending=true;
 for(const select of document.querySelectorAll('[data-enemy-role-change]'))select.disabled=true;
 try{await saveChain;const before=structuredClone(saved),response=await api.enemyRole(value);acceptSavedState(response.state,response.revision,before);}
 catch(error){toast(error.message,true);}finally{enemyRolePending=false;render();if(buildView)renderBuild();}
}
document.addEventListener('change',event=>{
 const el=event.target;if(el.matches('[data-enemy-role-change]'))editEnemyRole({gameId:el.dataset.game,cellId:Number(el.dataset.cell),champion:el.dataset.champion,role:el.value,context:el.dataset.context});
});
document.addEventListener('click',event=>{
 const el=event.target.closest('[data-action="enemy-roles-auto"]');if(el)editEnemyRole({gameId:el.dataset.game,role:'reset',context:el.dataset.context});
});
document.addEventListener('input',event=>{if(event.target.id!=='familiarity-mass')return;const label=event.target.closest('label'),mass=Number(event.target.value);label.querySelector('output').value=mass+'%';const caption=label.querySelector('small');caption.textContent=caption.textContent.replace(/\d+%/,(100-mass)+'%');});
document.addEventListener("toggle",event=>{if(event.target.matches?.(".draft-preferences"))draftAdvanced=event.target.open;if(event.target.matches?.('[data-pair-refresh]'))pairRefreshOpen=event.target.open;},true);
