// 历史曲库模块保留在工作区供旧记录/测试审阅，不再发布或加载。
export const RETIRED_METADATA_FILES = [
  'lib/spotify.js', 'lib/spotify-ui.js', 'lib/spotify-benchmark.js', 'spotify-test.html', 'spotify-benchmark-page.js',
  'lib/tavily.js', 'lib/tavily-ui.js', 'lib/itunes-catalog.js', 'lib/itunes-first-track-ui.js', 'lib/itunes-jobs.js',
  'lib/manual-first-track.js', 'lib/rym-first-track.js',
];
const retired = new Set(RETIRED_METADATA_FILES);
export const isRetiredMetadata = name => retired.has(name.replaceAll('\\', '/'));
