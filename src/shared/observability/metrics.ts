/**
 * Lightweight Prometheus registry for TaskFlow.
 *
 * Counters and histograms are process-local and exposed by the protected
 * `/metrics` endpoint; dashboards/alerts scrape every API and worker pod.
 */

type LabelValue = string | number | boolean | undefined;
type Labels = Record<string, LabelValue>;

const normalizeLabels = (labels?: Labels): Record<string, string> => {
  if (!labels) return {};
  return Object.fromEntries(
    Object.entries(labels)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, String(value)])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
};

const seriesKey = (labels: Record<string, string>): string => JSON.stringify(labels);

const escapeLabelValue = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');

const formatLabels = (labels: Record<string, string>): string => {
  const entries = Object.entries(labels);
  if (entries.length === 0) return '';
  return `{${entries
    .map(([key, value]) => `${key}="${escapeLabelValue(value)}"`)
    .join(',')}}`;
};

const formatValue = (value: number): string =>
  Number.isFinite(value) ? String(Number(value.toFixed(9))) : '0';

interface Metric {
  render(): string;
  reset(): void;
}

class Counter implements Metric {
  private readonly series = new Map<string, { labels: Record<string, string>; value: number }>();

  constructor(
    public readonly name: string,
    public readonly help: string,
  ) {}

  inc(labels?: Labels, amount = 1): void {
    const normalized = normalizeLabels(labels);
    const key = seriesKey(normalized);
    const current = this.series.get(key);
    if (current) {
      current.value += amount;
    } else {
      this.series.set(key, { labels: normalized, value: amount });
    }
  }

  reset(): void {
    this.series.clear();
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
    const entries = [...this.series.values()].sort((a, b) =>
      seriesKey(a.labels).localeCompare(seriesKey(b.labels)),
    );
    for (const entry of entries) {
      lines.push(`${this.name}${formatLabels(entry.labels)} ${formatValue(entry.value)}`);
    }
    return lines.join('\n');
  }
}

class Gauge implements Metric {
  private readonly series = new Map<string, { labels: Record<string, string>; value: number }>();

  constructor(
    public readonly name: string,
    public readonly help: string,
  ) {}

  set(value: number, labels?: Labels): void {
    const normalized = normalizeLabels(labels);
    this.series.set(seriesKey(normalized), { labels: normalized, value });
  }

  inc(labels?: Labels, amount = 1): void {
    const normalized = normalizeLabels(labels);
    const key = seriesKey(normalized);
    const current = this.series.get(key);
    if (current) {
      current.value += amount;
    } else {
      this.series.set(key, { labels: normalized, value: amount });
    }
  }

  dec(labels?: Labels, amount = 1): void {
    this.inc(labels, -amount);
  }

