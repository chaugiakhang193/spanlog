import {
  currentContext,
  newRequestScope,
  spanlogRunInContext,
  type Frame,
  type RequestScope,
  type SpanContext,
} from './context.js';
import {
  describeThrown,
  errorInfo,
  markReported,
  toFailure,
} from './failure.js';
import { withoutOwnFrames } from './frames.js';
import { redact } from './redact.js';
import { levelFor, render } from './render.js';
import { prettySink, type SpanSink } from './sinks.js';
import { queryTarget, type SqlSummary, summarizeSql } from './sql.js';
import type { Action, Level, Phase, SpanEvent } from './types.js';

export interface SpanlogOptions {
  /** Service name written on every line. */
  service: string;
  /** Destination of the rendered lines. Defaults to prettySink on stdout. */
  sink?: SpanSink;
  /** Lowest level written. Defaults to info. */
  level?: Level;
  /** Calls slower than this many milliseconds end with SLOW. Defaults to 500. */
  slowMs?: number;
  /**
   * UTC offset of the readable line in minutes. Defaults to the offset of the
   * host time zone at the moment each line is written.
   */
  utcOffsetMinutes?: number;
  /** Keys masked in params and summary on top of DEFAULT_REDACT_KEYS. */
  redactKeys?: string[];
  /**
   * Replaces the message of every Error on the lines and in err.stack.
   * Defaults to the message as the Error carries it, which can repeat a value
   * from the application, such as a query parameter in a database error. When
   * the function throws, a fixed text stands in for the message.
   */
  errorMessage?: (error: Error) => string;
}

export interface CallOptions<T> {
  /** Written, redacted, on the START line. */
  params?: Record<string, unknown>;
  /**
   * Builds the summary written, redacted, on the DONE or SLOW line. Without
   * it an array result is summarised as its length.
   */
  summarize?: (result: T) => Record<string, unknown>;
}

/** RequestSpan ends the request lines opened by startRequest. */
export interface RequestSpan {
  /**
   * end writes DONE, SLOW or, for a status of 500 or higher, FAILED with
   * status. Only the first call to end or abort writes a line.
   */
  end(status: number): void;
  /** abort writes ABORTED. Only the first call to end or abort writes a line. */
  abort(): void;
}

/** QuerySpan ends the query lines opened by startQuery. */
export interface QuerySpan {
  /** end writes DONE or SLOW. Only the first call to end or fail writes a line. */
  end(): void;
  /**
   * fail writes FAILED with the name and message of thrown, without a stack.
   * The error stays unreported, and the frame that receives it reports it.
   * Only the first call to end or fail writes a line.
   */
  fail(thrown: unknown): void;
}

export interface Spanlog {
  /**
   * traced wraps every async method of target, including those inherited
   * from its classes. Each call of a wrapped method writes a START line and an
   * end line. Synchronous methods, getters and setters are left untouched. target is
   * changed in place and returned. Tracing the same object again does
   * nothing.
   */
  traced<T extends object>(target: T, scope: string): T;
  /** call runs fn as an explicit call named target and writes its lines. */
  call<T>(
    target: string,
    fn: () => T | Promise<T>,
    options?: CallOptions<T>,
  ): Promise<T>;
  /**
   * withRequest runs fn as one request. Every line written inside it carries
   * reqId, and each error is reported with its stack once.
   */
  withRequest<T>(reqId: string | undefined, fn: () => T): T;
  /**
   * startRequest writes the START line of an incoming request named target,
   * such as "POST /orders". Called inside withRequest, every line of the
   * request carries the same reqId. Framework adapters call it.
   */
  startRequest(target: string): RequestSpan;
  /**
   * startQuery writes the START line of a SQL statement in the frame running
   * now. The statement is read for its op and tables. Its text is never
   * written. On a ROLLBACK, rolledBackTables replaces the tables read from the
   * statement, and the line names the tables that the rollback undoes. Other
   * statements ignore it. Database adapters call it.
   */
  startQuery(sql: string, rolledBackTables?: readonly string[]): QuerySpan;
}

export const DEFAULT_SLOW_MS = 500;

const LEVEL_RANK: Record<Level, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

type AsyncMethod = (...args: unknown[]) => Promise<unknown>;

