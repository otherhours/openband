import source from '../../supabase/functions/daymark/filters.js?raw';

export function GET() {
  return new Response(source, {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
  });
}
