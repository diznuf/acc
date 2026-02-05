import { SignJWT, jwtVerify } from "jose";
import type { Request, Response, NextFunction } from "express";

const alg = "HS256";
const secret = new TextEncoder().encode(process.env.SESSION_SECRET!);
const cookieName = process.env.SESSION_COOKIE ?? "session";
const maxDays = Number(process.env.SESSION_DAYS ?? "7");

export type SessionUser = { id: string; name: string; role: "primary" | "secondary" };

export async function setSessionCookie(res: Response, payload: SessionUser) {
  const jwt = await new SignJWT(payload as any)
    .setProtectedHeader({ alg })
    .setExpirationTime(`${maxDays}d`)
    .sign(secret);

  res.cookie(cookieName, jwt, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: maxDays * 24 * 60 * 60 * 1000
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(cookieName, { path: "/" });
}

export async function readSession(req: Request): Promise<SessionUser | null> {
  const token = req.cookies?.[cookieName];
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret);
    return payload as SessionUser;
  } catch {
    return null;
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  readSession(req).then((u) => {
    if (!u) return res.status(401).json({ error: "Unauthorized" });
    (req as any).user = u;
    next();
  });
}
