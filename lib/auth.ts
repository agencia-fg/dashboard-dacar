import { randomBytes, scryptSync, timingSafeEqual } from 'crypto'
import { kvCommand, kvPipeline, kvKey } from '@/lib/kv'

// Só usado em rotas normais (Node runtime) — nunca importar isto no middleware
// (Edge runtime não tem o módulo `crypto` do Node).

export interface DashUser {
  email: string
  name: string
  passwordHash: string
  role: Role
  createdAt: string
}

// viewer = somente leitura: vê e exporta os painéis, mas não edita mensagens
export type Role = 'admin' | 'user' | 'viewer'
export const ROLES: Role[] = ['admin', 'user', 'viewer']

export type PublicUser = Omit<DashUser, 'passwordHash'>

export const SESSION_TTL_SECONDS = 60 * 60 * 12 // 12 horas, igual ao cookie
export const MIN_PASSWORD_LENGTH = 8
const MAX_LOGIN_ATTEMPTS = 5
const MAX_LOGIN_ATTEMPTS_PER_IP = 20
const LOGIN_LOCK_SECONDS = 15 * 60 // 15 minutos

// ── Senhas ──────────────────────────────────────────────────────────

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  const derived = scryptSync(password, salt, 64)
  const expected = Buffer.from(hash, 'hex')
  if (derived.length !== expected.length) return false
  return timingSafeEqual(derived, expected)
}

// ── Usuários (KV) ──────────────────────────────────────────────────

export async function getUsers(): Promise<DashUser[]> {
  const raw = await kvCommand(['GET', kvKey('users')])
  if (typeof raw !== 'string' || !raw) return []
  try {
    return JSON.parse(raw)
  } catch {
    return []
  }
}

export async function saveUsers(users: DashUser[]): Promise<void> {
  await kvCommand(['SET', kvKey('users'), JSON.stringify(users)])
}

export function toPublicUser(u: DashUser): PublicUser {
  const { passwordHash: _passwordHash, ...rest } = u
  return rest
}

// Primeiro admin: só vale enquanto a lista de usuários no KV está vazia.
// Depois do 1º login as variáveis BOOTSTRAP_ADMIN_* podem (e devem) ser
// removidas da Vercel — a partir daí só existe o usuário salvo no KV.
function matchesBootstrapAdmin(email: string, password: string): boolean {
  const envEmail = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim()
  const envPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD?.trim()
  if (!envEmail || !envPassword || envPassword.length < MIN_PASSWORD_LENGTH) return false
  const a = Buffer.from(password)
  const b = Buffer.from(envPassword)
  return envEmail.toLowerCase() === email.toLowerCase() && a.length === b.length && timingSafeEqual(a, b)
}

// Hash fixo usado quando o e-mail não existe, pra resposta levar o mesmo
// tempo e não revelar quais e-mails têm conta.
const DUMMY_HASH = hashPassword(randomBytes(16).toString('hex'))

export async function authenticate(email: string, password: string): Promise<DashUser | null> {
  const users = await getUsers()
  const existing = users.find(u => u.email.toLowerCase() === email.toLowerCase())
  if (existing) return verifyPassword(password, existing.passwordHash) ? existing : null

  verifyPassword(password, DUMMY_HASH)
  if (users.length > 0 || !matchesBootstrapAdmin(email.trim(), password)) return null

  const admin: DashUser = {
    email: email.toLowerCase(),
    name: email.split('@')[0],
    passwordHash: hashPassword(password),
    role: 'admin',
    createdAt: new Date().toISOString(),
  }
  await saveUsers([admin])
  return admin
}

// ── Sessões (KV, token aleatório — nunca a senha) ────────────────────

export async function createSession(email: string): Promise<string> {
  const token = randomBytes(32).toString('hex')
  await kvPipeline([
    ['SET', kvKey(`sess:${token}`), JSON.stringify({ email }), 'EX', SESSION_TTL_SECONDS],
    ['SADD', kvKey(`user-tokens:${email.toLowerCase()}`), token],
    ['EXPIRE', kvKey(`user-tokens:${email.toLowerCase()}`), SESSION_TTL_SECONDS],
  ])
  return token
}

export async function getSessionEmail(token: string): Promise<string | null> {
  if (!token) return null
  const raw = await kvCommand(['GET', kvKey(`sess:${token}`)])
  if (typeof raw !== 'string' || !raw) return null
  try {
    return JSON.parse(raw).email ?? null
  } catch {
    return null
  }
}

export async function destroySession(token: string): Promise<void> {
  const email = await getSessionEmail(token)
  await kvCommand(['DEL', kvKey(`sess:${token}`)])
  if (email) await kvCommand(['SREM', kvKey(`user-tokens:${email.toLowerCase()}`), token])
}

// Derruba as sessões ativas de um e-mail (ao remover usuário ou trocar senha),
// opcionalmente mantendo a sessão de quem fez a troca.
export async function destroyAllSessions(email: string, keepToken?: string): Promise<void> {
  const setKey = kvKey(`user-tokens:${email.toLowerCase()}`)
  const tokens = ((await kvCommand(['SMEMBERS', setKey])) as string[] | null ?? []).filter(t => t !== keepToken)
  if (tokens.length > 0) {
    await kvPipeline([
      ...tokens.map(t => ['DEL', kvKey(`sess:${t}`)]),
      ['SREM', setKey, ...tokens],
    ])
  }
}

// Resolve o usuário logado a partir do cookie de sessão da requisição.
export async function getCurrentUser(req: { cookies: { get(name: string): { value: string } | undefined } }): Promise<DashUser | null> {
  const token = req.cookies.get('dash_auth')?.value
  if (!token) return null
  const email = await getSessionEmail(token)
  if (!email) return null
  const users = await getUsers()
  return users.find(u => u.email.toLowerCase() === email.toLowerCase()) ?? null
}

// ── Limite de tentativas de login ────────────────────────────────────

// Conta erros por e-mail (protege a conta) e por IP (protege contra quem
// testa muitos e-mails diferentes a partir da mesma origem).
export async function isLoginLocked(email: string, ip: string): Promise<boolean> {
  const [byEmail, byIp] = await kvPipeline([
    ['GET', kvKey(`loginfail:${email.toLowerCase()}`)],
    ['GET', kvKey(`loginfail-ip:${ip}`)],
  ])
  const n = (v: unknown) => (typeof v === 'string' ? parseInt(v, 10) : 0)
  return n(byEmail) >= MAX_LOGIN_ATTEMPTS || n(byIp) >= MAX_LOGIN_ATTEMPTS_PER_IP
}

export async function recordFailedLogin(email: string, ip: string): Promise<void> {
  for (const key of [kvKey(`loginfail:${email.toLowerCase()}`), kvKey(`loginfail-ip:${ip}`)]) {
    const count = (await kvCommand(['INCR', key])) as number
    if (count === 1) await kvCommand(['EXPIRE', key, LOGIN_LOCK_SECONDS])
  }
}

export async function clearFailedLogins(email: string): Promise<void> {
  await kvCommand(['DEL', kvKey(`loginfail:${email.toLowerCase()}`)])
}
