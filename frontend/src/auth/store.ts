// The signed-in state of the app (BR-ACC-01 to BR-ACC-04).
import { create } from 'zustand';

import { configureAuth } from '@/api/client';
// The API's sign-in and sign-out calls are renamed so they can't be mistaken
// for this store's own signIn and signOut actions.
import {
  getMe,
  refreshSession,
  signIn as requestSignIn,
  signOut as requestSignOut,
} from '@/api/generated';
import type { SessionResponse, SignInProvider } from '@/api/generated/model';
import { clearSession, loadSession, saveSession, type StoredSession } from '@/auth/session-storage';
import { signOutOfGoogle } from '@/auth/providers';
import { useLocalData } from '@/db/store';
import { queryClient } from '@/lib/query-client';

/** Why a sign-in failed, as shown to the user. The first three are the API's error codes. */
export type SignInErrorCode =
  'email_not_verified' | 'invalid_id_token' | 'unsupported_provider' | 'network' | 'unknown';

/** A failed sign-in, with the reason to show the user. */
export class SignInError extends Error {
  /**
   * Creates the error for a reason.
   * @param code The reason, which picks the message the sign-in screen shows.
   */
  constructor(readonly code: SignInErrorCode) {
    super(`sign-in failed: ${code}`);
  }
}

const apiErrorCodes: readonly SignInErrorCode[] = [
  'email_not_verified',
  'invalid_id_token',
  'unsupported_provider',
];

interface AuthState {
  /** `restoring` until the stored session has been read at launch. */
  status: 'restoring' | 'signedOut' | 'signedIn';
  session: StoredSession | null;
  /** Reads the stored session at launch, then checks it with the API. */
  restore: () => Promise<void>;
  /**
   * Exchanges a provider's ID token for a session. The authorization code,
   * when there is one, lets the API revoke the sign-in when the account is
   * deleted (BR-ACC-05).
   */
  signIn: (
    provider: SignInProvider,
    idToken: string,
    authorizationCode?: string,
    nonce?: string,
  ) => Promise<void>;
  /** Signs out on the device after the account was deleted, forgetting its data (BR-ACC-05). */
  forgetDeleted: () => Promise<void>;
  /** Ends the session on the server and on the device, deleting the account's data (BR-ACC-04). */
  signOut: () => Promise<void>;
  /** Drops the session on the device after the API rejected it. */
  expire: () => Promise<void>;
  /** Exchanges the refresh token for new tokens. */
  refresh: () => Promise<string | null>;
}

/** Refresh this long before the access token expires, so it never expires in flight. */
const REFRESH_MARGIN_MS = 60_000;

/**
 * Converts the API's tokens to the session stored on the device.
 * @returns The session for the response's tokens and user.
 */
const toStoredSession = (res: SessionResponse): StoredSession => ({
  accessToken: res.access_token,
  accessTokenExpiresAt: res.access_token_expires_at,
  refreshToken: res.refresh_token,
  user: res.user,
});

/** The refresh in flight, shared by every request that needs it. */
let refreshing: Promise<string | null> | null = null;

/**
 * How a session ends: the user signed out (BR-ACC-04), the account was
 * deleted on this device (BR-ACC-05), or the API rejected the session.
 */
type SessionEnd = 'signedOut' | 'deleted' | 'expired';

/**
 * Ends the session on the device: forgets everything the user loaded, so the
 * next user on the device never sees it (BR-ACC-02), and settles the
 * account's database. Signing out or deleting the account deletes it
 * (BR-ACC-04, BR-ACC-05), and signs out of Google, so the next sign-in can
 * pick another account. An expired session deletes it only if every change
 * has synced, and keeps it otherwise, so signing in again uploads them
 * (BR-OFF-04). Signing out also ends the session on the server when it can;
 * offline, the server's copy expires unused (BR-ACC-03).
 */
const endSession = async (end: SessionEnd): Promise<void> => {
  const { session } = useAuth.getState();
  if (end === 'signedOut' && session) {
    // apiFetch refreshes the access token first if it has expired.
    try {
      await requestSignOut();
    } catch {
      // Offline: sign out on the device anyway.
    }
  }
  if (end !== 'expired') {
    await signOutOfGoogle();
  }
  queryClient.clear();
  await clearSession();
  useAuth.setState({ status: 'signedOut', session: null });
  if (!session) {
    return;
  }
  if (end === 'expired') {
    useLocalData.getState().forgetIfSynced(session.user.id);
  } else {
    useLocalData.getState().forget(session.user.id);
  }
};

