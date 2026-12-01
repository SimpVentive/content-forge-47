// Stops waiting after `ms` and rejects with `message`, so a request that never answers cannot leave a button stuck.
export class TimeoutError extends Error {}

export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** How long sign-in may take before the user is told to check the connection. */
export const SIGN_IN_TIMEOUT_MS = 25000;
/** How long the profile may take. A slow profile does not block sign-in; it can load later. */
export const PROFILE_TIMEOUT_MS = 10000;
export const SIGN_IN_TIMEOUT_MESSAGE = "Sign-in is taking too long. Check your internet connection and try again.";
