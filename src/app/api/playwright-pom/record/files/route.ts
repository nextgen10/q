import { NextRequest, NextResponse } from 'next/server';
import { getPomApiBase } from '@/lib/pomApiBase';

export async function GET(request: NextRequest) {
  try {
    const PLAYWRIGHT_POM_API_BASE = getPomApiBase();
    const headers = new Headers();
    const apiKey = request.headers.get('x-api-key');
    if (apiKey) headers.set('X-API-Key', apiKey);
    const response = await fetch(`${PLAYWRIGHT_POM_API_BASE}/api/record/files`, {
      method: 'GET',
      headers,
      cache: 'no-store',
    });
    const data = await response.json().catch(() => ({ files: [] }));
    return NextResponse.json(data, { status: response.status });
  } catch (error) {
    return NextResponse.json(
      { files: [], error: error instanceof Error ? error.message : 'Failed to reach Playwright backend' },
      { status: 502 },
    );
  }
}
