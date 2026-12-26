'use server';

import { sdk } from '../client';

// Password-reset email delivery is an unauthenticated action. Keep it separate
// from customer.ts because that module also imports cookie/session helpers that
// are server-only and are not needed for this public recovery flow.
export const sendResetPasswordEmail = async (email: string) => {
  const res = await (sdk.auth.$actorType.$authProvider.resetPassword
    .mutate({
      $actorType: 'customer',
      $authProvider: 'emailpass',
      identifier: email
    } as never) as unknown as Promise<unknown>)
    .then(() => ({
      success: true,
      error: null,
    }))
    .catch(() => ({
      // The public reset request must not expose provider errors, accounts or internal detail.
      success: false,
      error: 'Password reset is temporarily unavailable. Please try again.',
    }));

  return res;
};
