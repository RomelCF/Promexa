import { NextResponse } from 'next/server';

export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  const targetId = params.id;
  const backendUrl = process.env.API_URL || 'http://localhost:3001/api/v1';

  try {
    const authHeader = request.headers.get('authorization');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (authHeader) {
      headers['Authorization'] = authHeader;
    }
    const requestBody = await request.text();
    if (requestBody) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${backendUrl}/users/${targetId}/friend-request`, {
      method: 'POST',
      headers,
      ...(requestBody ? { body: requestBody } : {}),
    });

    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (error) {
    return NextResponse.json(
      { error: 'Error al comunicarse con el backend' },
      { status: 503 }
    );
  }
}