/**
 * Owner is the part of a line that names who writes it and what it is about.
 * scope and method belong to the frame that owns the line. For a wrapped
 * method called from another wrapped method that frame is the caller, and
 * target names the callee.
 */
interface Owner {
  scope?: string;
  method?: string;
  action: Action;
  target?: string;
  sameScope?: boolean;
}

// UnstampedEvent is a SpanEvent before emit adds the time and the service.
type UnstampedEvent = Omit<SpanEvent, 'time' | 'service'>;

// tracedTargets is shared by every Spanlog instance. An object traced by two
// instances would otherwise write every line twice.
const tracedTargets = new WeakSet<object>();

/** getRequestId returns the reqId of the request running now, if any. */
export function getRequestId(): string | undefined {
  return currentContext()?.request.reqId;
}

export function createSpanlog(options: SpanlogOptions): Spanlog {
  const logger = new Logger(options);
  // createSpanlog binds each function to logger. A caller can destructure them,
  // as in const { traced } = spanlog.
  return {
    traced: logger.traced.bind(logger),
    call: logger.spanlogCall.bind(logger),
    withRequest: logger.spanlogWithRequest.bind(logger),
    startRequest: logger.startRequest.bind(logger),
    startQuery: logger.startQuery.bind(logger),
  };
}

/**
 * Logger holds the options of one Spanlog and writes its lines. createSpanlog
 * hands out its public methods.
 */
class Logger {
  private readonly service: string;
  private readonly sink: SpanSink;
  private readonly minRank: number;
  private readonly slowMs: number;
  private readonly fixedOffsetMinutes: number | undefined;
  private readonly redactKeys: string[];
  private readonly errorMessage: ((error: Error) => string) | undefined;

  constructor(options: SpanlogOptions) {
    // Each option is read once here. A getter on options never runs while a
    // call is being logged.
    this.service = options.service;
    this.sink = options.sink ?? prettySink();
    this.minRank = LEVEL_RANK[options.level ?? 'info'];
    this.slowMs = options.slowMs ?? DEFAULT_SLOW_MS;
    this.fixedOffsetMinutes = options.utcOffsetMinutes;
    this.redactKeys = options.redactKeys ?? [];
    this.errorMessage = options.errorMessage;
  }

  traced<T extends object>(target: T, scope: string): T {
    if (tracedTargets.has(target)) {
      return target;
    }
    const methods = target as Record<string, unknown>;
    for (const { name, enumerable } of asyncMethods(target)) {
      const original = methods[name] as AsyncMethod;
      Object.defineProperty(target, name, {
        value: this.wrapMethod(scope, name, original),
        writable: true,
        configurable: true,
        enumerable,
      });
    }
    tracedTargets.add(target);
    return target;
  }

  spanlogCall<T>(
    target: string,
    fn: () => T | Promise<T>,
    callOptions: CallOptions<T> = {},
  ): Promise<T> {
    const parent = currentContext();
    const request = parent?.request ?? newRequestScope(undefined);
    const frame = parent?.frame;
    const owner: Owner = {
      scope: frame?.scope,
      method: frame?.method,
      action: 'call',
      target,
      sameScope: false,
    };
    // fn runs inside the request. Wrapped methods called from fn share the
    // record of reported errors with this call.
    const spanlogEnter = () =>
      this.spanlogTrack(owner, request, fn, callOptions);
    return spanlogRunInContext({ request, frame }, spanlogEnter);
  }

  spanlogWithRequest<T>(reqId: string | undefined, fn: () => T): T {
    return spanlogRunInContext(
      { request: newRequestScope(reqId), frame: undefined },
      fn,
    );
  }

  startRequest(target: string): RequestSpan {
    const startLine: UnstampedEvent = {
      action: 'request',
      target,
      reqId: currentContext()?.request.reqId,
      phase: 'START',
    };
    this.emit(startLine);
    const writeEnd = this.endOnce(startLine);
    return {
      end: (status) =>
        writeEnd(status >= 500 ? { phase: 'FAILED', status } : { status }),
      abort: () => writeEnd({ phase: 'ABORTED' }),
    };
  }

