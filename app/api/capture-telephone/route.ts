import { createCapture, relayResponse } from './relay';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return relayResponse(() => createCapture(request));
}
