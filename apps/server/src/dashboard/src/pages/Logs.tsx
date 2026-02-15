import { useState, useEffect, useRef, useCallback } from 'react';
import { api } from '../api';
import type { LogEntry } from '../api';
import { Badge } from '../components/Badge';

const LEVEL_OPTIONS = [
  { value: '', label: 'All levels' },
  { value: 'error', label: 'Error' },
  { value: 'warn', label: 'Warning' },
  { value: 'info', label: 'Info' },
  { value: 'debug', label: 'Debug' },
];

const SOURCE_OPTIONS = [
  { value: '', label: 'All sources' },
  { value: 'vercel', label: 'Vercel' },
  { value: 'otel', label: 'App code' },
  { value: 'browser', label: 'Browser' },
  { value: 'stripe', label: 'Stripe' },
  { value: 'github', label: 'GitHub' },
];

const TIME_RANGE_OPTIONS = [
  { value: '15m', label: '15 min' },
  { value: '1h', label: '1 hour' },
  { value: '6h', label: '6 hours' },
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
];

const PROJECT_ID = 'default';

const levelColors: Record<string, string> = {
  error: 'text-accent-red',
  warn: 'text-accent-glow',
  info: 'text-accent-blue',
  debug: 'text-brown',
};

function getTimeRange(range: string): { from: string; to: string } {
  const now = new Date();
  const ms: Record<string, number> = {
    '15m': 15 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '6h': 6 * 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
  };
  return {
    from: new Date(now.getTime() - (ms[range] || ms['1h'])).toISOString(),
    to: now.toISOString(),
  };
}

