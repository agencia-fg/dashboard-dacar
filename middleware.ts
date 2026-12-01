import { NextRequest, NextResponse } from 'next/server'
import { kvCommand, kvKey } from '@/lib/kv'

const COOKIE = 'dash_auth'

// Valida a sessão pelo token aleatório salvo no KV — o cookie nunca carrega
// a senha, então vazar o cookie não expõe credencial nenhuma e dá pra derrubar
// sessões na hora removendo a chave no KV.
async function isValidSession(token: string): Promise<boolean> {
  try {
    const raw = await kvCommand(['GET', kvKey(`sess:${token}`)])
    return typeof raw === 'string' && raw.length > 0
  } catch {
    return false
  }
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  // Recursos estáticos, página de login e o endpoint de login ficam públicos
  if (pathname.startsWith('/_next') || pathname === '/login' || pathname === '/api/auth') {
    return NextResponse.next()
  }

  const token = req.cookies.get(COOKIE)?.value
  if (token && (await isValidSession(token))) return NextResponse.next()

  // Rotas de API negam com 401 (não redirecionam para HTML de login)
  if (pathname.startsWith('/api')) {
    return new NextResponse(JSON.stringify({ error: 'unauthorized' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    })
  }

  const loginUrl = req.nextUrl.clone()
  loginUrl.pathname = '/login'
  return NextResponse.redirect(loginUrl)
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
