# Python guide

Requires Python 3.11 or newer. The package has no dependency outside the standard library.

```bash
pip install spanlog
```

## Quick start with FastAPI

```python
from fastapi import FastAPI
from spanlog import Spanlog
from spanlog.asgi import LogRequests


class OrderService:
    async def handle_order(self, sku: str) -> dict[str, str]:
        return {"sku": sku}


log = Spanlog(service="shop")
orders = log.traced(OrderService(), "OrderService")

app = FastAPI()
app.add_middleware(LogRequests, log=log)


@app.post("/orders/{sku}")
async def create_order(sku: str) -> dict[str, str]:
    return await orders.handle_order(sku)
```

## Quick start with Flask

```python
from flask import Flask
from spanlog import Spanlog
from spanlog.wsgi import LogRequests


class OrderService:
    def handle_order(self, sku: str) -> dict[str, str]:
        return {"sku": sku}


log = Spanlog(service="shop")
orders = log.traced(OrderService(), "OrderService")

app = Flask(__name__)
app.wsgi_app = LogRequests(app.wsgi_app, log=log)


@app.post("/orders/<sku>")
def create_order(sku: str) -> dict[str, str]:
    return orders.handle_order(sku)
```

## `Spanlog(...)`

| Argument | Default | Meaning |
|---|---|---|
| `service` | required | Name written on every line |
| `sink` | `pretty_sink()` | Destination of the lines |
| `level` | `"info"` | Lowest level written. Query lines and calls within one scope appear at `"debug"` |
| `slow_ms` | `DEFAULT_SLOW_MS` (500) | Calls longer than this end with `SLOW` |
| `utc_offset_minutes` | offset of the host | UTC offset of the readable line |
| `redact_keys` | none | Keys masked on top of `DEFAULT_REDACT_KEYS` |
| `error_message` | none | Replaces the text of every exception. See [Errors](log-format.md#errors) |

Problems of spanlog itself, such as a sink that failed, arrive as a `SpanlogWarning` through the `warnings` module.

## `traced`

`log.traced(instance, "OrderService")` wraps every `def` and `async def` method of the instance, inherited ones too, and
returns the same instance. Names with two leading and trailing underscores, properties and generators are left as they
are. The class itself does not change, and a class is refused.

A `def` that returns a coroutine, as a decorator around an `async def` does, ends its line when the coroutine ends. A `def`
that returns a `Task` or a `Future` ends its line when it returns. A class with `__slots__` needs a `__dict__` slot.

## `call` and `acall`

Both wrap one piece of work under a name. Use `call` for a plain function and `await log.acall(...)` for one that returns
an awaitable.

```python
rows = await log.acall(
    "PriceClient.fetch",
    lambda: client.fetch(sku),
    params={"sku": sku},
    summarize=lambda result: {"count": len(result)},
)
```

Without `summarize`, a list or a tuple is summarized as its length.

When the function given to `call` returns a coroutine, as `lambda: client.fetch(sku)` does for an `async def fetch`, the
line ends when the coroutine ends and `summarize` gets the value the coroutine returns. A function that returns a `Task`
or a `Future` ends its line when it returns. `call` refuses an `async def` itself with a `TypeError`. If the function is
typed as returning `Awaitable[R]`, the second overload types `summarize` as accepting the awaitable itself. At runtime,
`summarize` receives the awaited result of a native coroutine. Type the function as returning `Coroutine[Any, Any, R]`
to make `summarize` accept `R`.

## Requests

`LogRequests(app, log=log, header="x-request-id")` runs each request in its own context and sets the id on the response. An
incoming id made of letters, digits, dot, underscore and hyphen, at most 64 characters, is kept. Otherwise a new id is
generated. `spanlog.get_request_id()` returns it.

Under ASGI the end line of a request is written when the server has taken the last body message. A background task of
Starlette or FastAPI runs after it, so its time and its failure stay out of that line. Lines written by the task still carry
the request id. Under WSGI the end line is written when the body iterator ends, so work a generator does after its last
`yield` counts.

Outside HTTP, `with log.with_request(job_id):` gives every line in the block the same id.

The request travels in a `contextvars.ContextVar`. asyncio tasks, `asyncio.to_thread` and the worker threads of FastAPI
carry it. `threading.Thread` and `ThreadPoolExecutor.submit` start with an empty context, so their lines have no id. Pass
`contextvars.copy_context().run` to carry it there.

## Sinks

- `pretty_sink()` writes the readable lines to `sys.stdout`.
- `json_sink()` writes one JSON object per line.
- `logging_sink(logger)` hands the message to a `logging.Logger`, with the fields as attributes of the record.
- A sink is any object with `write(rendered)`.
- With `logging_sink`, the level of the `logging.Logger` filters too. An application that sets no level keeps the
  default `WARNING`, which drops `START` and `DONE`. Set it, for example with `logging.basicConfig(level=logging.INFO)`.

## Database queries

`pip install "spanlog[sqlalchemy]"`, then call `log_queries` once per engine:

```python
from spanlog.sqlalchemy import log_queries

log = Spanlog(service="shop", level="debug")
log_queries(engine, log)
```

`engine` is an `Engine` or an `AsyncEngine`. Each SQL statement writes a START line and an end line at debug level, with
the operation and the table names, in the frame that runs it. A slow or failed statement appears at warn. The SQL text
and its parameters stay out. `log_queries` returns a function that removes the listeners. Calling it twice on one engine
writes every line twice.

Without SQLAlchemy, importing `spanlog.sqlalchemy` raises `ModuleNotFoundError` with the install command.

A full example is in [`examples/fastapi-orders`](../examples/fastapi-orders/server.py).

## What stays out of the logs

Arguments and results stay out unless passed as `params` or through `summarize`, which are redacted by key. A sensitive
value in a plain string is not seen. These two read dicts, lists, tuples, sets, dataclasses, objects with `model_dump`,
dates, `Decimal`, `UUID`, paths and enums. `bytes` is written as `[BYTES n]` and any other object as `[OBJECT {type}]`,
because its `repr` can hold anything. `target` of a request holds the real path, query string removed. The text of an
exception is written as it is, and `error_message` replaces it.

The text of a SQLAlchemy `StatementError` holds the SQL and its parameters, so its line uses the first line of the error of
the driver instead. That line can still repeat a value, as Postgres does in `invalid input syntax for type integer: "..."`.
An exception that leaves the application reaches the server, which logs its full text outside spanlog. uvicorn does that
for a SQLAlchemy error, SQL and parameters included. The example answers `SQLAlchemyError` in an exception handler for
that reason.

## Known limits

- `BEGIN` and `COMMIT` of a SQLAlchemy transaction write no line, because SQLAlchemy runs them through the driver and
  has no event after the call. The rollback of a transaction, at the end of `engine.begin()` that raises or in
  `Session.rollback()`, writes a `ROLLBACK` pair that names the tables it undoes. It writes nothing when the
  transaction wrote no table, because SQLAlchemy also rolls back every connection that closes without a commit, reads
  included, and nothing on a connection in `AUTOCOMMIT`. SQLAlchemy 2.0.43 added `detect_autocommit_setting`. An older
  version, or a dialect that does not implement it, is taken as not in autocommit, and its rollback in `AUTOCOMMIT` still
  writes the pair. To time the rollback, `log_queries` wraps `do_rollback` on the dialect of the engine until the
  returned function runs. Engines made with `execution_options` share that dialect. A `ROLLBACK` sent as a statement
  writes its pair like any statement. When another listener of the `rollback` event runs a statement on a second
  connection, the rollback of that second connection reaches `do_rollback` first on the same thread, and the rollback
  that undoes the writes writes no pair.
- An ORM insert that SQLAlchemy splits into batches writes one pair of lines per batch. `executemany` writes one pair.
- `log_queries` uses `event.remove` to detach, which SQLAlchemy does not allow while a statement of that engine is running.
  A statement running at that moment keeps its START line without an end line.
- ASGI: the middleware sees a client that left when the application reads a disconnect or when one is waiting right before
  the last byte of the response. A client that leaves after that point is not seen. The check needs asyncio, and it can take
  a part of the request body that nothing has read. A server on trio skips it. Other scope types, such as websockets, pass
  through without lines.
- WSGI: a client that leaves while the handler runs is not seen, and the request ends with its status. A server calling
  `close` before the last chunk ends the request with `ABORTED`. The wrapper around the body hides `wsgi.file_wrapper` and
  the length of the body from the server.
- Limits of errors are listed in [Errors in Python](log-format.md#errors-in-python).

## Tested versions

Python 3.14.6 on Windows, FastAPI 0.162.0, Starlette 1.10.0, uvicorn 0.54.0, Flask 3.1.3, waitress 3.0.2, SQLAlchemy 2.1.6 with
psycopg 3.3.6 and asyncpg 0.32.0 on Postgres 18.6, SQLite. Older versions,
other operating systems and other servers have not been run.
