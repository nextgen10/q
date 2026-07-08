import { NextRequest, NextResponse } from 'next/server';
import { getPomApiBase } from '@/lib/pomApiBase';

export async function POST(request: NextRequest) {
  try {
    const PLAYWRIGHT_POM_API_BASE = getPomApiBase();
    const payload = await request.json().catch(() => ({}));
    const headers = new Headers({ 'Content-Type': 'application/json' });
    const apiKey = request.headers.get('x-api-key');
    if (apiKey) headers.set('X-API-Key', apiKey);
    const response = await fetch(`${PLAYWRIGHT_POM_API_BASE}/api/tests/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      cache: 'no-store',
    });

    const data = await response.json().catch(() => ({ status: 'error', output: 'Invalid backend response' }));
    return NextResponse.json(data, { status: response.status });
  } catch (error) {
    return NextResponse.json(
      { status: 'error', output: error instanceof Error ? error.message : 'Failed to reach Playwright backend' },
      { status: 502 },
    );
  }
}
