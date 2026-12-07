const OPTIONAL_FEED_SPECS = Object.freeze([
  {key: 'hexRankings', factory: 'createHexRankingsCache', publishKeys: ['hexRankings', 'hexRankingsSource']},
  {key: 'hexItems', factory: 'createHexItemsFeedSync', publishKeys: ['hexItemStats']},
  {key: 'communityRadar', factory: 'createCommunityRadarFeedSync', publishKeys: ['communityRadar']},
  {key: 'pairs', factory: 'createPairsFeedSync', publishKeys: ['pairStatistics']},
  {key: 'abilities', factory: 'createAbilitiesFeedSync', publishKeys: ['abilityReference']},
  {key: 'extraBuilds', factory: 'createExtraBuildsFeedSync', publishKeys: ['buildSources', 'builds']},
]);

function createOptionalFeedCoordinator({
  dataRoot,
  getData,
  canActivate,
  publishData,
  onCommit = () => {},
  factories,
  generation,
  legacyFeed,
  communityFeed,
}) {
  const feeds = {};
  for (const spec of OPTIONAL_FEED_SPECS) {
    const create = factories[spec.factory];
    feeds[spec.key] = create({
      root: dataRoot,
      getData,
      canActivate,
      onUpdate: () => { onCommit(); publishData(spec.publishKeys); },
    });
  }
  const optionalList = OPTIONAL_FEED_SPECS.map(spec => feeds[spec.key]);

  const checkStructuredStatistics = async options => {
    const info = await generation.check(options);
    return !generation.hasAccepted() && info.phase === 'offline' && legacyFeed
      ? legacyFeed.check(options)
      : info;
  };

  const dataFeed = {
    summary: () => (!generation.hasAccepted() && ['idle', 'offline'].includes(generation.summary().phase)
      ? legacyFeed?.summary() || generation.summary()
      : generation.summary()),
    check: async options => {
      const [info] = await Promise.all([
        checkStructuredStatistics(options),
        communityFeed.check(options),
        ...optionalList.map(feed => feed.check(options).catch(() => null)),
      ]);
      return info;
    },
    activate: async () => {
      await generation.activate();
      if (!generation.hasAccepted() && generation.summary().phase !== 'pending') legacyFeed?.activate();
      communityFeed.activate();
      await Promise.all(optionalList.map(feed => Promise.resolve(feed.flushPending?.()).catch(() => null)));
    },
  };

  const forceCheckOptional = () => {
    for (const feed of optionalList) feed.check({force: true}).catch(() => null);
  };

  return {feeds, dataFeed, forceCheckOptional, canActivateOptionalFeed: canActivate};
}

module.exports = {OPTIONAL_FEED_SPECS, createOptionalFeedCoordinator};
