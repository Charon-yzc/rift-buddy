// Preserve the fast explicit hero click when a source filter has no cache.
// The first operation only hovers; then try fetching the selected provider.
// If the provider is unavailable, fall back to applying the valid local role
// configuration so the chosen hero never ends up without runes/spells/items.
export async function prepareHeroWithSource({build,canRefresh,preselected=null,apply,refresh,snapshot,operationSnapshot=snapshot,isSelectedHero=()=>true,rebuild}){
 const needsSource=canRefresh&&build.mode==='rift'&&!build.reference&&build.loadoutId==='default'&&!build.sharedEquipment;
 if(!needsSource)return apply(false);
 const operation=operationSnapshot(),hovered=preselected||await apply(true);if(hovered?.steps?.hover?.status!=='done')return hovered;
 // Hover may succeed in the old draft while its follow-up sync observes a
 // new one. Do not adopt that new identity and continue an old explicit click.
 if(operation!==operationSnapshot()||!isSelectedHero())throw Error('选人或配置已变化，请按当前英雄重新选择配置');
 const context=snapshot(),reference=await refresh();
 if(context!==snapshot()||!isSelectedHero())throw Error('英雄已选好，但选人或配置已变化；请查看当前方案再应用');
 const next=reference?rebuild():build;
 if(!next?.reference&&!next?.runePage&&!build.runePage)throw Error('英雄已选好，所选来源暂未取得；请刷新配置后再应用');
 return apply(false);
}
