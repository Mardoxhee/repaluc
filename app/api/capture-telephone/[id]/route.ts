import { accessCapture, relayResponse } from '../relay';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

async function handle(request: Request, context: Context) {
  const { id } = await context.params;
  return relayResponse(() => accessCapture(request, id));
}

export { handle as GET, handle as PUT, handle as PATCH, handle as DELETE };
