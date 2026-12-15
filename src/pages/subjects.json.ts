import catalog from '../../supabase/functions/daymark/subjects.json';

export function GET() {
  return Response.json(catalog);
}