  startQuery(sql: string, rolledBackTables?: readonly string[]): QuerySpan {
    const context = currentContext();
    const summary = withRolledBackTables(summarizeSql(sql), rolledBackTables);
    const startLine: UnstampedEvent = {
      scope: context?.frame?.scope,
      method: context?.frame?.method,
      action: 'query',
      target: queryTarget(summary),
      reqId: context?.request.reqId,
      phase: 'START',
      op: summary.op,
      tables: summary.tables,
    };
    this.emit(startLine);
    const writeEnd = this.endOnce(startLine);
    return {
      end: () => writeEnd({}),
      // A failed statement is not marked as reported. The frame that receives
      // the error writes it with its stack.
      fail: (thrown) =>
        writeEnd({
          phase: 'FAILED',
          err: errorInfo(toFailure(thrown), this.redactKeys, this.errorMessage),
        }),
    };
  }

  // Functions that sit on the stack while application code runs carry the
  // names listed in frames.ts. withoutOwnFrames leaves those frames out of the
  // readable stack. Each arrow function takes its name from the constant it
  // is assigned to.
  private wrapMethod(
    scope: string,
    method: string,
    original: AsyncMethod,
  ): AsyncMethod {
    // Inside spanlogWrapped, this is the traced object.
    const logger = this;
    return function spanlogWrapped(
      this: unknown,
      ...args: unknown[]
    ): Promise<unknown> {
      const parent = currentContext();
      const request = parent?.request ?? newRequestScope(undefined);
      const callee: Frame = { scope, method };
      const context: SpanContext = { request, frame: callee };
      const owner = ownerOf(parent, callee);
      const spanlogInvoke = () => original.apply(this, args);
      const spanlogEnter = () =>
        logger.spanlogTrack(owner, request, spanlogInvoke);
      return spanlogRunInContext(context, spanlogEnter);
    };
  }

  private async spanlogTrack<T>(
    owner: Owner,
    request: RequestScope,
    fn: () => T | Promise<T>,
    callOptions?: CallOptions<T>,
  ): Promise<T> {
    const reqId = request.reqId;
    this.emit({
      ...owner,
      reqId,
      phase: 'START',
      params: this.paramsForEvent(owner, callOptions),
    });
    const startedAt = performance.now();
    let result: T;
    try {
      result = await fn();
    } catch (thrown) {
      const failure = toFailure(thrown);
      this.emit({
        ...owner,
        reqId,
        phase: 'FAILED',
        durationMs: performance.now() - startedAt,
        err: errorInfo(failure, this.redactKeys, this.errorMessage),
        firstReport: markReported(request, failure),
      });
      throw failure;
    }
    const durationMs = performance.now() - startedAt;
    this.emit({
      ...owner,
      reqId,
      phase: this.phaseAfter(durationMs),
      durationMs,
      summary: this.summaryForEvent(owner, result, callOptions),
    });
    return result;
  }

  // endOnce returns the writer of the end line for a span opened with
  // startLine. Only the first call writes. An adapter can end the same span
  // from more than one event.
  private endOnce(
    startLine: UnstampedEvent,
  ): (end: Partial<UnstampedEvent>) => void {
    const startedAt = performance.now();
    let ended = false;
    return (end) => {
      if (ended) {
        return;
      }
      ended = true;
      const durationMs = performance.now() - startedAt;
      this.emit({
        ...startLine,
        phase: this.phaseAfter(durationMs),
        ...end,
        durationMs,
      });
    };
  }

  private phaseAfter(durationMs: number): Phase {
    return durationMs > this.slowMs ? 'SLOW' : 'DONE';
  }

  private paramsForEvent<T>(
    owner: Owner,
    callOptions: CallOptions<T> | undefined,
  ): Record<string, unknown> | undefined {
    try {
      return this.redactRecord(callOptions?.params);
    } catch (failure) {
      // Reading params runs their getters. A getter that throws must not stop
      // the call from running.
      process.emitWarning(
        `spanlog params failed for ${owner.target ?? owner.method}: ${describeThrown(failure)}`,
        { code: 'SPANLOG_PARAMS' },
      );
      return undefined;
    }
  }