export function Logs() {
  const [query, setQuery] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [level, setLevel] = useState('');
  const [source, setSource] = useState('');
  const [timeRange, setTimeRange] = useState('1h');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [liveTail, setLiveTail] = useState(false);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const tailRef = useRef<number | null>(null);
  const logsEndRef = useRef<HTMLDivElement>(null);

  const search = useCallback(async () => {
    if (!query && !level && !source) {
      // At least need a query or filter for ClickHouse log search
      // But we can show a helpful empty state
      setLogs([]);
      return;
    }

    setLoading(true);
    try {
      const { from, to } = getTimeRange(timeRange);
      const params: Record<string, string> = {
        project_id: PROJECT_ID,
        q: query || '*',
        from,
        to,
        limit: '200',
      };
      if (level) params.level = level;
      if (source) params.source = source;

      const res = await api.searchLogs(params);
      setLogs(res.logs || []);
    } catch {
      // ClickHouse may not be configured — show empty
      setLogs([]);
    } finally {
      setLoading(false);
    }
  }, [query, level, source, timeRange]);

  useEffect(() => {
    if (query || level || source) {
      search();
    }
  }, [search]);

  // Live tail mode — poll every 3 seconds
  useEffect(() => {
    if (liveTail) {
      tailRef.current = window.setInterval(search, 3000);
      return () => {
        if (tailRef.current) clearInterval(tailRef.current);
      };
    } else {
      if (tailRef.current) clearInterval(tailRef.current);
    }
  }, [liveTail, search]);

  // Auto-scroll in live tail mode
  useEffect(() => {
    if (liveTail && logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs, liveTail]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setQuery(searchInput);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h1 className="pixel-heading text-brown-darker" style={{ fontSize: 'clamp(0.8rem, 2vw, 1.1rem)' }}>
          Log Explorer
        </h1>
        <p className="text-sm text-brown mt-1">
          Search and filter your production logs. Powered by ClickHouse full-text search.
        </p>
      </div>

      {/* Search bar */}
      <form onSubmit={handleSearch} className="flex gap-2">
        <div className="flex-1 relative">
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search logs... (e.g. ECONNREFUSED, timeout, user-123)"
            className="w-full bg-cream border-2 border-brown-dark px-3 py-2 pr-20 text-sm font-mono text-brown-darker focus:outline-none focus:border-accent-orange"
          />
          <span className="absolute right-3 top-2.5 text-xs text-brown font-mono">ENTER to search</span>
        </div>
        <button type="submit" className="btn-primary">
          Search
        </button>
      </form>

      {/* Filters bar */}
      <div className="flex flex-wrap items-center gap-3">
        <select value={level} onChange={(e) => setLevel(e.target.value)} className="filter-select">
          {LEVEL_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        <select value={source} onChange={(e) => setSource(e.target.value)} className="filter-select">
          {SOURCE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        <div className="flex gap-1">
          {TIME_RANGE_OPTIONS.map((o) => (
            <button
              key={o.value}
              onClick={() => setTimeRange(o.value)}
              className={`px-2.5 py-1 text-xs font-mono border-2 transition-all ${
                timeRange === o.value
                  ? 'border-accent-orange text-accent-orange bg-cream'
                  : 'border-transparent text-brown hover:text-accent-orange'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>

        {/* Live tail toggle */}
        <button
          onClick={() => setLiveTail(!liveTail)}
          className={`ml-auto flex items-center gap-1.5 px-3 py-1 text-xs font-mono border-2 transition-all ${
            liveTail
              ? 'border-accent-green text-accent-green bg-accent-green/10'
              : 'border-brown text-brown hover:border-accent-green'
          }`}
        >
          <span className={`w-2 h-2 ${liveTail ? 'bg-accent-green animate-blink' : 'bg-brown'}`} />
          {liveTail ? 'Live Tail ON' : 'Live Tail'}
        </button>
      </div>

      {/* Results */}
      {loading && logs.length === 0 ? (
        <div className="card p-8 text-center">
          <p className="text-brown font-mono text-sm">Searching logs...</p>
        </div>
      ) : !query && !level && !source ? (
        <div className="card p-8 text-center space-y-3">
          <div className="text-3xl">&#x1f50d;</div>
          <p className="text-brown-dark font-mono text-sm">Enter a search query to explore your logs</p>
          <p className="text-xs text-brown">
            Try searching for error messages, user IDs, request paths, or any text in your logs.
          </p>
          <div className="flex flex-wrap gap-2 justify-center mt-3">
            {['ECONNREFUSED', 'TypeError', '500', 'timeout', 'memory'].map((q) => (
              <button
                key={q}
                onClick={() => { setSearchInput(q); setQuery(q); }}
                className="px-3 py-1 text-xs font-mono border-2 border-sand-dark text-brown hover:border-accent-orange hover:text-accent-orange transition-colors"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      ) : logs.length === 0 ? (
        <div className="card p-8 text-center">
          <p className="text-brown-dark font-mono text-sm">No logs found</p>
          <p className="text-xs text-brown mt-1">
            {query ? `No results for "${query}".` : 'No logs match your filters.'} ClickHouse log storage must be enabled.
          </p>
        </div>
      ) : (
        <div className="terminal overflow-x-auto" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
          <span className="terminal-label">LOGS ({logs.length} results)</span>

          <div className="space-y-0">
            {logs.map((log, i) => {
              const key = `${log.timestamp}-${i}`;
              const isExpanded = expandedRow === key;

              return (
                <div key={key}>
                  <div
                    onClick={() => setExpandedRow(isExpanded ? null : key)}
                    className="flex gap-3 py-0.5 hover:bg-white/5 cursor-pointer transition-colors font-mono text-xs leading-relaxed"
                  >
                    {/* Timestamp */}
                    <span className="text-brown shrink-0 w-[180px]">
                      {formatTimestamp(log.timestamp)}
                    </span>

                    {/* Level */}
                    <span className={`shrink-0 w-[50px] font-bold uppercase ${levelColors[log.level] || 'text-brown'}`}>
                      {log.level}
                    </span>

                    {/* Service */}
                    <span className="shrink-0 w-[100px] text-accent-blue truncate">
                      {log.service || log.source}
                    </span>

                    {/* Message */}
                    <span className="text-sand truncate flex-1">
                      {log.message}
                    </span>
                  </div>

                  {/* Expanded details */}
                  {isExpanded && (
                    <div className="ml-[180px] mb-2 mt-1 pl-3 border-l-2 border-accent-orange/40 space-y-1 text-xs">
                      <div className="flex gap-4">
                        <span className="text-brown">source:</span>
                        <span className="text-sand">{log.source}</span>
                      </div>
                      <div className="flex gap-4">
                        <span className="text-brown">service:</span>
                        <span className="text-sand">{log.service}</span>
                      </div>
                      {log.trace_id && (
                        <div className="flex gap-4">
                          <span className="text-brown">trace_id:</span>
                          <span className="text-accent-blue">{log.trace_id}</span>
                        </div>
                      )}
                      {log.span_id && (
                        <div className="flex gap-4">
                          <span className="text-brown">span_id:</span>
                          <span className="text-sand">{log.span_id}</span>
                        </div>
                      )}
                      <div className="flex gap-4">
                        <span className="text-brown">fingerprint:</span>
                        <span className="text-sand font-mono">{log.fingerprint}</span>
                      </div>
                      {log.metadata && (
                        <div className="mt-1">
                          <span className="text-brown">raw:</span>
                          <pre className="text-sand/70 mt-0.5 overflow-x-auto text-[0.65rem] whitespace-pre-wrap">
                            {formatJson(log.metadata)}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div ref={logsEndRef} />
        </div>
      )}
    </div>
  );
}

function formatTimestamp(ts: string): string {
  try {
    const d = new Date(ts);
    return d.toISOString().replace('T', ' ').replace('Z', '').slice(0, 23);
  } catch {
    return ts;
  }
}

function formatJson(str: string): string {
  try {
    return JSON.stringify(JSON.parse(str), null, 2);
  } catch {
    return str;
  }
}
