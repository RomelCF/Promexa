export interface LocationPoint {
  latitude: number;
  longitude: number;
}

export async function reverseGeocodeLocation(
  token: string | null,
  point: LocationPoint,
): Promise<string | null> {
  if (!token) throw new Error('Inicia sesión para continuar');
  const base = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1';
  const response = await fetch(`${base}/locations/reverse`, {
    method: 'POST',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(point),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(Array.isArray(data.message) ? data.message.join('. ') : data.message || 'No se pudo identificar la dirección');
  }
  return typeof data.address === 'string' ? data.address : null;
}