  private summaryForEvent<T>(
    owner: Owner,
    result: T,
    callOptions: CallOptions<T> | undefined,
  ): Record<string, unknown> | undefined {
    if (callOptions === undefined) {
      return undefined;
    }
    try {
      return this.redactRecord(summaryOf(result, callOptions));
    } catch (failure) {
      // A summarize function that throws must not fail a call that succeeded.
      process.emitWarning(
        `spanlog summarize failed for ${owner.target ?? owner.method}: ${describeThrown(failure)}`,
        { code: 'SPANLOG_SUMMARIZE' },
      );
      return undefined;
    }
  }

  private redactRecord(
    value: Record<string, unknown> | undefined,
  ): Record<string, unknown> | undefined {
    if (value === undefined) {
      return undefined;
    }
    return redact(value, { keys: this.redactKeys }) as Record<string, unknown>;
  }

  private emit(unstamped: UnstampedEvent): void {
    const event: SpanEvent = {
      ...unstamped,
      time: new Date(),
      service: this.service,
    };
    if (LEVEL_RANK[levelFor(event)] < this.minRank) {
      return;
    }
    const utcOffsetMinutes =
      this.fixedOffsetMinutes ?? -event.time.getTimezoneOffset();
    try {
      this.sink.write(
        render(event, { utcOffsetMinutes, stackFilter: withoutOwnFrames }),
      );
    } catch (failure) {
      // A broken sink must never fail the call it describes.
      process.emitWarning(`spanlog sink failed: ${describeThrown(failure)}`, {
        code: 'SPANLOG_SINK',
      });
    }
  }
}

// Only a ROLLBACK takes the tables of an adapter. Any other statement keeps the
// tables of its own text.
function withRolledBackTables(
  summary: SqlSummary,
  rolledBackTables: readonly string[] | undefined,
): SqlSummary {
  if (summary.op !== 'ROLLBACK' || rolledBackTables === undefined) {
    return summary;
  }
  return { op: summary.op, tables: [...rolledBackTables] };
}

// ownerOf decides whose line a wrapped call writes. Inside another wrapped
// method the line belongs to the caller and names the callee as target.
// Otherwise the callee writes a run line in its own scope.
function ownerOf(parent: SpanContext | undefined, callee: Frame): Owner {
  const caller = parent?.frame;
  if (caller === undefined) {
    return { scope: callee.scope, method: callee.method, action: 'run' };
  }
  return {
    scope: caller.scope,
    method: caller.method,
    action: 'call',
    target: `${callee.scope}.${callee.method}`,
    sameScope: caller.scope === callee.scope,
  };
}

function summaryOf<T>(
  result: T,
  callOptions: CallOptions<T>,
): Record<string, unknown> | undefined {
  if (callOptions.summarize !== undefined) {
    return callOptions.summarize(result);
  }
  return Array.isArray(result) ? { count: result.length } : undefined;
}

// asyncMethods walks target and its prototypes up to Object.prototype.
// The nearest definition of a name wins. A synchronous override hides an
// async method of the same name further up. Getters and setters are skipped
// without being called.
function asyncMethods(target: object) {
  const seen = new Set<string>();
  const methods: { name: string; enumerable: boolean }[] = [];
  for (
    let holder: object | null = target;
    holder !== null && holder !== Object.prototype;
    holder = Object.getPrototypeOf(holder) as object | null
  ) {
    for (const name of Object.getOwnPropertyNames(holder)) {
      if (name === 'constructor' || seen.has(name)) {
        continue;
      }
      seen.add(name);
      const descriptor = Object.getOwnPropertyDescriptor(holder, name);
      if (descriptor !== undefined && isAsyncFunction(descriptor.value)) {
        // Inherited methods stay out of Object.keys and object spreads.
        // The descriptor from the walk avoids another lookup on a proxy target.
        methods.push({
          name,
          enumerable: holder === target && descriptor.enumerable === true,
        });
      }
    }
  }
  return methods;
}

// A method that returns a Promise without the async keyword cannot be told
// apart before it runs. Wrapping a synchronous method would turn its result
// into a Promise. Only async functions are wrapped. The tag check also
// works for functions from another realm.
function isAsyncFunction(value: unknown): value is AsyncMethod {
  return (
    typeof value === 'function' &&
    Object.prototype.toString.call(value) === '[object AsyncFunction]'
  );
}
