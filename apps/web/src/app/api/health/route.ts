export const dynamic = "force-dynamic";

/** Liveness only: never touches the database. */
export function GET() {
  return Response.json({ ok: true });
}
