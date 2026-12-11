export interface WebhookEndpoint {
  id: string;
  organizationId: string;
  url: string;
  secret: string;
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