/**
 * Holds whether the user is signed in, and the session. Use it in React as
 * `useAuth((s) => s.status)`, and outside React as `useAuth.getState()`.
 */
export const useAuth = create<AuthState>()((set, get) => ({
  status: 'restoring',
  session: null,

  /**
   * Signs in with the stored session at once, without waiting for the
   * network, so the app opens offline too (BR-NFR-05). It then checks the
   * session with `GET /me`, which refreshes the tokens if needed: an ended
   * session signs the user out, and a network failure keeps them signed in.
   */
  restore: async () => {
    // If the device's storage fails, start signed out rather than stay on
    // the splash screen.
    const session = await loadSession().catch(() => null);
    if (!session) {
      set({ status: 'signedOut', session: null });
      return;
    }
    set({ status: 'signedIn', session });

    try {
      const res = await getMe();
      const current = get().session;
      if (res.status === 200 && current) {
        const updated = { ...current, user: res.data };
        set({ session: updated });
        await saveSession(updated);
      }
    } catch {
      // Offline: stay signed in with the stored session.
    }
  },

  /**
   * Sends the ID token to `POST /auth/sign-in` and stores the session.
   * @throws SignInError with the API's error code, `network` if the API
   *   can't be reached, or `unknown`.
   */
  signIn: async (provider, idToken, authorizationCode, nonce) => {
    let res;
    try {
      res = await requestSignIn({
        provider,
        id_token: idToken,
        ...(authorizationCode ? { authorization_code: authorizationCode } : {}),
        // The token of Apple's web flow is accepted only with its nonce (BR-ACC-01).
        ...(nonce ? { nonce } : {}),
      });
    } catch {
      throw new SignInError('network');
    }
    if (res.status !== 201) {
      const code = apiErrorCodes.find((c) => c === res.data.code);
      throw new SignInError(code ?? 'unknown');
    }

    const session = toStoredSession(res.data);
    await saveSession(session);
    set({ status: 'signedIn', session });
  },

  /**
   * Signs out on this device and deletes the account's data from it
   * (BR-ACC-04). The device forgets the session even if the API can't be
   * reached; the server's copy then expires unused (BR-ACC-03).
   */
  signOut: () => endSession('signedOut'),

  /**
   * Signs out on the device after `DELETE /me` deleted the account, and
   * deletes its data, unsynced changes included (BR-ACC-05). Its sessions
   * are gone on the server, so nothing is sent.
   */
  forgetDeleted: () => endSession('deleted'),

  /**
   * Signs out on the device only, after the API rejected the session (it
   * expired, was ended elsewhere, or its account was deleted). The account's
   * data goes too unless it has unsynced changes, so a deleted account
   * leaves nothing on its other devices (BR-ACC-05). Safe to call more than
   * once.
   */
  expire: () => endSession('expired'),

  /**
   * Sends the refresh token to `POST /auth/refresh` and stores the new
   * tokens (BR-ACC-03). Concurrent calls share one request, since each
   * refresh replaces the token the next one needs. A rejected refresh token
   * signs the user out; a network failure keeps the session, so the app
   * works on offline.
   * @returns The new access token, the current one when offline, or null
   *   when the session has ended.
   */
  refresh: () => {
    refreshing ??= (async () => {
      const session = get().session;
      if (!session) {
        return null;
      }
      try {
        const res = await refreshSession({ refresh_token: session.refreshToken });
        if (res.status !== 200) {
          await get().expire();
          return null;
        }
        const renewed = toStoredSession(res.data);
        await saveSession(renewed);
        set({ session: renewed });
        return renewed.accessToken;
      } catch {
        return session.accessToken;
      }
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  },
}));

configureAuth({
  /**
   * Returns the access token, refreshing it first if it expires within
   * REFRESH_MARGIN_MS.
   * @returns The token, or null when signed out.
   */
  getAccessToken: async () => {
    const session = useAuth.getState().session;
    if (!session) {
      return null;
    }
    const expiresIn = Date.parse(session.accessTokenExpiresAt) - Date.now();
    return expiresIn > REFRESH_MARGIN_MS ? session.accessToken : useAuth.getState().refresh();
  },
  renewAccessToken: () => useAuth.getState().refresh(),
});
