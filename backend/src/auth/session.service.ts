import { AuthSessionRepository } from './auth-session.repository';
import { avatarAssetPath } from '../common/avatar-catalog';
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { Response } from 'express';
import { randomBytes } from 'node:crypto';
import { itemizeGraphqlError } from '../common/graphql-error';
import { AuthRepository, AuthenticationUser } from './auth.repository';
import { AuthSessionPayload, AuthSessionStatus, CurrentUser } from './auth.types';
import { SignupMode } from './auth.inputs';
import { deviceTimeZone } from './device-time-zone';

type RefreshTokenPayload = {
  userId?: unknown;
  type?: unknown;
  sid?: unknown;
};

type GoogleTokenInfo = {
  aud?: string;
};

type GoogleUserInfo = {
  sub?: string;
  email?: string;
  name?: string;
  email_verified?: boolean | string;
};

const ACCESS_COOKIE = 'itemize_auth';
const REFRESH_COOKIE = 'itemize_refresh';
const ACCESS_SECONDS = 15 * 60;
const REFRESH_SECONDS = 30 * 24 * 60 * 60;

@Injectable()
export class SessionService {
  constructor(
    private readonly jwt: JwtService,
    private readonly users: AuthRepository,
    private readonly sessionRecords: AuthSessionRepository,
  ) {}

  async login(
    rawEmail: string,
    password: string,
    response: Response,
  ): Promise<AuthSessionPayload> {
    const email = this.email(rawEmail);
    if (typeof password !== 'string' || password.length === 0) {
      throw itemizeGraphqlError('Password is required', 'BAD_USER_INPUT', {
        field: 'password',
      });
    }
    const user = await this.users.findByEmail(email);
    if (!user) this.invalidCredentials();
    if (user.provider === 'google' || !user.passwordHash) {
      throw itemizeGraphqlError(
        'This email is registered with Google. Please sign in with Google.',
        'BAD_USER_INPUT',
        { reason: 'GOOGLE_ACCOUNT' },
      );
    }
    if (!(await bcrypt.compare(password, user.passwordHash))) {
      this.invalidCredentials();
    }
    if (!user.emailVerified) {
      throw itemizeGraphqlError(
        'Email not verified. Please check your email to verify your account.',
        'UNAUTHENTICATED',
        { reason: 'EMAIL_NOT_VERIFIED' },
      );
    }
    await this.createSession(user, response);
    return { success: true, user: this.sessionUser(user) };
  }

  async googleLogin(
    accessToken: string,
    response: Response,
    signupMode: SignupMode = SignupMode.FREE,
    rawTimezone?: string,
  ): Promise<AuthSessionPayload> {
    const identity = await this.verifyGoogleAccessToken(accessToken);
    const user = await this.users.findOrCreateGoogleUser(identity, signupMode, deviceTimeZone(rawTimezone));
    await this.createSession(user, response);
    return { success: true, user: this.sessionUser(user) };
  }

