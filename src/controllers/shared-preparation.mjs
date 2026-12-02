// Shared cross-window preparation receipt coordinator extracted from src/app.mjs.
import {restoredRoleClaim} from '../core/pregame-intent.mjs';
import {activeRoleClaim} from '../core/role-claim.mjs';
import {getBuild} from '../core/builds.mjs';
import {runeApplicationKey} from '../preparation-view.mjs';
import {clientPreparationPlan, clientPreparationKey, preparationGameId} from '../client-preparation-view.mjs';
import {
  invalidatePreparationStatuses,
  confirmPreparationResource,
  samePreparationPayload,
  invalidateItemSetStatuses,
  itemSetSuccessStatus,
} from '../preparation-receipts.mjs';

export function createSharedPreparationController(deps) {
  async function restorePreparationSnapshot(snapshot) {
    if (!snapshot || snapshot.revision < deps.getRevision()) return;
    deps.clientPreparationStatuses.clear();
    deps.itemSetStatuses.clear();
    deps.runeAppliedKeys.clear(true);
    deps.setRevision(0);
    deps.setPositionClaim(null);
    for (const event of snapshot.events || []) {
      await acceptSharedPreparation(event, false);
    }
    deps.setRevision(Math.max(deps.getRevision(), snapshot.revision || 0));
    if (!deps.getPositionClaim()) {
      deps.setPositionClaim(restoredRoleClaim(deps.getSaved().draft?.preselection, deps.getClient(), deps.getData().champions));
    }
    if (deps.getPositionClaim()) {
      deps.enterRecommendationComparison();
    }
    deps.render();
  }

  async function acceptSharedPreparation(event, fresh = true) {
    if (!event || (event.revision && event.revision <= deps.getRevision())) return;
    deps.setRevision(Math.max(deps.getRevision(), event.revision || 0));
    if (event.kind === 'invalidate') {
      if (event.reset || event.operation === 'selection') {
        deps.setPositionClaim(event.current !== false ? event.positionClaim || null : null);
      }
      if (deps.getPositionClaim()) {
        deps.resetTaskSelectionForClaim();
      }
      if (event.reset) deps.clientPreparationStatuses.clear();
      else invalidatePreparationStatuses(deps.clientPreparationStatuses, event.affects || []);
      if (event.reset || event.affects?.includes('items')) {
        invalidateItemSetStatuses(deps.itemSetStatuses, {reset: !!event.reset});
      }
      if (event.reset || event.affects?.includes('runes')) {
        deps.runeAppliedKeys.clear(!!event.reset);
      }
      deps.render();
      return;
    }
    if (event.current === false) return;
    const claimOnly = event.kind === 'selection' && (event.value?.preselectOnly === true || event.value?.claimPosition === true);
    if (claimOnly) {
      deps.setPositionClaim(
        event.result?.steps?.hover?.status === 'done'
          ? {...event.ledgerContext, championId: event.value.championId, role: event.value.role, pending: false}
          : null,
      );
    }
    if (fresh) await deps.sync(false, {fresh: true});
    if (event.revision && event.revision < deps.getRevision()) return;
    const client = deps.getClient();
    const data = deps.getData();
    const ledger = event.ledgerContext;
    const context = event.kind === 'selection' ? event.value?.context : event.context;
    const own = client.session?.myTeam?.find(p => p.cellId === client.session.localPlayerCellId);
    const gameId = ledger?.gameId || context?.gameId;
    if (
      !client.connected ||
      client.phase !== 'ChampSelect' ||
      !gameId ||
      preparationGameId(client) !== gameId ||
      (ledger && own?.cellId !== ledger.cellId)
    ) {
      return;
    }
    if (claimOnly) {
      if (activeRoleClaim(deps.getPositionClaim(), client)) {
        deps.resetTaskSelectionForClaim();
      }
      deps.render();
      deps.queueCompanionRecommendation();
      return;
    }
    const page = event.kind === 'selection' ? event.value?.page : event.page;
    const championId = event.kind === 'selection' ? event.value?.championId : context?.championId || context?.championPickIntent;
    const id = data.champions.find(c => c.key === championId)?.id;
    if (event.kind === 'runes' && page && event.result?.complete !== false && !event.result?.message) {
      confirmPreparationResource(deps.clientPreparationStatuses, 'runes', payload => samePreparationPayload({page: payload.page}, {page}));
      if (id) {
        deps.runeAppliedKeys.confirm(
          deps.runeAppliedKeys.begin(
            runeApplicationKey(id, deps.myPreparation()?.selection.role || deps.companionPreparation()?.selection.role, page),
          ),
        );
      }
    }
    if (event.kind === 'items' && event.itemSet && event.result && event.result.complete !== false && !event.result.message) {
      const buildView = deps.getBuildView();
      const candidates = [
        deps.ownTaskPreparation(),
        deps.myPreparation(),
        deps.companionPreparation({currentOnly: true}),
        buildView && {selection: buildView, build: buildView.build},
      ]
        .map(plan => clientPreparationPlan(data, plan))
        .filter(Boolean)
        .map(prepared => ({key: clientPreparationKey(client, prepared), payload: prepared.value}));
      confirmPreparationResource(
        deps.clientPreparationStatuses,
        'items',
        payload => JSON.stringify(payload.itemSet) === JSON.stringify(event.itemSet),
        candidates,
      );
      deps.itemSetStatuses.set(JSON.stringify(event.itemSet), itemSetSuccessStatus(event.result));
    }
    if (event.kind === 'selection') {
      // Reconstruct the exact historical payload, never relabel a newer editor state
      // as the payload that was actually written.
      const selection = event.selection;
      const hero = selection && deps.champ(selection.id);
      const record = hero ? {selection, build: getBuild(hero, selection.role, data, selection)} : null;
      if (
        record &&
        !event.snapshotPreview &&
        event.result?.steps?.hover?.status === 'done' &&
        (own?.championId || own?.championPickIntent) === hero?.key
      ) {
        deps.setLastTaskSelection(selection);
        deps.returnToTeamAfterPreparation(selection);
      }
      for (const plan of [
        record,
        deps.ownTaskPreparation(),
        deps.myPreparation(),
        deps.companionPreparation({currentOnly: true}),
      ]) {
        const prepared = clientPreparationPlan(data, plan);
        if (prepared && samePreparationPayload(prepared.value, event.value)) {
          deps.clientPreparationStatuses.set(clientPreparationKey(client, prepared), event.result);
        }
      }
      if (id && event.result?.steps?.runes?.status === 'done' && page) {
        deps.runeAppliedKeys.confirm(deps.runeAppliedKeys.begin(runeApplicationKey(id, event.value.role, page)));
      }
    }
    deps.render();
    if (deps.getBuildView()) deps.renderBuild();
  }

  return {restorePreparationSnapshot, acceptSharedPreparation};
}
