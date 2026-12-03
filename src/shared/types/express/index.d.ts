import 'express';
import { MembershipRole } from '@prisma/client';

declare module 'express' {
  export interface Request {
    requestId?: string;
    /**
     * Resolved by auth middleware (see shared/middleware/auth.ts).
     */
    user?: {
      userId: string;
      email: string;
    };
    /**
     * Resolved by tenant middleware (see shared/middleware/tenant.ts).
     * Present only after a membership has been verified.
     */
    membership?: {
      id: string;
      userId: string;
      organizationId: string;
      role: MembershipRole;
    };
    /**
     * Resolved by tenant middleware when a nested resource (project) is in play.
     */
    organizationId?: string;
  }
}
