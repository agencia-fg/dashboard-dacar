import { NextRequest, NextResponse } from 'next/server'
import {
  getCurrentUser, getUsers, saveUsers, hashPassword, toPublicUser,
  destroyAllSessions, DashUser, Role, ROLES, MIN_PASSWORD_LENGTH,
} from '@/lib/auth'

export const dynamic = 'force-dynamic'

async function requireAdmin(req: NextRequest): Promise<DashUser | NextResponse> {
  const current = await getCurrentUser(req)
  if (!current) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (current.role !== 'admin') return NextResponse.json({ error: 'Apenas administradores podem gerenciar usuários' }, { status: 403 })
  return current
}

export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req)
  if (admin instanceof NextResponse) return admin

  const users = await getUsers()
  return NextResponse.json({ users: users.map(toPublicUser) })
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req)
  if (admin instanceof NextResponse) return admin

  const { email, name, password, role } = await req.json()
  if (!email || !name || !password) {
    return NextResponse.json({ error: 'E-mail, nome e senha são obrigatórios' }, { status: 400 })
  }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return NextResponse.json({ error: `A senha precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres` }, { status: 400 })
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'E-mail inválido' }, { status: 400 })
  }
  const finalRole: Role = ROLES.includes(role) ? role : 'viewer'

  const users = await getUsers()
  if (users.some(u => u.email.toLowerCase() === email.toLowerCase())) {
    return NextResponse.json({ error: 'Já existe um usuário com esse e-mail' }, { status: 409 })
  }

  const newUser: DashUser = {
    email: email.toLowerCase(),
    name,
    passwordHash: hashPassword(password),
    role: finalRole,
    createdAt: new Date().toISOString(),
  }
  users.push(newUser)
  await saveUsers(users)

  return NextResponse.json({ user: toPublicUser(newUser) })
}

export async function DELETE(req: NextRequest) {
  const admin = await requireAdmin(req)
  if (admin instanceof NextResponse) return admin

  const { email } = await req.json()
  if (!email) return NextResponse.json({ error: 'E-mail é obrigatório' }, { status: 400 })

  const users = await getUsers()
  const target = users.find(u => u.email.toLowerCase() === email.toLowerCase())
  if (!target) return NextResponse.json({ error: 'Usuário não encontrado' }, { status: 404 })

  const remainingAdmins = users.filter(u => u.role === 'admin' && u.email.toLowerCase() !== email.toLowerCase())
  if (target.role === 'admin' && remainingAdmins.length === 0) {
    return NextResponse.json({ error: 'Não é possível remover o único administrador' }, { status: 400 })
  }

  const nextUsers = users.filter(u => u.email.toLowerCase() !== email.toLowerCase())
  await saveUsers(nextUsers)
  await destroyAllSessions(target.email)

  return NextResponse.json({ ok: true })
}

// Troca papel (admin/user/viewer) e/ou redefine a senha de um usuário
export async function PATCH(req: NextRequest) {
  const admin = await requireAdmin(req)
  if (admin instanceof NextResponse) return admin

  const { email, role, password } = await req.json()
  if (!email) return NextResponse.json({ error: 'E-mail é obrigatório' }, { status: 400 })

  const users = await getUsers()
  const target = users.find(u => u.email.toLowerCase() === email.toLowerCase())
  if (!target) return NextResponse.json({ error: 'Usuário não encontrado' }, { status: 404 })

  if (role && !ROLES.includes(role)) {
    return NextResponse.json({ error: 'Papel inválido' }, { status: 400 })
  }
  if (role && role !== target.role) {
    const remainingAdmins = users.filter(u => u.role === 'admin' && u.email.toLowerCase() !== email.toLowerCase())
    if (target.role === 'admin' && role !== 'admin' && remainingAdmins.length === 0) {
      return NextResponse.json({ error: 'Não é possível remover o papel do único administrador' }, { status: 400 })
    }
    target.role = role
  }

  if (password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
      return NextResponse.json({ error: `A senha precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres` }, { status: 400 })
    }
    target.passwordHash = hashPassword(password)
    await destroyAllSessions(target.email) // força novo login em todos os dispositivos
  }

  await saveUsers(users)
  return NextResponse.json({ user: toPublicUser(target) })
}
