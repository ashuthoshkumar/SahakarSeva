// Explicit booking state machine with allowed transitions & actors
export const BOOKING_STATUS = {
  PENDING: 'Pending',
  ACCEPTED: 'Accepted',
  AWAITING_APPROVAL: 'Work Completed - Awaiting Approval',
  APPROVED: 'Approved - Ready for Payment',
  REDO: 'Redo Requested',
  PAID: 'Confirmed & Paid',
  CANCELLED: 'Cancelled'
};

export const TRANSITIONS = {
  [BOOKING_STATUS.PENDING]: {
    [BOOKING_STATUS.ACCEPTED]: ['worker', 'claim_worker'],
    [BOOKING_STATUS.CANCELLED]: ['customer', 'worker', 'admin']
  },
  [BOOKING_STATUS.ACCEPTED]: {
    [BOOKING_STATUS.AWAITING_APPROVAL]: ['worker'],
    [BOOKING_STATUS.CANCELLED]: ['customer', 'worker', 'admin']
  },
  [BOOKING_STATUS.AWAITING_APPROVAL]: {
    [BOOKING_STATUS.APPROVED]: ['customer'],
    [BOOKING_STATUS.REDO]: ['customer']
  },
  [BOOKING_STATUS.REDO]: {
    [BOOKING_STATUS.AWAITING_APPROVAL]: ['worker']
  },
  [BOOKING_STATUS.APPROVED]: {
    [BOOKING_STATUS.PAID]: ['payment_system']
  },
  [BOOKING_STATUS.PAID]: {},
  [BOOKING_STATUS.CANCELLED]: {}
};

export function validateTransition(currentStatus, nextStatus, actorRole) {
  const allowedNext = TRANSITIONS[currentStatus];
  if (!allowedNext || !allowedNext[nextStatus]) {
    return {
      ok: false,
      status: 409,
      error: `Invalid booking transition from '${currentStatus}' to '${nextStatus}'.`
    };
  }
  const allowedActors = allowedNext[nextStatus];
  if (!allowedActors.includes(actorRole)) {
    return {
      ok: false,
      status: 403,
      error: `Actor '${actorRole}' is not allowed to move booking from '${currentStatus}' to '${nextStatus}'.`
    };
  }
  return { ok: true };
}
