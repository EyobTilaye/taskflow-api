export interface WebhookEndpoint {
  id: string;
  organizationId: string;
  url: string;
  secret: string;
  secretEncrypted: boolean;
  events: string[];
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface WebhookEndpointResponse {
  id: string;
  organizationId: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface WebhookEndpointWithSecret extends WebhookEndpointResponse {
  secret: string;
}

export interface WebhookSecretResponse {
  id: string;
  secret: string;
}

export interface WebhookListParams {
  page?: number;
  limit?: number;
}

export interface WebhookDeliveryResponse {
  id: string;
  endpointId: string;
  outboxEventId: string | null;
  event: string;
  payload: unknown;
  status: string;
  responseStatus: number | null;
  responseBody: string | null;
  attempts: number;
  lastError: string | null;
  createdAt: Date;
  deliveredAt: Date | null;
}

export interface WebhookDeliveryListParams {
  page?: number;
  limit?: number;
  status?: 'PENDING' | 'SUCCESS' | 'FAILED';
  event?: 'task.done';
}
