export const ROUTE_PATH = '/.well-known/dsh-web-gateway-route'
export const ROUTE_HEADER = 'X-DSH-Web-Gateway-Route'

export async function verifyRoute(origin, marker, signal, request = fetch) {
  const url = new URL(ROUTE_PATH, origin)
  if (url.protocol !== 'https:') return false
  const response = await request(url, { credentials: 'omit', redirect: 'error', cache: 'no-store',
    referrerPolicy: 'no-referrer', signal })
  return response.status === 204 && response.headers.get(ROUTE_HEADER) === marker
}
