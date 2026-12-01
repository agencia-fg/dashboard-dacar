import { NextRequest, NextResponse } from 'next/server'
import {
  authenticate, verifyPassword, hashPassword, createSession, destroySession, destroyAllSessions,
  getSessionEmail, getUsers, saveUsers, toPublicUser, isLoginLocked, recordFailedLogin,
  clearFailedLogins, SESSION_TTL_SECONDS, MIN_PASSWORD_LENGTH,
} from '@/lib/auth'

export const dynamic = 'force-dynamic'

const COOKIE = 'dash_auth'

function clientIp(req: NextRequest): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown'
}

// POST /api/auth → login com e-mail e senha
export async function POST(req: NextRequest) {
  const { email, password } = await req.json()
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return NextResponse.json({ error: 'E-mail e senha são obrigatórios' }, { status: 400 })
  }

  const ip = clientIp(req)
  if (await isLoginLocked(email, ip)) {
    return NextResponse.json(
      { error: 'Muitas tentativas incorretas. Tente novamente em alguns minutos.' },
      { status: 429 }
    )
  }

  const user = await authenticate(email, password)
  if (!user) {
    await recordFailedLogin(email, ip)
    return NextResponse.json({ error: 'E-mail ou senha incorretos' }, { status: 401 })
  }

  await clearFailedLogins(user.email)
  const session = await createSession(user.email)
  const res = NextResponse.json({ ok: true, name: user.name, role: user.role })
  res.cookies.set(COOKIE, session, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: SESSION_TTL_SECONDS,
    path: '/',
  })
  return res
}

export async function DELETE(req: NextRequest) {
  const token = req.cookies.get(COOKIE)?.value
  if (token) await destroySession(token)
  const res = NextResponse.json({ ok: true })
  res.cookies.delete(COOKIE)
  return res
}

// GET /api/auth → quem está logado agora (usado pelo front pra saber o papel)
export async function GET(req: NextRequest) {
  const token = req.cookies.get(COOKIE)?.value
  const email = token ? await getSessionEmail(token) : null
  if (!email) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const users = await getUsers()
  const user = users.find(u => u.email.toLowerCase() === email.toLowerCase())
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  return NextResponse.json({ user: toPublicUser(user) })
}

// PATCH /api/auth → o próprio usuário troca a senha (exige a senha atual)
export async function PATCH(req: NextRequest) {
  const token = req.cookies.get(COOKIE)?.value
  const email = token ? await getSessionEmail(token) : null
  if (!token || !email) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const { currentPassword, newPassword } = await req.json()
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
    return NextResponse.json({ error: 'Informe a senha atual e a nova' }, { status: 400 })
  }
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return NextResponse.json({ error: `A nova senha precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres` }, { status: 400 })
  }

  const ip = clientIp(req)
  if (await isLoginLocked(email, ip)) {
    return NextResponse.json({ error: 'Muitas tentativas incorretas. Tente novamente em alguns minutos.' }, { status: 429 })
  }

  const users = await getUsers()
  const user = users.find(u => u.email.toLowerCase() === email.toLowerCase())
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (!verifyPassword(currentPassword, user.passwordHash)) {
    await recordFailedLogin(email, ip)
    return NextResponse.json({ error: 'Senha atual incorreta' }, { status: 400 })
  }

  user.passwordHash = hashPassword(newPassword)
  await saveUsers(users)
  await destroyAllSessions(user.email, token) // desloga os outros dispositivos
  return NextResponse.json({ ok: true })
}
