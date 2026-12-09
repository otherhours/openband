// Preserve the address of existing library links, archived editions and samples.
export function classicReaderRoute(url) {
  return (url.pathname === '/app' || url.pathname === '/app/') &&
    ['signin', 'demo', 'page', 'article', 'story', 'date', 'view'].some(key => url.searchParams.has(key));
}