  async currentUser(userId: number): Promise<CurrentUser> {
    const user = await this.users.findById(userId);
    if (!user) throw itemizeGraphqlError('User not found', 'NOT_FOUND');
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      provider: user.provider || 'email',
      emailVerified: user.emailVerified,
      role: user.role,
      createdAt: user.createdAt,
      themeColor: user.themeColor,
      avatarKey: user.avatarKey ?? null,
    };
  }

  async refresh(
    refreshToken: unknown,
    response: Response,
  ): Promise<AuthSessionStatus> {
    if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
      throw itemizeGraphqlError('No refresh token provided', 'UNAUTHENTICATED');
    }
    const secret = this.secret();
    let payload: RefreshTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<RefreshTokenPayload>(refreshToken, { secret });
    } catch {
      throw itemizeGraphqlError('Invalid or expired refresh token', 'UNAUTHENTICATED');
    }
    const userId = Number(payload.userId);
    if (payload.type !== 'refresh' || !Number.isSafeInteger(userId) || userId <= 0) {
      throw itemizeGraphqlError('Invalid refresh token', 'UNAUTHENTICATED');
    }
    const user = await this.users.findById(userId);
    if (!user) throw itemizeGraphqlError('User not found', 'UNAUTHENTICATED');
    if (!user.emailVerified) {
      throw itemizeGraphqlError('Email not verified', 'UNAUTHENTICATED', {
        reason: 'EMAIL_NOT_VERIFIED',
      });
    }
    const sid = await this.sessionRecords.requireActive(userId, payload.sid);
    const accessToken = await this.signAccessToken(user, sid);
    response.cookie(ACCESS_COOKIE, accessToken, this.cookieOptions(ACCESS_SECONDS));
    this.noStore(response);
    return { success: true };
  }

  async logout(response: Response, refreshToken?: unknown, accessToken?: unknown): Promise<AuthSessionStatus> {
    const revoked = new Set<string>();
    for (const token of [refreshToken, accessToken]) {
      if (typeof token !== 'string') continue;
      let payload: RefreshTokenPayload | undefined;
      try {
        payload = await this.jwt.verifyAsync<RefreshTokenPayload>(token, { secret: this.secret() });
      } catch { /* Invalid or expired cookies are still cleared. */ }
      if (typeof payload?.sid === 'string' && /^[0-9a-f-]{36}$/i.test(payload.sid) && !revoked.has(payload.sid)) {
        await this.sessionRecords.revoke(payload.sid);
        revoked.add(payload.sid);
      }
    }
    response.cookie(ACCESS_COOKIE, '', this.cookieOptions(0));
    response.cookie(REFRESH_COOKIE, '', this.cookieOptions(0));
    this.noStore(response);
    return { success: true };
  }

  csrfToken(existingToken: unknown, response: Response): string {
    const token = typeof existingToken === 'string' && existingToken.length > 0
      ? existingToken
      : randomBytes(32).toString('base64url');
    if (token !== existingToken) {
      response.cookie('csrf-token', token, this.cookieOptions(24 * 60 * 60));
    }
    response.setHeader('X-CSRF-Token', token);
    this.noStore(response);
    return token;
  }

  async createSession(user: AuthenticationUser, response: Response): Promise<void> {
    const sid = await this.sessionRecords.create(user.id, user.passwordHash);
    const [accessToken, refreshToken] = await Promise.all([
      this.signAccessToken(user, sid),
      this.jwt.signAsync(
        { userId: user.id, type: 'refresh', sid },
        { secret: this.secret(), expiresIn: REFRESH_SECONDS },
      ),
    ]);
    response.cookie(ACCESS_COOKIE, accessToken, this.cookieOptions(ACCESS_SECONDS));
    response.cookie(REFRESH_COOKIE, refreshToken, this.cookieOptions(REFRESH_SECONDS));
    this.noStore(response);
  }

  private signAccessToken(user: AuthenticationUser, sid: string): Promise<string> {
    return this.jwt.signAsync(
      { id: user.id, email: user.email, name: user.name, sid },
      { secret: this.secret(), expiresIn: ACCESS_SECONDS },
    );
  }

  private cookieOptions(maxAgeSeconds: number) {
    const domain = process.env.COOKIE_DOMAIN?.trim();
    return {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: (process.env.NODE_ENV === 'production' ? 'none' : 'lax') as 'none' | 'lax',
      maxAge: maxAgeSeconds * 1000,
      path: '/',
      ...(domain ? { domain } : {}),
    };
  }

  private async verifyGoogleAccessToken(accessToken: string) {
    if (
      typeof accessToken !== 'string' ||
      accessToken.length === 0 ||
      accessToken.length > 4_096
    ) {
      throw itemizeGraphqlError('Google access token is required', 'BAD_USER_INPUT', {
        reason: 'GOOGLE_ACCESS_TOKEN_REQUIRED',
      });
    }
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      throw itemizeGraphqlError('Google sign-in is unavailable', 'SERVICE_UNAVAILABLE');
    }
    try {
      const tokenInfoResponse = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
        { signal: AbortSignal.timeout(5_000) },
      );
      const tokenInfo = (await tokenInfoResponse.json()) as GoogleTokenInfo;
      if (!tokenInfoResponse.ok || tokenInfo.aud !== clientId) throw new Error('Invalid audience');

      const userInfoResponse = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(5_000),
      });
      const profile = (await userInfoResponse.json()) as GoogleUserInfo;
      const email = this.email(profile.email || '');
      const name = (profile.name || email.split('@')[0]).trim();
      const verified = profile.email_verified === true || profile.email_verified === 'true';
      if (!userInfoResponse.ok || !profile.sub || !verified || name.length < 1 || name.length > 100) {
        throw new Error('Invalid Google identity');
      }
      return { googleId: profile.sub, email, name };
    } catch {
      throw itemizeGraphqlError('Invalid Google access token', 'UNAUTHENTICATED', {
        reason: 'INVALID_GOOGLE_TOKEN',
      });
    }
  }

  private email(value: string): string {
    const email = value?.trim().toLowerCase();
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw itemizeGraphqlError('A valid email address is required', 'BAD_USER_INPUT', {
        field: 'email',
      });
    }
    return email;
  }

  private invalidCredentials(): never {
    throw itemizeGraphqlError('Invalid email or password', 'UNAUTHENTICATED', {
      reason: 'INVALID_CREDENTIALS',
    });
  }

  private sessionUser(user: AuthenticationUser) {
    return {
      uid: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      provider: user.provider || 'email',
      photoURL: avatarAssetPath(user.avatarKey),
        avatarKey: user.avatarKey ?? null,
    };
  }

  private secret(): string {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw itemizeGraphqlError('Authentication service is unavailable', 'SERVICE_UNAVAILABLE');
    return secret;
  }

  private noStore(response: Response): void {
    response.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    response.setHeader('Pragma', 'no-cache');
    response.setHeader('Expires', '0');
  }
}
