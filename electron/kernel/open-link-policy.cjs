'use strict';

const ALLOWED_EXTERNAL_HOSTS = Object.freeze([
 'developer.riotgames.com',
 'www.leagueoflegends.com',
 'lol.qq.com',
 '101.qq.com',
 'www.communitydragon.org',
 'raw.communitydragon.org',
 'ddragon.leagueoflegends.com',
 'game.gtimg.cn',
 'op.gg',
 'www.reddit.com',
 'reddit.com',
 'www.mobafire.com',
 'mobafire.com',
 'botdiff.lol',
 'github.com',
 'gitee.com',
]);

// Exact credited statistics source and its pinned license, never arbitrary GitHub paths.
const AUGMENT_STATISTICS_URLS = Object.freeze([
 'https://github.com/czgreat/aramhex-data',
 'https://github.com/czgreat/aramhex-data/blob/f4d80d48110951b7319ab74ffaa2c351bc7c8652/LICENSE',
 'https://github.com/czgreat/aramhex-data/blob/0e2bc89e7e188da55a56819be39a53e3811023cd/LICENSE',
]);

const COMMUNITY_SOURCE_HOSTS = Object.freeze([
 'www.youtube.com',
 'www.bilibili.com',
 'deeparam.com',
 'expcarry.com',
 'www.douyin.com',
]);

const MAYHEM_SUPPORT_URL =
 'https://support.riotgames.com/en-us/league-of-legends/events/league-of-legends-aram-mayhem-game-mode';

const catalogSourceCache = new WeakMap();

function getCatalogSourceSet(catalog) {
 if (!catalog || typeof catalog !== 'object') return null;
 const duos = Array.isArray(catalog.duos) ? catalog.duos : null;
 const trios = Array.isArray(catalog.trios) ? catalog.trios : null;
 const cached = catalogSourceCache.get(catalog);
 if (
  cached &&
  cached.duos === duos &&
  cached.duosLen === (duos?.length || 0) &&
  cached.trios === trios &&
  cached.triosLen === (trios?.length || 0)
 ) {
  return cached.urls;
 }
 const urls = new Set();
 if (duos) {
  for (let i = 0; i < duos.length; i++) {
   const sources = duos[i]?.sources;
   if (Array.isArray(sources)) {
    for (let j = 0; j < sources.length; j++) if (sources[j]?.url) urls.add(sources[j].url);
   }
  }
 }
 if (trios) {
  for (let i = 0; i < trios.length; i++) {
   const sources = trios[i]?.sources;
   if (Array.isArray(sources)) {
    for (let j = 0; j < sources.length; j++) if (sources[j]?.url) urls.add(sources[j].url);
   }
  }
 }
 catalogSourceCache.set(catalog, {
  duos,
  duosLen: duos?.length || 0,
  trios,
  triosLen: trios?.length || 0,
  urls,
 });
 return urls;
}

function resolveAllowedExternalLink(url, {
 data,
 safeSourceURL,
 hexCommunitySourceURLs,
 isAllowedCommunityUrl,
 hexChampionSource,
 hexHeroPool,
 validHexAugmentStats,
 isReleaseNotesUrl,
}) {
 if (typeof url !== 'string' || typeof safeSourceURL !== 'function' || !safeSourceURL(url)) {
  throw new Error('不支持的链接');
 }
 let parsed;
 try {
  parsed = new URL(url);
 } catch {
  throw new Error('不支持的链接');
 }
 const catalogSources = getCatalogSourceSet(data?.catalog);
 const inCatalogSources = Boolean(catalogSources?.has(url));

 const communitySource =
  COMMUNITY_SOURCE_HOSTS.includes(parsed.hostname) &&
  typeof hexCommunitySourceURLs === 'function' &&
  hexCommunitySourceURLs(data).includes(url);

 const radarSource =
  (data?.communityRadar?.plays || []).some(p => p.url === url) &&
  typeof isAllowedCommunityUrl === 'function' &&
  isAllowedCommunityUrl(url);

 const mayhemRootSource =
  parsed.origin === 'https://mayhemmeta.com' &&
  parsed.pathname === '/' &&
  !parsed.search &&
  !parsed.hash &&
  Array.isArray(data?.champions);

 const poolHero =
  parsed.origin === 'https://mayhemmeta.com' && !mayhemRootSource && Array.isArray(data?.champions)
   ? data.champions.find(c => `/champions/${c.id.toLowerCase()}` === parsed.pathname.replaceAll('-', ''))
   : null;

 const poolSource = Boolean(
  mayhemRootSource ||
  (poolHero && (
   (typeof validHexAugmentStats === 'function' &&
    validHexAugmentStats(data.hexBuilds?.[poolHero.id]?.augmentStats, poolHero.id, data.patch)?.sourceUrl === url) ||
   (typeof hexHeroPool === 'function' &&
    hexHeroPool({data, hero: poolHero.id}).evidence?.sourceUrl === url)
  ))
 );

 if (
  !ALLOWED_EXTERNAL_HOSTS.includes(parsed.hostname) &&
  !inCatalogSources &&
  !communitySource &&
  !poolSource &&
  !radarSource &&
  url !== hexChampionSource &&
  url !== MAYHEM_SUPPORT_URL
 ) {
  throw new Error('不支持的链接');
 }

 if (
  ['github.com', 'gitee.com'].includes(parsed.hostname) &&
  !isReleaseNotesUrl(url) &&
  !inCatalogSources &&
  !AUGMENT_STATISTICS_URLS.includes(url)
 ) {
  throw new Error('不支持的链接');
 }

 return parsed.href;
}

function createOpenLinkHandler({
 getData,
 shell,
 safeSourceURL,
 hexCommunitySourceURLs,
 isAllowedCommunityUrl,
 hexChampionSource,
 hexHeroPool,
 validHexAugmentStats,
 isReleaseNotesUrl,
}) {
 return async function openLink(url) {
  const href = resolveAllowedExternalLink(url, {
   data: getData(),
   safeSourceURL,
   hexCommunitySourceURLs,
   isAllowedCommunityUrl,
   hexChampionSource,
   hexHeroPool,
   validHexAugmentStats,
   isReleaseNotesUrl,
  });
  await shell.openExternal(href);
  return true;
 };
}

module.exports = {
 ALLOWED_EXTERNAL_HOSTS,
 AUGMENT_STATISTICS_URLS,
 COMMUNITY_SOURCE_HOSTS,
 MAYHEM_SUPPORT_URL,
 resolveAllowedExternalLink,
 createOpenLinkHandler,
};