  reset(): void {
    this.series.clear();
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} gauge`];
    const entries = [...this.series.values()].sort((a, b) =>
      seriesKey(a.labels).localeCompare(seriesKey(b.labels)),
    );
    for (const entry of entries) {
      lines.push(`${this.name}${formatLabels(entry.labels)} ${formatValue(entry.value)}`);
    }
    return lines.join('\n');
  }
}

interface HistogramSeries {
  labels: Record<string, string>;
  /** Cumulative counts for each configured upper bound. */
  buckets: number[];
  sum: number;
  count: number;
}

class Histogram implements Metric {
  private readonly series = new Map<string, HistogramSeries>();
  private readonly bounds = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

  constructor(
    public readonly name: string,
    public readonly help: string,
  ) {}

  observe(value: number, labels?: Labels): void {
    const normalized = normalizeLabels(labels);
    const key = seriesKey(normalized);
    let current = this.series.get(key);
    if (!current) {
      current = {
        labels: normalized,
        buckets: this.bounds.map(() => 0),
        sum: 0,
        count: 0,
      };
      this.series.set(key, current);
    }

    current.count += 1;
    current.sum += value;
    for (let index = 0; index < this.bounds.length; index += 1) {
      if (value <= this.bounds[index]) {
        current.buckets[index] += 1;
      }
    }
  }

  reset(): void {
    this.series.clear();
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    const entries = [...this.series.values()].sort((a, b) =>
      seriesKey(a.labels).localeCompare(seriesKey(b.labels)),
    );
    for (const entry of entries) {
      for (let index = 0; index < this.bounds.length; index += 1) {
        lines.push(
          `${this.name}_bucket${formatLabels({
            ...entry.labels,
            le: String(this.bounds[index]),
          })} ${entry.buckets[index]}`,
        );
      }
      lines.push(
        `${this.name}_bucket${formatLabels({ ...entry.labels, le: '+Inf' })} ${entry.count}`,
      );
      lines.push(`${this.name}_sum${formatLabels(entry.labels)} ${formatValue(entry.sum)}`);
      lines.push(`${this.name}_count${formatLabels(entry.labels)} ${entry.count}`);
    }
    return lines.join('\n');
  }
}

export const httpRequestsTotal = new Counter(
  'taskflow_http_requests_total',
  'HTTP requests by method, route and status code.',
);
export const httpRequestDurationSeconds = new Histogram(
  'taskflow_http_request_duration_seconds',
  'HTTP request duration in seconds by method, route and status code.',
);
export const dbPoolErrorsTotal = new Counter(
  'taskflow_db_pool_errors_total',
  'Postgres pool/Prisma errors by type.',
);
export const redisErrorsTotal = new Counter(
  'taskflow_redis_errors_total',
  'Redis connection/client errors by source.',
);
export const bullmqJobsTotal = new Counter(
  'taskflow_bullmq_jobs_total',
  'BullMQ jobs by queue and terminal status.',
);
export const bullmqJobsActive = new Gauge(
  'taskflow_bullmq_jobs_active',
  'Currently active BullMQ jobs by queue.',
);
export const bullmqJobDurationSeconds = new Histogram(
  'taskflow_bullmq_job_duration_seconds',
  'BullMQ job processing duration in seconds by queue and status.',
);
export const webhookDeliveriesTotal = new Counter(
  'taskflow_webhook_deliveries_total',
  'Webhook delivery attempts by event and outcome.',
);
export const authFailuresTotal = new Counter(
  'taskflow_auth_failures_total',
  'Authentication failures by reason.',
);

const allMetrics: Metric[] = [
  httpRequestsTotal,
  httpRequestDurationSeconds,
  dbPoolErrorsTotal,
  redisErrorsTotal,
  bullmqJobsTotal,
  bullmqJobsActive,
  bullmqJobDurationSeconds,
  webhookDeliveriesTotal,
  authFailuresTotal,
];

const collectors: Array<() => string> = [];

export const registerMetricCollector = (collector: () => string): void => {
  collectors.push(collector);
};

export const recordHttpRequest = (
  method: string,
  route: string,
  statusCode: number,
  durationSeconds: number,
): void => {
  const labels = { method, route, status: statusCode };
  httpRequestsTotal.inc(labels);
  httpRequestDurationSeconds.observe(durationSeconds, labels);
};

export const recordDbError = (type: 'pool' | 'prisma'): void => {
  dbPoolErrorsTotal.inc({ type });
};

export const recordRedisError = (source: 'cache' | 'queue'): void => {
  redisErrorsTotal.inc({ source });
};

export const recordBullmqJob = (
  queue: string,
  status: 'completed' | 'failed',
  durationSeconds?: number,
): void => {
  bullmqJobsTotal.inc({ queue, status });
  if (durationSeconds !== undefined) {
    bullmqJobDurationSeconds.observe(durationSeconds, { queue, status });
  }
};

export const recordWebhookDelivery = (
  event: string,
  outcome: 'success' | 'failure',
): void => {
  webhookDeliveriesTotal.inc({ event, outcome });
};

export const recordAuthFailure = (reason: string): void => {
  authFailuresTotal.inc({ reason });
};

/** Prometheus text exposition format (version 0.0.4). */
export const renderMetrics = (): string => {
  const sections = allMetrics.map((metric) => metric.render());
  for (const collector of collectors) {
    const section = collector();
    if (section) sections.push(section);
  }
  return `${sections.join('\n')}\n`;
};

/** Test helper: clear in-memory series while keeping registered collectors. */
export const resetMetrics = (): void => {
  for (const metric of allMetrics) metric.reset();
};
