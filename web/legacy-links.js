// Preserve shared reader URLs from before the public site moved to the root.
const query = new URLSearchParams(location.search);
if (['demo', 'page', 'article', 'story', 'date', 'view'].some(key => query.has(key))) {
  location.replace('/app' + location.search + location.hash);
}
